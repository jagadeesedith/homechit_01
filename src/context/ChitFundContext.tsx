import {
  createContext,
  useContext,
  useEffect,
  useReducer,
  useRef,
  useCallback,
  type ReactNode,
} from "react";
import { onAuthStateChanged } from "firebase/auth";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  deleteDoc,
  writeBatch,
} from "firebase/firestore";

import type { Chit, Distribution, Member, MonthlyPayment, Settings } from "@/types";
import { distributionDocId, paymentDocId } from "@/lib/financialIds";
import {
  dedupePaymentsByMember,
  getPaidMemberIds,
  normalizePaymentsCatalog,
  sumTotalPaid,
} from "@/lib/monthPayments";
import { getMonthAmount } from "@/lib/payment";
import {
  calculatePayment,
  resolveOutstandingBalance,
} from "@/lib/paymentMath";
import { db, auth } from "@/lib/firebase";

const membersCol = (userId: string, chitId: string) =>
  collection(db, "users", userId, "chits", chitId, "members");
const paymentsCol = (userId: string, chitId: string) =>
  collection(db, "users", userId, "chits", chitId, "payments");
const distributionsCol = (userId: string, chitId: string) =>
  collection(db, "users", userId, "chits", chitId, "distributions");
const settingsDoc = (userId: string, chitId: string) =>
  doc(db, "users", userId, "chits", chitId, "settings", "chit");
const chitDoc = (userId: string, chitId: string) =>
  doc(db, "users", userId, "chits", chitId);
const chitsCol = (userId: string) =>
  collection(db, "users", userId, "chits");

interface State {
  chits: Chit[];
  currentChitId: string | null;
  members: Member[];
  payments: MonthlyPayment[];
  distributions: Distribution[];
  settings: Settings;
  selectedMonth: number;
  selectedYear: number;
}

type Action =
  | { type: "LOAD_DATA"; payload: State }
  | { type: "SET_STATE"; payload: Partial<State> }
  | { type: "SET_SELECTED_MONTH_YEAR"; payload: { month: number; year: number } }
  | { type: "UPDATE_MEMBER"; payload: Member }
  | { type: "DELETE_MEMBER"; payload: string }
  | {
      type: "RECORD_PAYMENT";
      payload: { payment: MonthlyPayment; updatedMember: Member };
    }
  | { type: "ADD_DISTRIBUTION"; payload: Distribution }
  | { type: "DELETE_DISTRIBUTION"; payload: string }
  | { type: "MARK_ALL_PAID"; payload: MonthlyPayment[] }
  | { type: "DELETE_PAYMENT"; payload: string }
  | { type: "UPDATE_SETTINGS"; payload: Settings }
  | { type: "LOAD_CHITS"; payload: Chit[] }
  | { type: "SET_CURRENT_CHIT"; payload: string | null }
  | { type: "ADD_CHIT"; payload: Chit }
  | { type: "REMOVE_CHIT"; payload: string };

const defaultSettings: Settings = {
  firstMonthAmount: 2000,
  monthlyAmount: 2000,
  interestRate: 2,
  durationMonths: 36,
  totalMembers: 72,
  startMonth: 1,
  startYear: 2025,
};

function nextNumericMemberId(existing: Member[]): string {
  let maxId = 0;
  for (const m of existing) {
    const digits = String(m.id).match(/\d+/g)?.join("") ?? "";
    const n = Number(digits);
    if (Number.isFinite(n)) maxId = Math.max(maxId, n);
  }
  return String(maxId + 1);
}

function upsertPayments(
  existing: MonthlyPayment[],
  incoming: MonthlyPayment[],
): MonthlyPayment[] {
  const byId = new Map(existing.map((p) => [p.id, p]));
  for (const payment of incoming) {
    byId.set(payment.id, payment);
  }
  return Array.from(byId.values());
}

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case "LOAD_DATA":
      return action.payload;

    case "SET_STATE":
      return { ...state, ...action.payload };

    case "SET_SELECTED_MONTH_YEAR":
      return {
        ...state,
        selectedMonth: action.payload.month,
        selectedYear: action.payload.year,
      };

    case "UPDATE_MEMBER": {
      const updated = state.members.map((m) =>
        m.id === action.payload.id ? action.payload : m,
      );
      return { ...state, members: updated };
    }

    case "DELETE_MEMBER": {
      return { ...state, members: state.members.filter((m) => m.id !== action.payload) };
    }

    case "RECORD_PAYMENT": {
      return {
        ...state,
        payments: upsertPayments(state.payments, [action.payload.payment]),
        members: state.members.map((m) =>
          m.id === action.payload.updatedMember.id ? action.payload.updatedMember : m,
        ),
      };
    }

    case "ADD_DISTRIBUTION": {
      const exists = state.distributions.some((d) => d.id === action.payload.id);
      return {
        ...state,
        distributions: exists
          ? state.distributions.map((d) => (d.id === action.payload.id ? action.payload : d))
          : [...state.distributions, action.payload],
      };
    }

    case "DELETE_DISTRIBUTION":
      return { ...state, distributions: state.distributions.filter((d) => d.id !== action.payload) };

    case "DELETE_PAYMENT":
      return { ...state, payments: state.payments.filter((p) => p.id !== action.payload) };

    case "UPDATE_SETTINGS":
      return { ...state, settings: action.payload };

    case "MARK_ALL_PAID":
      return { ...state, payments: upsertPayments(state.payments, action.payload) };

    case "LOAD_CHITS":
      return { ...state, chits: action.payload };

    case "SET_CURRENT_CHIT":
      return { ...state, currentChitId: action.payload };

    case "ADD_CHIT":
      return { ...state, chits: [...state.chits, action.payload] };

    case "REMOVE_CHIT":
      return { ...state, chits: state.chits.filter((c) => c.id !== action.payload) };

    default:
      return state;
  }
}

export class ChitFundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ChitFundError";
  }
}

interface ContextValue {
  state: State;
  dispatch: React.Dispatch<Action>;
  reloadFromFirestore: () => Promise<
    | { payments: MonthlyPayment[]; distributions: Distribution[]; members: Member[] }
    | undefined
  >;
  setSelectedMonthYear: (month: number, year: number) => void;
  addMember: (member: Omit<Member, "id" | "joinDate" | "balance">) => Promise<void>;
  updateMember: (member: Member) => Promise<void>;
  deleteMember: (id: string) => Promise<void>;
  recordPayment: (
    memberId: string,
    month: number,
    year: number,
    principalPaid: number,
  ) => Promise<MonthlyPayment | null>;
  markAllPaidForMonth: (month: number, year: number) => Promise<void>;
  markMembersPaidForMonth: (
    memberIds: string[],
    month: number,
    year: number,
  ) => Promise<number>;
  addDistribution: (
    memberId: string,
    month: number,
    year: number,
    amount: number,
  ) => Promise<void>;
  deleteDistribution: (distributionId: string) => Promise<void>;
  deletePayment: (memberId: string, month: number, year: number) => Promise<void>;
  updateSettings: (settings: Settings) => Promise<void>;

  getMemberPayments: (memberId: string) => MonthlyPayment[];
  getMonthPayments: (month: number, year: number) => MonthlyPayment[];
  getMemberBalance: (memberId: string) => number;
  getMemberOutstandingBalance: (memberId: string) => number;
  getTotalCollectedForMonth: (month: number, year: number) => number;
  getPaidCountForMonth: (month: number, year: number) => number;
  getPendingCountForMonth: (month: number, year: number) => number;
  getCarryForwardBalance: (month: number, year: number) => number;
  getRemainingDistributionForMonth: (month: number, year: number) => number;
  hasMemberPaid: (memberId: string, month: number, year: number) => boolean;
  hasMemberDistribution: (memberId: string, month: number, year: number) => boolean;
  getContributionAmount: (month: number, year: number) => number;
  applyContributionToAllMembersForMonth: (
    month: number,
    year: number,
    contribution: number,
  ) => Promise<void>;

  loadChits: () => Promise<void>;
  setCurrentChit: (chitId: string | null) => void;
  createChit: (name: string, settings: Settings) => Promise<string>;
  deleteChit: (chitId: string) => Promise<void>;
  getChitSummary: (chitId: string) => Promise<{ memberCount: number; totalCollected: number }>;
}

const ChitFundContext = createContext<ContextValue | null>(null);

export function ChitFundProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, {
    chits: [],
    currentChitId: null,
    members: [],
    payments: [],
    distributions: [],
    settings: defaultSettings,
    selectedMonth: defaultSettings.startMonth,
    selectedYear: defaultSettings.startYear,
  });

  const getMemberPayments = (memberId: string) => {
    return state.payments
      .filter((p) => p.memberId === memberId)
      .sort((a, b) => {
        if (a.year !== b.year) return a.year - b.year;
        return a.month - b.month;
      });
  };

  const getMemberOutstandingBalance = (memberId: string): number => {
    const member = state.members.find((m) => m.id === memberId);
    const payments = getMemberPayments(memberId);
    return resolveOutstandingBalance(member, payments);
  };

  const getMonthPayments = (month: number, year: number) => {
    return dedupePaymentsByMember(
      state.payments.filter((p) => p.month === month && p.year === year),
    );
  };

  const getTotalCollectedForMonth = (month: number, year: number) => {
    return sumTotalPaid(state.payments, month, year);
  };

  const getPaidCountForMonth = (month: number, year: number) => {
    return getPaidMemberIds(state.payments, month, year).size;
  };

  const getPendingCountForMonth = (month: number, year: number) => {
    return Math.max(0, state.members.length - getPaidCountForMonth(month, year));
  };

  const getTotalDistributedForMonth = (month: number, year: number) => {
    return state.distributions
      .filter((d) => d.month === month && d.year === year)
      .reduce((sum, d) => sum + d.amount, 0);
  };

  const getCarryForwardBalance = (month: number, year: number): number => {
    const prevMonth = month === 1 ? 12 : month - 1;
    const prevYear = month === 1 ? year - 1 : year;
    const prevMonthHasPayments = state.payments.some(
      (p) => p.month === prevMonth && p.year === prevYear,
    );
    if (!prevMonthHasPayments) return 0;
    return Math.max(
      0,
      getCarryForwardBalance(prevMonth, prevYear)
        + getTotalCollectedForMonth(prevMonth, prevYear)
        - getTotalDistributedForMonth(prevMonth, prevYear),
    );
  };

  const getRemainingDistributionForMonth = (month: number, year: number) => {
    return (
      getCarryForwardBalance(month, year)
      + getTotalCollectedForMonth(month, year)
      - getTotalDistributedForMonth(month, year)
    );
  };

  const hasMemberPaid = (memberId: string, month: number, year: number) => {
    return getPaidMemberIds(state.payments, month, year).has(memberId);
  };

  const hasMemberDistribution = (memberId: string, month: number, year: number) => {
    return state.distributions.some(
      (d) => d.memberId === memberId && d.month === month && d.year === year,
    );
  };

  const getContributionAmount = (month: number, year: number) => {
    return getMonthAmount(month, year, state.settings);
  };

  const chitId = state.currentChitId;

  const loadChits = useCallback(async () => {
    const user = auth.currentUser;
    if (!user) return;

    const snapshot = await getDocs(chitsCol(user.uid));
    const chits: Chit[] = snapshot.docs.map((d) => ({
      id: d.id,
      name: d.data().name ?? "",
      createdDate: d.data().createdDate ?? "",
      memberCount: d.data().memberCount ?? 0,
      totalCollected: d.data().totalCollected ?? 0,
      ownerId: d.data().ownerId ?? user.uid,
    }));
    dispatch({ type: "LOAD_CHITS", payload: chits });
  }, []);

  const setCurrentChit = useCallback((id: string | null) => {
    dispatch({ type: "SET_CURRENT_CHIT", payload: id });
  }, []);

  const reloadFromFirestore = useCallback(async () => {
    const user = auth.currentUser;
    if (!user || !chitId) return;

    const userId = user.uid;
    const preserveMonth = state.selectedMonth;
    const preserveYear = state.selectedYear;

    const [membersSnapshot, paymentsSnapshot, distributionsSnapshot, settingsSnap] =
      await Promise.all([
        getDocs(membersCol(userId, chitId)),
        getDocs(paymentsCol(userId, chitId)),
        getDocs(distributionsCol(userId, chitId)),
        getDoc(settingsDoc(userId, chitId)),
      ]);

    const members: Member[] = membersSnapshot.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<Member, "id">),
    }));

    const memberIdSet = new Set(members.map((m) => m.id));

    const rawPayments: MonthlyPayment[] = paymentsSnapshot.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<MonthlyPayment, "id">),
    }));

    const rawDistributions: Distribution[] = distributionsSnapshot.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<Distribution, "id">),
    }));

    const orphanPaymentDocs = rawPayments.filter((p) => !memberIdSet.has(p.memberId));
    const orphanDistributionDocs = rawDistributions.filter((d) => !memberIdSet.has(d.memberId));

    if (orphanPaymentDocs.length > 0 || orphanDistributionDocs.length > 0) {
      console.warn("Orphan records found during reloadFromFirestore:", {
        orphanPayments: orphanPaymentDocs.length,
        orphanDistributions: orphanDistributionDocs.length,
      });
    }

    const paymentsWithoutOrphans = rawPayments.filter((p) => memberIdSet.has(p.memberId));
    const distributionsWithoutOrphans = rawDistributions.filter((d) => memberIdSet.has(d.memberId));

    const AUTO_CLEAN_ORPHANS = true;
    if (AUTO_CLEAN_ORPHANS) {
      try {
        const DELETE_BATCH_SIZE = 450;
        const orphanPaymentDocRefs = orphanPaymentDocs.map((p) =>
          doc(db, "users", userId, "chits", chitId, "payments", p.id),
        );
        const orphanDistributionDocRefs = orphanDistributionDocs.map((d) =>
          doc(db, "users", userId, "chits", chitId, "distributions", d.id),
        );
        const orphanRefs = [...orphanPaymentDocRefs, ...orphanDistributionDocRefs];
        for (let i = 0; i < orphanRefs.length; i += DELETE_BATCH_SIZE) {
          const batch = writeBatch(db);
          for (const ref of orphanRefs.slice(i, i + DELETE_BATCH_SIZE)) {
            batch.delete(ref);
          }
          await batch.commit();
        }
      } catch (error) {
        console.error("Auto-clean orphan records failed:", error);
      }
    }

    const payments = normalizePaymentsCatalog(paymentsWithoutOrphans);
    const distributions = distributionsWithoutOrphans;

    const settings: Settings = settingsSnap.exists()
      ? ({ ...(settingsSnap.data() as Settings) } satisfies Settings)
      : defaultSettings;

    dispatch({
      type: "LOAD_DATA",
      payload: {
        chits: state.chits,
        currentChitId: chitId,
        members,
        payments,
        distributions,
        settings,
        selectedMonth: preserveMonth || settings.startMonth,
        selectedYear: preserveYear || settings.startYear,
      },
    });

    return { payments, distributions, members };
  }, [chitId, state.chits, state.selectedMonth, state.selectedYear]);

  const loadChitData = useCallback(async () => {
    if (!chitId) return;
    const user = auth.currentUser;
    if (!user) return;

    try {
      const data = await reloadFromFirestore();
      if (data) {
        await repairStaleGivenMoney(data.payments, data.distributions, data.members);
      }
    } catch (error) {
      console.error("Firestore load error:", error);
    }
  }, [chitId]);

  const repairRanRef = useRef("");

  const repairStaleGivenMoney = async (
    payments: MonthlyPayment[],
    distributions: Distribution[],
    members: Member[],
  ) => {
    if (repairRanRef.current === "v2") return;
    const user = auth.currentUser;
    if (!user || !chitId) return;

    const fixes: Array<{
      payment: MonthlyPayment;
      givenMoney: number;
      newBalance: number;
    }> = [];

    for (const dist of distributions) {
      const payment = payments.find(
        (p) =>
          p.memberId === dist.memberId &&
          p.month === dist.month &&
          p.year === dist.year,
      );
      if (!payment) continue;

      const expectedNewBalance =
        (payment.previousBalance - payment.principalPaid) + dist.amount;
      const needsFix =
        (payment.givenMoney ?? 0) === 0 ||
        payment.givenMoney !== dist.amount ||
        payment.newBalance !== expectedNewBalance;
      if (!needsFix) continue;

      fixes.push({ payment, givenMoney: dist.amount, newBalance: expectedNewBalance });
    }

    if (fixes.length === 0) return;

    console.info(`[repairStaleGivenMoney] Fixing ${fixes.length} payment(s)`);

    for (let i = 0; i < fixes.length; i += 450) {
      const batch = writeBatch(db);
      for (const fix of fixes.slice(i, i + 450)) {
        batch.set(
          doc(db, "users", user.uid, "chits", chitId, "payments", fix.payment.id),
          { ...fix.payment, givenMoney: fix.givenMoney, newBalance: fix.newBalance },
          { merge: true },
        );
      }
      await batch.commit();
    }

    for (const fix of fixes) {
      const member = members.find((m) => m.id === fix.payment.memberId);
      if (!member) continue;
      dispatch({
        type: "RECORD_PAYMENT",
        payload: {
          payment: { ...fix.payment, givenMoney: fix.givenMoney, newBalance: fix.newBalance },
          updatedMember: member,
        },
      });
    }

    repairRanRef.current = "v2";
  };

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (!user) {
        dispatch({
          type: "LOAD_DATA",
          payload: {
            chits: [],
            currentChitId: null,
            members: [],
            payments: [],
            distributions: [],
            settings: defaultSettings,
            selectedMonth: defaultSettings.startMonth,
            selectedYear: defaultSettings.startYear,
          },
        });
        return;
      }
      await loadChits();
    });

    return () => unsubscribe();
  }, [loadChits]);

  useEffect(() => {
    if (chitId) {
      loadChitData();
    } else {
      dispatch({
        type: "LOAD_DATA",
        payload: {
          ...state,
          members: [],
          payments: [],
          distributions: [],
          settings: defaultSettings,
          selectedMonth: defaultSettings.startMonth,
          selectedYear: defaultSettings.startYear,
        },
      });
    }
  }, [chitId]);

  const setSelectedMonthYear = (month: number, year: number) => {
    dispatch({ type: "SET_SELECTED_MONTH_YEAR", payload: { month, year } });
  };

  const addMember = async (memberData: { name: string; phone: string }) => {
    const user = auth.currentUser;
    if (!user || !chitId) return;

    const membersSnapshot = await getDocs(membersCol(user.uid, chitId));
    const existingMembers: Member[] = membersSnapshot.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<Member, "id">),
    }));

    let memberId = nextNumericMemberId(existingMembers);
    while (existingMembers.some((m) => m.id === memberId)) {
      memberId = String(Number(memberId) + 1);
    }

    const memberRef = doc(db, "users", user.uid, "chits", chitId, "members", memberId);
    const existingDoc = await getDoc(memberRef);
    if (existingDoc.exists()) {
      throw new ChitFundError(`Member ID ${memberId} already exists. Please try again.`);
    }

    const newMember = {
      name: memberData.name,
      phone: memberData.phone,
      joinDate: new Date().toISOString(),
      balance: 0,
      active: true,
      notes: "",
    };

    await setDoc(memberRef, newMember, { merge: true });

    dispatch({
      type: "SET_STATE",
      payload: {
        members: [...existingMembers, { id: memberId, ...(newMember as Omit<Member, "id">) }],
      },
    });
  };

  const updateMember = async (member: Member) => {
    const user = auth.currentUser;
    if (!user || !chitId) return;

    await setDoc(
      doc(db, "users", user.uid, "chits", chitId, "members", member.id),
      member,
      { merge: true },
    );
    dispatch({ type: "UPDATE_MEMBER", payload: member });
  };

  const deleteMember = async (id: string) => {
    const user = auth.currentUser;
    if (!user || !chitId) return;

    const userId = user.uid;

    try {
      const [paymentsSnap, distributionsSnap] = await Promise.all([
        getDocs(paymentsCol(userId, chitId)),
        getDocs(distributionsCol(userId, chitId)),
      ]);

      const paymentsToDelete = paymentsSnap.docs.filter(
        (d) => (d.data() as MonthlyPayment).memberId === id,
      );
      const distributionsToDelete = distributionsSnap.docs.filter(
        (d) => (d.data() as Distribution).memberId === id,
      );

      const DELETE_BATCH_SIZE = 450;
      const deletions: Array<{ ref: any }> = [
        { ref: doc(db, "users", userId, "chits", chitId, "members", id) },
        ...paymentsToDelete.map((d) => ({ ref: d.ref })),
        ...distributionsToDelete.map((d) => ({ ref: d.ref })),
      ];

      for (let i = 0; i < deletions.length; i += DELETE_BATCH_SIZE) {
        const batch = writeBatch(db);
        for (const item of deletions.slice(i, i + DELETE_BATCH_SIZE)) {
          batch.delete(item.ref);
        }
        await batch.commit();
      }

      await reloadFromFirestore();
    } catch (error) {
      console.error("deleteMember failed:", { memberId: id, error });
      throw error;
    }
  };

  const recordPayment = async (
    memberId: string,
    month: number,
    year: number,
    principalPaid: number,
  ): Promise<MonthlyPayment | null> => {
    const member = state.members.find((m) => m.id === memberId);
    if (!member || !chitId) return null;

    if (hasMemberPaid(memberId, month, year)) {
      throw new ChitFundError("Payment already recorded for this month.");
    }

    const memberPayments = getMemberPayments(memberId);
    const outstanding = resolveOutstandingBalance(member, memberPayments);
    const contribution = getContributionAmount(month, year);
    const calc = calculatePayment({
      outstanding,
      contribution,
      principalPaid,
      interestRate: state.settings.interestRate,
    });

    const payment: MonthlyPayment = {
      id: paymentDocId(memberId, month, year),
      memberId,
      month,
      year,
      ...calc,
      givenMoney: 0,
      paidAt: new Date().toISOString(),
    };

    const updatedMember: Member = { ...member, balance: calc.newBalance };

    const user = auth.currentUser;
    if (!user) return null;

    const batch = writeBatch(db);
    batch.set(
      doc(db, "users", user.uid, "chits", chitId, "payments", payment.id),
      payment,
      { merge: true },
    );
    batch.set(
      doc(db, "users", user.uid, "chits", chitId, "members", updatedMember.id),
      updatedMember,
      { merge: true },
    );
    await batch.commit();

    dispatch({ type: "RECORD_PAYMENT", payload: { payment, updatedMember } });
    return payment;
  };

  const buildPaymentForMember = (member: Member, month: number, year: number): MonthlyPayment => {
    const memberPayments = getMemberPayments(member.id);
    const outstanding = resolveOutstandingBalance(member, memberPayments);
    const contribution = getContributionAmount(month, year);
    const calc = calculatePayment({
      outstanding,
      contribution,
      principalPaid: 0,
      interestRate: state.settings.interestRate,
    });

    return {
      id: paymentDocId(member.id, month, year),
      memberId: member.id,
      month,
      year,
      ...calc,
      givenMoney: 0,
      paidAt: new Date().toISOString(),
    };
  };

  const markAllPaidForMonth = async (month: number, year: number) => {
    const user = auth.currentUser;
    if (!user || !chitId) return;

    const alreadyPaid = getPaidMemberIds(state.payments, month, year);
    const payments: MonthlyPayment[] = [...state.members]
      .sort((a, b) => parseInt(a.id, 10) - parseInt(b.id, 10))
      .filter((m) => !alreadyPaid.has(m.id))
      .map((member) => buildPaymentForMember(member, month, year));

    for (let i = 0; i < payments.length; i += 450) {
      const batch = writeBatch(db);
      for (const p of payments.slice(i, i + 450)) {
        batch.set(
          doc(db, "users", user.uid, "chits", chitId, "payments", p.id),
          p,
          { merge: true },
        );
      }
      await batch.commit();
    }

    if (payments.length > 0) {
      dispatch({ type: "MARK_ALL_PAID", payload: payments });
    }
  };

  const markMembersPaidForMonth = async (
    memberIds: string[],
    month: number,
    year: number,
  ): Promise<number> => {
    const user = auth.currentUser;
    if (!user || !chitId || memberIds.length === 0) return 0;

    const selectedIds = new Set(memberIds);
    const alreadyPaid = getPaidMemberIds(state.payments, month, year);

    const payments: MonthlyPayment[] = [...state.members]
      .sort((a, b) => parseInt(a.id, 10) - parseInt(b.id, 10))
      .filter((member) => selectedIds.has(member.id) && !alreadyPaid.has(member.id))
      .map((member) => buildPaymentForMember(member, month, year));

    for (let i = 0; i < payments.length; i += 450) {
      const batch = writeBatch(db);
      for (const payment of payments.slice(i, i + 450)) {
        batch.set(
          doc(db, "users", user.uid, "chits", chitId, "payments", payment.id),
          payment,
          { merge: true },
        );
      }
      await batch.commit();
    }

    if (payments.length > 0) {
      dispatch({ type: "MARK_ALL_PAID", payload: payments });
    }

    return payments.length;
  };

  const applyContributionToAllMembersForMonth = async (
    month: number,
    year: number,
    contribution: number,
  ) => {
    const user = auth.currentUser;
    if (!user || !chitId) return;

    const safeContribution = Math.max(0, contribution);
    const paymentsById = new Map(state.payments.map((p) => [p.id, p]));

    const buildUpdatedPayment = (memberId: string): MonthlyPayment => {
      const paymentId = paymentDocId(memberId, month, year);
      const existing = paymentsById.get(paymentId);

      const base: MonthlyPayment = existing
        ? existing
        : {
            id: paymentId,
            memberId,
            month,
            year,
            previousBalance: 0,
            contribution: safeContribution,
            principalPaid: 0,
            interest: 0,
            totalPaid: safeContribution,
            newBalance: 0,
            givenMoney: 0,
            paidAt: new Date().toISOString(),
          };

      return {
        ...base,
        contribution: safeContribution,
        totalPaid: safeContribution + (base.principalPaid ?? 0) + (base.interest ?? 0),
      };
    };

    const memberPayments: MonthlyPayment[] = state.members.map((m) => buildUpdatedPayment(m.id));

    for (let i = 0; i < memberPayments.length; i += 450) {
      const batch = writeBatch(db);
      for (const p of memberPayments.slice(i, i + 450)) {
        batch.set(
          doc(db, "users", user.uid, "chits", chitId, "payments", p.id),
          p,
          { merge: true },
        );
      }
      await batch.commit();
    }

    await reloadFromFirestore();
  };

  const addDistribution = async (
    memberId: string,
    month: number,
    year: number,
    amount: number,
  ) => {
    const user = auth.currentUser;
    if (!user || !chitId) return;

    if (amount <= 0) {
      throw new ChitFundError("Distribution amount must be greater than zero.");
    }

    if (hasMemberDistribution(memberId, month, year)) {
      throw new ChitFundError("This member already received a loan for this month.");
    }

    const remaining = getRemainingDistributionForMonth(month, year);
    if (amount > remaining) {
      throw new ChitFundError(
        `Cannot distribute ${amount}. Only ${Math.max(0, remaining)} remaining for this month.`,
      );
    }

    const member = state.members.find((m) => m.id === memberId);
    if (!member) return;

    const distribution: Distribution = {
      id: distributionDocId(memberId, month, year),
      memberId,
      month,
      year,
      amount,
      givenAt: new Date().toISOString(),
    };

    const updatedMember: Member = { ...member, balance: member.balance + amount };
    const paymentId = paymentDocId(memberId, month, year);
    const existingPayment = state.payments.find((p) => p.id === paymentId);

    const batch = writeBatch(db);
    batch.set(
      doc(db, "users", user.uid, "chits", chitId, "distributions", distribution.id),
      distribution,
      { merge: true },
    );
    batch.set(
      doc(db, "users", user.uid, "chits", chitId, "members", updatedMember.id),
      updatedMember,
      { merge: true },
    );

    if (existingPayment) {
      const updatedPayment = {
        ...existingPayment,
        givenMoney: (existingPayment.givenMoney ?? 0) + amount,
        newBalance: existingPayment.newBalance + amount,
      };
      batch.set(
        doc(db, "users", user.uid, "chits", chitId, "payments", paymentId),
        updatedPayment,
        { merge: true },
      );
      await batch.commit();
      dispatch({ type: "RECORD_PAYMENT", payload: { payment: updatedPayment, updatedMember } });
    } else {
      await batch.commit();
      dispatch({ type: "UPDATE_MEMBER", payload: updatedMember });
    }

    dispatch({ type: "ADD_DISTRIBUTION", payload: distribution });
  };

  const deleteDistribution = async (distributionId: string) => {
    const user = auth.currentUser;
    if (!user || !chitId) return;

    const distribution = state.distributions.find((d) => d.id === distributionId);
    if (!distribution) return;

    const member = state.members.find((m) => m.id === distribution.memberId);
    if (!member) return;

    const updatedMember: Member = {
      ...member,
      balance: Math.max(0, member.balance - distribution.amount),
    };

    const paymentId = paymentDocId(distribution.memberId, distribution.month, distribution.year);
    const existingPayment = state.payments.find((p) => p.id === paymentId);

    const batch = writeBatch(db);
    batch.delete(
      doc(db, "users", user.uid, "chits", chitId, "distributions", distributionId),
    );
    batch.set(
      doc(db, "users", user.uid, "chits", chitId, "members", updatedMember.id),
      updatedMember,
      { merge: true },
    );

    if (existingPayment) {
      const updatedPayment = {
        ...existingPayment,
        givenMoney: Math.max(0, (existingPayment.givenMoney ?? 0) - distribution.amount),
        newBalance: Math.max(0, existingPayment.newBalance - distribution.amount),
      };
      batch.set(
        doc(db, "users", user.uid, "chits", chitId, "payments", paymentId),
        updatedPayment,
        { merge: true },
      );
      await batch.commit();
      dispatch({ type: "RECORD_PAYMENT", payload: { payment: updatedPayment, updatedMember } });
    } else {
      await batch.commit();
      dispatch({ type: "UPDATE_MEMBER", payload: updatedMember });
    }

    dispatch({ type: "DELETE_DISTRIBUTION", payload: distributionId });
  };

  const deletePayment = async (memberId: string, month: number, year: number) => {
    const user = auth.currentUser;
    if (!user || !chitId) return;

    const paymentId = paymentDocId(memberId, month, year);
    const batch = writeBatch(db);
    batch.delete(doc(db, "users", user.uid, "chits", chitId, "payments", paymentId));
    await batch.commit();

    dispatch({ type: "DELETE_PAYMENT", payload: paymentId });
    await reloadFromFirestore();
  };

  const updateSettings = async (settings: Settings) => {
    const user = auth.currentUser;
    if (!user || !chitId) return;

    await setDoc(settingsDoc(user.uid, chitId), settings, { merge: true });
    dispatch({ type: "UPDATE_SETTINGS", payload: settings });
  };

  const getMemberBalance = (memberId: string) => getMemberOutstandingBalance(memberId);

  const createChit = async (name: string, chitSettings: Settings): Promise<string> => {
    const user = auth.currentUser;
    if (!user) throw new ChitFundError("Not authenticated");

    const chitRef = doc(collection(db, "users", user.uid, "chits"));
    const chitId = chitRef.id;

    const newChit: Chit = {
      id: chitId,
      name,
      createdDate: new Date().toISOString(),
      memberCount: 0,
      totalCollected: 0,
      ownerId: user.uid,
    };

    await setDoc(chitRef, newChit);
    await setDoc(settingsDoc(user.uid, chitId), chitSettings);

    dispatch({ type: "ADD_CHIT", payload: newChit });
    return chitId;
  };

  const deleteChit = async (id: string) => {
    const user = auth.currentUser;
    if (!user) return;

    const userId = user.uid;

    // Delete all subcollections first
    const [membersSnap, paymentsSnap, distributionsSnap] = await Promise.all([
      getDocs(membersCol(userId, id)),
      getDocs(paymentsCol(userId, id)),
      getDocs(distributionsCol(userId, id)),
    ]);

    const allDocs = [
      ...membersSnap.docs.map((d) => d.ref),
      ...paymentsSnap.docs.map((d) => d.ref),
      ...distributionsSnap.docs.map((d) => d.ref),
      doc(db, "users", userId, "chits", id, "settings", "chit"),
    ];

    const BATCH_SIZE = 450;
    for (let i = 0; i < allDocs.length; i += BATCH_SIZE) {
      const batch = writeBatch(db);
      for (const ref of allDocs.slice(i, i + BATCH_SIZE)) {
        batch.delete(ref);
      }
      await batch.commit();
    }

    // Delete chit document
    await deleteDoc(chitDoc(userId, id));

    dispatch({ type: "REMOVE_CHIT", payload: id });
    if (state.currentChitId === id) {
      dispatch({ type: "SET_CURRENT_CHIT", payload: null });
    }
  };

  const getChitSummary = async (chitId: string) => {
    const user = auth.currentUser;
    if (!user) return { memberCount: 0, totalCollected: 0 };

    const [membersSnap, paymentsSnap] = await Promise.all([
      getDocs(membersCol(user.uid, chitId)),
      getDocs(paymentsCol(user.uid, chitId)),
    ]);

    const members = membersSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Member, "id">) }));
    const payments = paymentsSnap.docs.map((d) => d.data() as MonthlyPayment);

    const totalCollected = payments.reduce((sum, p) => sum + (p.totalPaid ?? 0), 0);

    return { memberCount: members.length, totalCollected };
  };

  return (
    <ChitFundContext.Provider
      value={{
        state,
        dispatch,
        reloadFromFirestore,
        setSelectedMonthYear,
        addMember,
        updateMember,
        deleteMember,
        recordPayment,
        markAllPaidForMonth,
        markMembersPaidForMonth,
        addDistribution,
        deleteDistribution,
        deletePayment,
        updateSettings,
        getMemberPayments,
        getMonthPayments,
        getMemberBalance,
        getMemberOutstandingBalance,
        getTotalCollectedForMonth,
        getPaidCountForMonth,
        getPendingCountForMonth,
        getCarryForwardBalance,
        getRemainingDistributionForMonth,
        hasMemberPaid,
        hasMemberDistribution,
        getContributionAmount,
        applyContributionToAllMembersForMonth,
        loadChits,
        setCurrentChit,
        createChit,
        deleteChit,
        getChitSummary,
      }}
    >
      {children}
    </ChitFundContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useChitFund(): ContextValue {
  const ctx = useContext(ChitFundContext);
  if (!ctx) throw new Error("useChitFund must be used within ChitFundProvider");
  return ctx;
}
