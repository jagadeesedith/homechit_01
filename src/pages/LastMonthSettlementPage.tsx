import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  collection,
  doc,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import {
  ArrowLeft,
  BadgeCheck,
  LockKeyhole,
  Minus,
  Plus,
  RotateCcw,
  Save,
  Search,
  Settings2,
  ShieldCheck,
  Wallet,
  X,
  IndianRupee,
  ChevronRight,
} from 'lucide-react';
import { toast } from 'sonner';
import { db } from '@/lib/firebase';
import { useAuth } from '@/hooks/useAuth';
import { useChitFund } from '@/context/ChitFundContext';
import { SearchableMemberSelect } from '@/components/SearchableMemberSelect';
import type { Member } from '@/types';
import { calculateLastMonthSettlement, calculateOpeningSettlementPool, calculateSettlementChange, getSettlementQuickAmounts, type SettlementCalculationMode, type SettlementDirection } from '@/lib/lastMonthSettlementMath';

type CalculationMode = SettlementCalculationMode;
type SettlementStep = 'details' | 'holders';

type Setup = {
  openingBalance: number;
  openingLastMonthBalanceTotal: number;
  openingMonthlyContributionTotal: number;
  openingInterestTotal: number;
  poolFormulaVersion: number;
  perSheetPayout: number;
  monthlyContribution: number;
  interestRate: number;
  totalMembers: number;
  stayedBalance: number;
  poolAdjustmentsTotal: number;
};

type SetupForm = Omit<Setup, 'poolAdjustmentsTotal' | 'openingBalance' | 'openingLastMonthBalanceTotal' | 'openingMonthlyContributionTotal' | 'openingInterestTotal' | 'poolFormulaVersion' | 'totalMembers'>;

type Closing = {
  id: string;
  primaryMemberId: string;
  primaryMemberName: string;
  selectedMemberIds: string[];
  selectedMemberNames: string[];
  sheetCount: number;
  lastMonthBalance: number;
  monthlyContribution: number;
  interest: number;
  total: number;
  payout: number;
  calculationMode?: CalculationMode;
  calculationAmount?: number;
  settlementDirection?: SettlementDirection;
  customerMustPay: number;
  amountReceived: number;
  amountPaidToMember?: number;
  changeReturned?: number;
  extraPaidToMember?: number;
  poolDeduction?: number;
  netDifference?: number;
  netCashMovement?: number;
  adjustmentAmount?: number;
  status: 'closed' | 'reversed';
  createdAt?: unknown;
  createdBy?: string;
  reversedAt?: unknown;
  reversedBy?: string;
};

type PoolAdjustment = {
  id: string;
  amount: number;
  reason: string;
  previousRemaining: number;
  newRemaining: number;
  createdAt?: unknown;
  createdBy?: string;
};

const defaults: Setup = {
  // openingBalance stores the calculated subtotal (last-month balance +
  // monthly contribution total + opening interest), excluding stayed balance.
  openingBalance: 0,
  openingLastMonthBalanceTotal: 0,
  openingMonthlyContributionTotal: 0,
  openingInterestTotal: 0,
  poolFormulaVersion: 0,
  perSheetPayout: 27_200,
  monthlyContribution: 500,
  interestRate: 2,
  totalMembers: 0,
  stayedBalance: 0,
  poolAdjustmentsTotal: 0,
};

const toSetupForm = (value: Setup): SetupForm => ({
  perSheetPayout: value.perSheetPayout,
  monthlyContribution: value.monthlyContribution,
  interestRate: value.interestRate,
  stayedBalance: value.stayedBalance,
});

const money = (amount: number) =>
  new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(Number.isFinite(amount) ? amount : 0);

const toInteger = (value: number) => Math.round(Number.isFinite(value) ? value : 0);

function sortMembersById(members: Member[]) {
  return [...members].sort((a, b) =>
    a.id.localeCompare(b.id, 'en', { numeric: true, sensitivity: 'base' }),
  );
}


function MetricCard({
  label,
  value,
  detail,
  tone,
  icon: Icon,
}: {
  label: string;
  value: string;
  detail: string;
  tone: string;
  icon: typeof Wallet;
}) {
  return (
    <div className={`rounded-2xl border p-3 shadow-sm ${tone}`}>
      <div className="flex items-center justify-between gap-3">
        <p className="text-[10px] font-extrabold uppercase tracking-wide opacity-80 sm:text-xs">{label}</p>
        <div className="rounded-lg bg-white/70 p-1.5"><Icon size={16} /></div>
      </div>
      <p className="mt-2 text-xl font-black tracking-tight sm:text-2xl">{value}</p>
      <p className="mt-0.5 text-[10px] opacity-75 sm:text-xs">{detail}</p>
    </div>
  );
}

export function LastMonthSettlementPage({ admin = false }: { admin?: boolean }) {
  const { chitId = '' } = useParams();
  const { user } = useAuth();
  const { state, getMemberOutstandingBalance } = useChitFund();

  const [setup, setSetup] = useState<Setup>(defaults);
  const [adminValues, setAdminValues] = useState<SetupForm>(toSetupForm(defaults));
  const [closings, setClosings] = useState<Closing[]>([]);
  const [adjustments, setAdjustments] = useState<PoolAdjustment[]>([]);
  const [configLoaded, setConfigLoaded] = useState(false);
  const [recordsLoaded, setRecordsLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [query, setQuery] = useState('');
  const [memberView, setMemberView] = useState<'groups' | 'all'>('groups');
  const [activeGroupStart, setActiveGroupStart] = useState(1);

  const [showSettlement, setShowSettlement] = useState(false);
  const [settlementStep, setSettlementStep] = useState<SettlementStep>('details');
  const [primaryId, setPrimaryId] = useState('');
  const [sheetCount, setSheetCount] = useState(1);
  const [additionalHolderIds, setAdditionalHolderIds] = useState<string[]>([]);
  const [calculationMode, setCalculationMode] = useState<CalculationMode>('sheetReduce');
  const [amountReceived, setAmountReceived] = useState('');
  const [amountPaidToMember, setAmountPaidToMember] = useState('');

  const [viewRecord, setViewRecord] = useState<Closing | null>(null);
  const [confirmUndo, setConfirmUndo] = useState<Closing | null>(null);
  const [adjustmentAmount, setAdjustmentAmount] = useState('');
  const [adjustmentReason, setAdjustmentReason] = useState('');

  const base = `users/${user?.uid}/chits/${chitId}`;
  const configRef = useMemo(() => doc(db, base, 'lastMonthSettlement', 'setup'), [base]);
  const closingCol = useMemo(() => collection(db, base, 'lastMonthSettlementRecords'), [base]);
  const adjustmentCol = useMemo(() => collection(db, base, 'lastMonthSettlementAdjustments'), [base]);
  const sheetStatusRef = (memberId: string) => doc(db, base, 'lastMonthSettlementSheets', memberId);

  useEffect(() => {
    if (!user || !chitId) return;
    setConfigLoaded(false);
    setRecordsLoaded(false);

    const unsubscribeConfig = onSnapshot(
      configRef,
      (snapshot) => {
        const next = snapshot.exists()
          ? { ...defaults, ...(snapshot.data() as Partial<Setup>) }
          : { ...defaults, totalMembers: state.members.filter((member) => member.active !== false).length };
        setSetup(next);
        setAdminValues(toSetupForm(next));
        setConfigLoaded(true);
      },
      (error) => {
        console.error('Settlement setup subscription failed:', error);
        toast.error('Could not load settlement settings');
        setConfigLoaded(true);
      },
    );

    const unsubscribeClosings = onSnapshot(
      closingCol,
      (snapshot) => {
        const records = snapshot.docs.map((item) => ({
          id: item.id,
          ...(item.data() as Omit<Closing, 'id'>),
        }));
        records.sort((a, b) => {
          const aTime = (a.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
          const bTime = (b.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
          return bTime - aTime;
        });
        setClosings(records);
        setRecordsLoaded(true);
      },
      (error) => {
        console.error('Settlement records subscription failed:', error);
        toast.error('Could not load settlement records');
        setRecordsLoaded(true);
      },
    );

    const unsubscribeAdjustments = onSnapshot(
      adjustmentCol,
      (snapshot) => {
        const records = snapshot.docs.map((item) => ({
          id: item.id,
          ...(item.data() as Omit<PoolAdjustment, 'id'>),
        }));
        records.sort((a, b) => {
          const aTime = (a.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
          const bTime = (b.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
          return bTime - aTime;
        });
        setAdjustments(records);
      },
      (error) => console.error('Settlement adjustments subscription failed:', error),
    );

    return () => {
      unsubscribeConfig();
      unsubscribeClosings();
      unsubscribeAdjustments();
    };
  }, [user?.uid, chitId, configRef, closingCol, adjustmentCol, state.members.length]);

  const activeClosings = useMemo(
    () => closings.filter((record) => record.status === 'closed'),
    [closings],
  );
  const totalPaidOut = useMemo(
    () => activeClosings.reduce((sum, record) => sum + Number(record.poolDeduction ?? record.payout ?? 0), 0),
    [activeClosings],
  );
  const poolIsLocked = closings.length > 0;

  const activeMembers = useMemo(
    () => sortMembersById(state.members.filter((member) => member.active !== false)),
    [state.members],
  );
  const totalLastMonthBalance = useMemo(
    () => activeMembers.reduce((sum, member) => sum + Math.max(0, toInteger(getMemberOutstandingBalance(member.id))), 0),
    [activeMembers, getMemberOutstandingBalance],
  );
  const openingPoolCalculation = useMemo(
    () => calculateOpeningSettlementPool({
      totalLastMonthBalance,
      stayedBalance: setup.stayedBalance,
      monthlyContributionPerMember: setup.monthlyContribution,
      totalMembers: poolIsLocked ? setup.totalMembers : activeMembers.length,
      interestRate: setup.interestRate,
    }),
    [totalLastMonthBalance, setup.stayedBalance, setup.monthlyContribution, setup.totalMembers, setup.interestRate],
  );
  // Before the first settlement, preview the pool live from the member ledger.
  // Once a settlement exists, keep the opening calculation frozen for auditability.
  const openingBalanceSubtotal = poolIsLocked ? setup.openingBalance : (
    openingPoolCalculation.totalLastMonthBalance +
    openingPoolCalculation.monthlyContributionTotal +
    openingPoolCalculation.interestTotal
  );
  const openingPool = openingBalanceSubtotal + setup.stayedBalance;
  const remaining = openingPool + setup.poolAdjustmentsTotal - totalPaidOut;
  const closedIds = useMemo(
    () => new Set(activeClosings.flatMap((record) => record.selectedMemberIds || [])),
    [activeClosings],
  );
  const maxMemberNumber = useMemo(
    () => Math.max(0, ...activeMembers.map((member) => Number(member.id)).filter(Number.isFinite)),
    [activeMembers],
  );
  const memberGroups = useMemo(() => {
    const groups: number[] = [];
    for (let start = 1; start <= maxMemberNumber; start += 10) groups.push(start);
    return groups;
  }, [maxMemberNumber]);
  const filteredMembers = useMemo(() => {
    const search = query.trim().toLocaleLowerCase();
    let members = activeMembers;
    if (search) {
      return members.filter((member) =>
        `${member.id} ${member.name} ${member.phone || ''}`.toLocaleLowerCase().includes(search),
      );
    }
    if (memberView === 'groups') {
      members = members.filter((member) => {
        const memberNumber = Number(member.id);
        return Number.isFinite(memberNumber) && memberNumber >= activeGroupStart && memberNumber <= activeGroupStart + 9;
      });
    }
    return members;
  }, [activeMembers, activeGroupStart, memberView, query]);

  const primary = activeMembers.find((member) => member.id === primaryId);
  const lastBalance = primary ? Math.max(0, toInteger(getMemberOutstandingBalance(primary.id))) : 0;
  const settlementMath = calculateLastMonthSettlement({
    lastMonthBalance: lastBalance,
    sheetCount,
    perSheetPayout: setup.perSheetPayout,
    monthlyContributionPerSheet: setup.monthlyContribution,
    interestRate: setup.interestRate,
    mode: calculationMode,
  });
  const { payout, monthly, interest, total, calculationAmount } = settlementMath;
  const settlementDirection = settlementMath.direction;
  const customerAmountDue = settlementMath.customerAmountDue;
  const netDifference = settlementMath.netDifference;
  const amountToCollect = calculationMode === 'totalAmountPaid'
    ? customerAmountDue
    : settlementMath.amountToCollect;
  const amountToPayMember = calculationMode === 'totalAmountPaid'
    ? payout
    : settlementMath.amountToPayMember;
  const cashInRequired = amountToCollect;
  const cashOutRequired = amountToPayMember;
  // Cash adjustment inputs are optional. Empty (or below-due) values mean exact settlement.
  const enteredReceivedValue = amountReceived === '' ? cashInRequired : Math.max(0, toInteger(Number(amountReceived)));
  const enteredPaidValue = amountPaidToMember === '' ? cashOutRequired : Math.max(0, toInteger(Number(amountPaidToMember)));
  const receivedValue = cashInRequired > 0 ? Math.max(cashInRequired, enteredReceivedValue) : 0;
  const paidValue = cashOutRequired > 0 ? Math.max(cashOutRequired, enteredPaidValue) : 0;
  const changeReturned = cashInRequired > 0
    ? calculateSettlementChange(cashInRequired, receivedValue)
    : 0;
  const extraPaidToMember = cashOutRequired > 0
    ? Math.max(0, paidValue - cashOutRequired)
    : 0;
  const selectedAdditionalMembers = additionalHolderIds
    .filter(Boolean)
    .map((id) => activeMembers.find((member) => member.id === id))
    .filter((member): member is Member => Boolean(member));
  const selectedHolders = primary ? [primary, ...selectedAdditionalMembers] : selectedAdditionalMembers;
  const selectedIds = selectedHolders.map((member) => member.id);
  const isLoading = !configLoaded || !recordsLoaded;
  const receiveQuickAmounts = useMemo(
    () => cashInRequired > 0 ? getSettlementQuickAmounts(cashInRequired) : [],
    [cashInRequired],
  );
  const payQuickAmounts = useMemo(
    () => cashOutRequired > 0 ? getSettlementQuickAmounts(cashOutRequired) : [],
    [cashOutRequired],
  );

  const saveSetup = async () => {
    if (!user) return;
    if (Object.values(adminValues).some((value) => !Number.isFinite(value) || value < 0)) {
      toast.error('Enter valid non-negative settings');
      return;
    }
    if (poolIsLocked && (
      adminValues.monthlyContribution !== setup.monthlyContribution ||
      adminValues.interestRate !== setup.interestRate ||
      adminValues.stayedBalance !== setup.stayedBalance
    )) {
      toast.error('The opening-pool formula is locked after the first settlement. Use Pool Adjustment to record a change.');
      return;
    }
    setSaving(true);
    try {
      const calculatedSubtotal = poolIsLocked
        ? setup.openingBalance
        : openingPoolCalculation.totalLastMonthBalance + openingPoolCalculation.monthlyContributionTotal + openingPoolCalculation.interestTotal;
      await setDoc(configRef, {
        ...adminValues,
        totalMembers: poolIsLocked ? setup.totalMembers : activeMembers.length,
        openingBalance: calculatedSubtotal,
        openingLastMonthBalanceTotal: poolIsLocked ? setup.openingLastMonthBalanceTotal : openingPoolCalculation.totalLastMonthBalance,
        openingMonthlyContributionTotal: poolIsLocked ? setup.openingMonthlyContributionTotal : openingPoolCalculation.monthlyContributionTotal,
        openingInterestTotal: poolIsLocked ? setup.openingInterestTotal : openingPoolCalculation.interestTotal,
        poolFormulaVersion: 2,
        updatedAt: serverTimestamp(),
        updatedBy: user.uid,
      }, { merge: true });
      toast.success('Settlement settings saved');
    } catch (error) {
      console.error(error);
      toast.error('Unable to save settlement settings');
    } finally {
      setSaving(false);
    }
  };

  const applyPoolAdjustment = async () => {
    if (!user) return;
    const amount = toInteger(Number(adjustmentAmount));
    const reason = adjustmentReason.trim();
    if (!Number.isFinite(amount) || amount === 0 || !reason) {
      toast.error('Enter a non-zero adjustment and a reason');
      return;
    }
    setSaving(true);
    try {
      const adjustmentRef = doc(adjustmentCol);
      await runTransaction(db, async (transaction) => {
        const configSnapshot = await transaction.get(configRef);
        const config = configSnapshot.exists()
          ? { ...defaults, ...(configSnapshot.data() as Partial<Setup>) }
          : setup;
        const latestPaidOut = Number(configSnapshot.data()?.totalPaidOut ?? totalPaidOut);
        const latestAdjustmentTotal = Number(config.poolAdjustmentsTotal ?? 0);
        const baseSubtotal = poolIsLocked ? Number(config.openingBalance ?? setup.openingBalance) : openingPoolCalculation.totalLastMonthBalance + openingPoolCalculation.monthlyContributionTotal + openingPoolCalculation.interestTotal;
        const previousRemaining = baseSubtotal + Number(config.stayedBalance ?? setup.stayedBalance) + latestAdjustmentTotal - latestPaidOut;
        const newRemaining = previousRemaining + amount;
        if (newRemaining < 0) throw new Error('An adjustment cannot make the settlement pool negative.');
        transaction.set(adjustmentRef, {
          amount,
          reason,
          previousRemaining,
          newRemaining,
          createdAt: serverTimestamp(),
          createdBy: user.uid,
        });
        transaction.set(configRef, {
          openingBalance: baseSubtotal,
          totalMembers: poolIsLocked ? Number(config.totalMembers ?? setup.totalMembers) : activeMembers.length,
          ...(poolIsLocked ? {} : {
            openingLastMonthBalanceTotal: openingPoolCalculation.totalLastMonthBalance,
            openingMonthlyContributionTotal: openingPoolCalculation.monthlyContributionTotal,
            openingInterestTotal: openingPoolCalculation.interestTotal,
          }),
          poolFormulaVersion: 2,
          poolAdjustmentsTotal: latestAdjustmentTotal + amount,
          totalPaidOut: latestPaidOut,
          remainingBalance: newRemaining,
          updatedAt: serverTimestamp(),
          updatedBy: user.uid,
        }, { merge: true });
      });
      setAdjustmentAmount('');
      setAdjustmentReason('');
      toast.success('Pool adjustment recorded');
    } catch (error) {
      console.error(error);
      toast.error(error instanceof Error ? error.message : 'Unable to apply pool adjustment');
    } finally {
      setSaving(false);
    }
  };

  const openSettlement = (memberId: string) => {
    if (closedIds.has(memberId)) return;
    setPrimaryId(memberId);
    setSheetCount(1);
    setAdditionalHolderIds([]);
    setCalculationMode('sheetReduce');
    setAmountReceived('');
    setAmountPaidToMember('');
    setSettlementStep('details');
    setShowSettlement(true);
  };

  const changeSheetCount = (nextCount: number) => {
    const maxCount = activeMembers.filter((member) => !closedIds.has(member.id)).length;
    const safeCount = Math.min(Math.max(1, nextCount), Math.max(1, maxCount));
    setSheetCount(safeCount);
    setAdditionalHolderIds((current) => Array.from({ length: safeCount - 1 }, (_, index) => current[index] || ''));
    if (safeCount === 1) setSettlementStep('details');
    setAmountReceived('');
    setAmountPaidToMember('');
  };

  const setHolder = (index: number, memberId: string) => {
    setAdditionalHolderIds((current) => {
      const next = [...current];
      next[index] = memberId;
      return next;
    });
  };

  // Optional cash adjustments never gate the settlement workflow.
  const validateCashInputs = () => true;

  const continueToHolders = () => {
    if (!primary) {
      toast.error('Select a pending member from the member grid');
      return;
    }
    if (closedIds.has(primary.id)) {
      toast.error('This member is already settled');
      return;
    }
    if (!validateCashInputs()) return;
    setAdditionalHolderIds((current) => Array.from({ length: sheetCount - 1 }, (_, index) => current[index] || ''));
    setSettlementStep('holders');
  };

  const completeSettlement = async () => {
    if (!user || !primary) return;
    if (sheetCount > 1 && settlementStep !== 'holders') {
      toast.error('Select the additional sheet holders before confirming.');
      return;
    }
    if (selectedIds.length !== sheetCount || new Set(selectedIds).size !== sheetCount) {
      toast.error(`Select exactly ${sheetCount} different sheet holders`);
      return;
    }
    if (selectedIds.some((id) => closedIds.has(id))) {
      toast.error('One or more selected members already have a closed sheet');
      return;
    }
    if (!validateCashInputs()) return;

    // The pool is reduced only by cash actually paid to a member, not by
    // the member's gross payout when that amount is offset against their due.
    const actualMoneyPaid = cashOutRequired > 0 ? paidValue : 0;
    if (actualMoneyPaid > remaining) {
      toast.error('Insufficient settlement pool balance for this payout.');
      return;
    }

    setSaving(true);
    try {
      const closingRef = doc(closingCol);
      const holderNames = selectedHolders.map((member) => member.name);
      const actualMoneyReceived = cashInRequired > 0 ? receivedValue : 0;
      const retainedMoneyReceived = Math.max(0, actualMoneyReceived - changeReturned);
      const poolDeduction = actualMoneyPaid;
      const netCashMovement = retainedMoneyReceived - actualMoneyPaid;
      const offsetAmount = calculationMode === 'sheetReduce'
        ? Math.min(customerAmountDue, payout)
        : 0;

      const record: Omit<Closing, 'id'> = {
        primaryMemberId: primary.id,
        primaryMemberName: primary.name,
        selectedMemberIds: selectedIds,
        selectedMemberNames: holderNames,
        sheetCount,
        lastMonthBalance: lastBalance,
        monthlyContribution: monthly,
        interest,
        total,
        payout,
        calculationMode,
        calculationAmount,
        settlementDirection,
        customerMustPay: customerAmountDue,
        amountReceived: actualMoneyReceived,
        amountPaidToMember: actualMoneyPaid,
        changeReturned,
        extraPaidToMember,
        poolDeduction,
        netDifference,
        netCashMovement,
        adjustmentAmount: offsetAmount,
        status: 'closed',
      };

      await runTransaction(db, async (transaction) => {
        const configSnapshot = await transaction.get(configRef);
        const sheetRefs = selectedIds.map(sheetStatusRef);
        const sheetSnapshots = await Promise.all(sheetRefs.map((ref) => transaction.get(ref)));
        if (sheetSnapshots.some((snapshot) => snapshot.exists())) {
          throw new Error('A selected sheet was settled by another operation. Refresh and try again.');
        }
        const config = configSnapshot.exists()
          ? { ...defaults, ...(configSnapshot.data() as Partial<Setup>) }
          : setup;
        const latestPaidOut = Number(configSnapshot.data()?.totalPaidOut ?? totalPaidOut);
        const latestPoolAdjustment = Number(config.poolAdjustmentsTotal ?? 0);
        const baseSubtotal = poolIsLocked ? Number(config.openingBalance ?? setup.openingBalance) : openingPoolCalculation.totalLastMonthBalance + openingPoolCalculation.monthlyContributionTotal + openingPoolCalculation.interestTotal;
        const currentRemaining = baseSubtotal + Number(config.stayedBalance ?? setup.stayedBalance) + latestPoolAdjustment - latestPaidOut;
        if (poolDeduction > currentRemaining) throw new Error('Insufficient settlement pool balance. Refresh and try again.');

        transaction.set(closingRef, {
          ...record,
          createdAt: serverTimestamp(),
          createdBy: user.uid,
        });
        sheetRefs.forEach((ref, index) => {
          transaction.set(ref, {
            closingId: closingRef.id,
            memberId: selectedIds[index],
            memberName: holderNames[index],
            status: 'closed',
            updatedAt: serverTimestamp(),
          });
        });
        transaction.set(configRef, {
          openingBalance: baseSubtotal,
          totalMembers: poolIsLocked ? Number(config.totalMembers ?? setup.totalMembers) : activeMembers.length,
          ...(poolIsLocked ? {} : {
            openingLastMonthBalanceTotal: openingPoolCalculation.totalLastMonthBalance,
            openingMonthlyContributionTotal: openingPoolCalculation.monthlyContributionTotal,
            openingInterestTotal: openingPoolCalculation.interestTotal,
          }),
          poolFormulaVersion: 2,
          totalPaidOut: latestPaidOut + poolDeduction,
          remainingBalance: currentRemaining - poolDeduction,
          updatedAt: serverTimestamp(),
          updatedBy: user.uid,
        }, { merge: true });
      });

      setShowSettlement(false);
      setViewRecord(null);
      toast.success('Settlement completed. Selected sheet holders are now GREEN.');
    } catch (error) {
      console.error(error);
      toast.error(error instanceof Error ? error.message : 'Settlement could not be saved');
    } finally {
      setSaving(false);
    }
  };

  const undoSettlement = async () => {
    if (!confirmUndo || !user) return;
    setSaving(true);
    try {
      const closingRef = doc(closingCol, confirmUndo.id);
      await runTransaction(db, async (transaction) => {
        const [closingSnapshot, configSnapshot] = await Promise.all([
          transaction.get(closingRef),
          transaction.get(configRef),
        ]);
        if (!closingSnapshot.exists()) throw new Error('Settlement record was not found.');
        const latestRecord = closingSnapshot.data() as Omit<Closing, 'id'>;
        if (latestRecord.status !== 'closed') throw new Error('This settlement has already been reversed.');
        const sheetRefs = (latestRecord.selectedMemberIds || []).map(sheetStatusRef);
        const sheetSnapshots = await Promise.all(sheetRefs.map((ref) => transaction.get(ref)));
        const config = configSnapshot.exists()
          ? { ...defaults, ...(configSnapshot.data() as Partial<Setup>) }
          : setup;
        const latestPaidOut = Number(configSnapshot.data()?.totalPaidOut ?? totalPaidOut);
        const latestPoolAdjustment = Number(config.poolAdjustmentsTotal ?? 0);
        const baseSubtotal = poolIsLocked ? Number(config.openingBalance ?? setup.openingBalance) : openingPoolCalculation.totalLastMonthBalance + openingPoolCalculation.monthlyContributionTotal + openingPoolCalculation.interestTotal;
        const currentRemaining = baseSubtotal + Number(config.stayedBalance ?? setup.stayedBalance) + latestPoolAdjustment - latestPaidOut;
        const restoredAmount = Number(latestRecord.poolDeduction ?? latestRecord.payout ?? 0);
        const restoredPaidOut = Math.max(0, latestPaidOut - restoredAmount);
        const restoredRemaining = currentRemaining + restoredAmount;

        transaction.set(closingRef, {
          status: 'reversed',
          reversedAt: serverTimestamp(),
          reversedBy: user.uid,
        }, { merge: true });
        sheetRefs.forEach((ref, index) => {
          if (sheetSnapshots[index]?.exists() && sheetSnapshots[index]?.data()?.closingId === confirmUndo.id) {
            transaction.delete(ref);
          }
        });
        transaction.set(configRef, {
          poolFormulaVersion: 2,
          totalPaidOut: restoredPaidOut,
          remainingBalance: restoredRemaining,
          updatedAt: serverTimestamp(),
          updatedBy: user.uid,
        }, { merge: true });
      });
      setConfirmUndo(null);
      setViewRecord(null);
      toast.success('Settlement reversed. The payout was restored and the sheets are pending again.');
    } catch (error) {
      console.error(error);
      toast.error(error instanceof Error ? error.message : 'Could not undo settlement');
    } finally {
      setSaving(false);
    }
  };

  if (isLoading) {
    return <div className="flex min-h-[45vh] items-center justify-center"><div className="rounded-2xl border border-slate-200 bg-white px-6 py-5 text-sm font-semibold text-slate-500 shadow-sm">Loading settlement workspace…</div></div>;
  }

  if (admin) {
    const preview = calculateOpeningSettlementPool({
      totalLastMonthBalance: totalLastMonthBalance,
      stayedBalance: adminValues.stayedBalance,
      monthlyContributionPerMember: adminValues.monthlyContribution,
      totalMembers: poolIsLocked ? setup.totalMembers : activeMembers.length,
      interestRate: adminValues.interestRate,
    });
    const displayLastBalance = poolIsLocked && setup.poolFormulaVersion >= 2
      ? setup.openingLastMonthBalanceTotal
      : preview.totalLastMonthBalance;
    const displayMonthlyTotal = poolIsLocked && setup.poolFormulaVersion >= 2
      ? setup.openingMonthlyContributionTotal
      : preview.monthlyContributionTotal;
    const displayInterestTotal = poolIsLocked && setup.poolFormulaVersion >= 2
      ? setup.openingInterestTotal
      : preview.interestTotal;
    const displayStayedBalance = poolIsLocked ? setup.stayedBalance : adminValues.stayedBalance;
    const displayOpeningPool = poolIsLocked ? openingPool : preview.openingPool;
    const inputClass = 'mt-2 w-full rounded-xl border border-slate-200 bg-white px-3 py-3 text-lg font-black text-slate-900 outline-none transition focus:border-blue-400 focus:ring-4 focus:ring-blue-100 disabled:bg-slate-100 disabled:text-slate-400';

    return (
      <div className="mx-auto max-w-5xl space-y-4 pt-14 lg:pt-0">
        <div className="overflow-hidden rounded-[26px] bg-gradient-to-r from-violet-700 via-indigo-700 to-blue-700 p-5 text-white shadow-xl sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="rounded-2xl bg-white/15 p-3"><LockKeyhole size={22} /></div>
              <div><p className="text-[10px] font-bold uppercase tracking-[.18em] text-violet-100">Private workspace settings</p><h1 className="mt-1 text-2xl font-black">Last Month Settlement Setup</h1></div>
            </div>
            <Link to={`/chit/${chitId}/last-month-settlement`} className="inline-flex items-center gap-2 rounded-xl border border-white/20 bg-white/15 px-4 py-2.5 text-sm font-bold hover:bg-white/25"><ArrowLeft size={16} /> Dashboard</Link>
          </div>
          <div className="mt-4 rounded-2xl border border-white/20 bg-white/10 p-4">
            <p className="text-[10px] font-black uppercase tracking-widest text-indigo-100">Calculated Opening Settlement Pool</p>
            <p className="mt-1 text-3xl font-black tracking-tight sm:text-4xl">{money(displayOpeningPool)}</p>
            <p className="mt-1 text-xs text-indigo-100">Automatically calculated from member balances, stayed cash, monthly contribution and interest.</p>
          </div>
        </div>

        <section className="rounded-3xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
          <div className="mb-4 flex items-center gap-3">
            <div className="rounded-xl bg-blue-100 p-2.5 text-blue-700"><Settings2 size={20} /></div>
            <div><h2 className="text-lg font-black text-slate-900">Opening Pool Calculation</h2><p className="text-xs text-slate-500">The pool is calculated automatically; do not type a manual opening pool amount.</p></div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-2xl border border-blue-100 bg-blue-50 p-4">
              <p className="text-xs font-extrabold uppercase tracking-wide text-blue-700">1. Sum of Last Month Balances</p>
              <p className="mt-2 text-2xl font-black text-blue-950">{money(displayLastBalance)}</p>
              <p className="mt-1 text-xs text-blue-700">Automatically summed from {activeMembers.length} active member records.</p>
            </div>

            <div className="rounded-2xl border border-emerald-100 bg-emerald-50 p-4">
              <p className="text-xs font-extrabold uppercase tracking-wide text-emerald-700">2. Monthly Contribution</p>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <label className="text-[11px] font-bold text-emerald-900">Per member / sheet
                  <input type="number" min="0" step="1" value={adminValues.monthlyContribution} disabled={poolIsLocked} onChange={(event) => setAdminValues((current) => ({ ...current, monthlyContribution: Number(event.target.value) }))} className={inputClass} />
                </label>
                <label className="text-[11px] font-bold text-emerald-900">Active members
                  <input type="number" min="0" step="1" value={poolIsLocked ? setup.totalMembers : activeMembers.length} readOnly className={`${inputClass} cursor-not-allowed bg-emerald-50`} />
                </label>
              </div>
              <div className="mt-3 flex items-center justify-between rounded-xl bg-white px-3 py-2.5">
                <span className="text-xs font-extrabold text-emerald-800">Total monthly contribution</span>
                <span className="text-lg font-black text-emerald-950">{money(displayMonthlyTotal)}</span>
              </div>
              <p className="mt-1 text-[10px] text-emerald-700">{money(poolIsLocked ? setup.monthlyContribution : adminValues.monthlyContribution)} × {poolIsLocked ? setup.totalMembers : activeMembers.length} members</p>
            </div>

            <div className="rounded-2xl border border-violet-100 bg-violet-50 p-4">
              <p className="text-xs font-extrabold uppercase tracking-wide text-violet-700">3. Interest on Total Last Month Balance</p>
              <label className="mt-3 block text-[11px] font-bold text-violet-900">Interest rate (%)
                <input type="number" min="0" step="0.01" value={adminValues.interestRate} disabled={poolIsLocked} onChange={(event) => setAdminValues((current) => ({ ...current, interestRate: Number(event.target.value) }))} className={inputClass} />
              </label>
              <div className="mt-3 flex items-center justify-between rounded-xl bg-white px-3 py-2.5">
                <span className="text-xs font-extrabold text-violet-800">Interest amount</span>
                <span className="text-lg font-black text-violet-950">{money(displayInterestTotal)}</span>
              </div>
              <p className="mt-1 text-[10px] text-violet-700">{poolIsLocked ? setup.interestRate : adminValues.interestRate}% × {money(displayLastBalance)}</p>
            </div>

            <div className="rounded-2xl border border-amber-100 bg-amber-50 p-4">
              <p className="text-xs font-extrabold uppercase tracking-wide text-amber-800">4. Stayed Balance</p>
              <p className="mt-1 text-xs text-amber-800/75">Additional office cash brought forward.</p>
              <label className="mt-3 block text-[11px] font-bold text-amber-900">Amount
                <input type="number" min="0" step="1" value={adminValues.stayedBalance} disabled={poolIsLocked} onChange={(event) => setAdminValues((current) => ({ ...current, stayedBalance: Number(event.target.value) }))} className={inputClass} />
              </label>
            </div>
          </div>

          <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_1fr]">
            <label className="rounded-2xl border border-cyan-100 bg-cyan-50 p-4 text-xs font-extrabold text-cyan-900">Per-Sheet Settlement Payout
              <input type="number" min="0" step="1" value={adminValues.perSheetPayout} onChange={(event) => setAdminValues((current) => ({ ...current, perSheetPayout: Number(event.target.value) }))} className={inputClass} />
              <span className="mt-1 block text-[10px] font-medium text-cyan-800">Amount the office pays for each settled sheet.</span>
            </label>
            <div className="rounded-2xl border border-indigo-200 bg-gradient-to-br from-indigo-50 to-blue-50 p-4">
              <p className="text-xs font-extrabold uppercase tracking-wide text-indigo-800">Final Opening Pool</p>
              <p className="mt-2 text-3xl font-black text-indigo-950">{money(displayOpeningPool)}</p>
              <div className="mt-3 space-y-1 border-t border-indigo-200 pt-2 text-xs text-indigo-900">
                <div className="flex justify-between gap-3"><span>Last Month Balance</span><b>{money(displayLastBalance)}</b></div>
                <div className="flex justify-between gap-3"><span>Stayed Balance</span><b>{money(displayStayedBalance)}</b></div>
                <div className="flex justify-between gap-3"><span>Monthly Contribution</span><b>{money(displayMonthlyTotal)}</b></div>
                <div className="flex justify-between gap-3"><span>Interest</span><b>{money(displayInterestTotal)}</b></div>
              </div>
            </div>
          </div>

          {poolIsLocked && <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs font-semibold text-amber-900">The opening-pool inputs are locked because settlement activity has started. Use Audited Pool Adjustment to change the available pool.</p>}
          <div className="mt-4 flex flex-col justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-4 sm:flex-row sm:items-center">
            <div><p className="text-sm font-bold text-slate-800">Save settlement configuration</p><p className="text-xs text-slate-500">The opening pool is the sum of the four components shown above.</p></div>
            <button disabled={saving} onClick={saveSetup} className="inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 to-blue-600 px-5 py-3 text-sm font-extrabold text-white shadow-md hover:brightness-110 disabled:opacity-50"><Save size={17} /> {saving ? 'Saving…' : 'Save Setup'}</button>
          </div>
        </section>

        <section className="rounded-3xl border border-amber-200 bg-gradient-to-br from-amber-50 to-orange-50 p-4 shadow-sm sm:p-5">
          <div className="flex items-start gap-3"><div className="rounded-xl bg-amber-100 p-2.5 text-amber-700"><Wallet size={20} /></div><div><h2 className="text-base font-black text-amber-950">Audited Pool Adjustment</h2><p className="mt-1 text-xs leading-5 text-amber-900/75">Use this after settlements have started to add or deduct cash without rewriting the calculated opening pool.</p></div></div>
          <div className="mt-4 grid gap-3 md:grid-cols-[200px_1fr_auto]">
            <label className="text-xs font-bold text-amber-950">Adjustment Amount<input type="number" step="1" value={adjustmentAmount} onChange={(event) => setAdjustmentAmount(event.target.value)} placeholder="e.g. 5000 or -2000" className="mt-2 w-full rounded-xl border border-amber-200 bg-white px-3 py-3 text-sm font-bold text-slate-900 outline-none focus:ring-2 focus:ring-amber-300" /></label>
            <label className="text-xs font-bold text-amber-950">Reason<input value={adjustmentReason} onChange={(event) => setAdjustmentReason(event.target.value)} placeholder="Explain why the pool is changing" className="mt-2 w-full rounded-xl border border-amber-200 bg-white px-3 py-3 text-sm font-semibold text-slate-900 outline-none focus:ring-2 focus:ring-amber-300" /></label>
            <button disabled={saving} onClick={applyPoolAdjustment} className="self-end rounded-xl bg-amber-700 px-5 py-3 text-sm font-extrabold text-white shadow-sm hover:bg-amber-800 disabled:opacity-50">{saving ? 'Applying…' : 'Apply Adjustment'}</button>
          </div>
          <p className="mt-2 text-xs text-amber-900/70">Positive values add to the pool. Negative values reduce the pool. An adjustment cannot make the pool negative.</p>
          {adjustments.length > 0 && <div className="mt-4 overflow-hidden rounded-2xl border border-amber-200 bg-white"><div className="border-b border-amber-100 px-4 py-3 text-sm font-extrabold text-slate-800">Recent adjustment history</div><div className="divide-y divide-slate-100">{adjustments.slice(0, 5).map((item) => <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm"><div><p className="font-bold text-slate-800">{item.reason}</p><p className="text-xs text-slate-500">Pool: {money(item.previousRemaining)} → {money(item.newRemaining)}</p></div><p className={`font-black ${item.amount >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>{item.amount >= 0 ? '+' : '−'}{money(Math.abs(item.amount))}</p></div>)}</div></div>}
        </section>
      </div>
    );
  }

  const pendingCount = activeMembers.filter((member) => !closedIds.has(member.id)).length;

  return (
    <div className="mx-auto max-w-7xl space-y-4 pt-14 lg:pt-0">
      <header className="overflow-hidden rounded-[26px] bg-gradient-to-r from-indigo-700 via-blue-700 to-cyan-600 p-4 text-white shadow-xl sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div><p className="text-[10px] font-extrabold uppercase tracking-[.2em] text-cyan-100">36th Month · Final Closure</p><h1 className="mt-1 text-2xl font-black tracking-tight sm:text-3xl">Last Month Settlement</h1><p className="mt-1 text-xs text-blue-100">Select a pending member to settle or a green member to view its record.</p></div>
          <Link to={`/chit/${chitId}/last-month-settlement/admin`} className="inline-flex items-center gap-2 rounded-xl border border-white/20 bg-white/15 px-4 py-3 text-sm font-extrabold backdrop-blur transition hover:bg-white/25"><Settings2 size={17} /> Admin Setup</Link>
        </div>
        <div className="mt-4 grid gap-2 sm:grid-cols-3">
          <MetricCard label="Remaining Settlement Balance" value={money(remaining)} detail="Live available payout pool" tone="border-emerald-200/30 bg-emerald-400/15 text-white" icon={Wallet} />
          <MetricCard label="Opening Pool" value={money(openingPool)} detail="Opening balance + stayed balance" tone="border-white/20 bg-white/10 text-white" icon={IndianRupee} />
          <MetricCard label="Total Paid Out" value={money(totalPaidOut)} detail="Confirmed sheet payouts only" tone="border-white/20 bg-white/10 text-white" icon={BadgeCheck} />
        </div>
      </header>

      <section className="space-y-3 rounded-3xl border border-slate-200/80 bg-white/90 p-4 shadow-sm sm:p-5">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
          <div><h2 className="text-lg font-black text-slate-900">Member Settlement Status</h2><p className="mt-1 text-xs text-slate-500">Sorted by ID · Select RED to settle · Select GREEN to view history.</p><div className="mt-2 flex flex-wrap gap-2 text-[10px] font-black"><span className="rounded-full bg-blue-50 px-2.5 py-1 text-blue-700">{activeMembers.length} MEMBERS</span><span className="rounded-full bg-emerald-50 px-2.5 py-1 text-emerald-700">{closedIds.size} CLOSED</span><span className="rounded-full bg-rose-50 px-2.5 py-1 text-rose-700">{pendingCount} PENDING</span></div></div>
          <div className="relative w-full sm:max-w-xs"><Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={17} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search member ID, name or phone" className="w-full rounded-xl border border-slate-200 bg-slate-50 py-3 pl-10 pr-4 text-sm font-medium text-slate-800 outline-none transition focus:border-blue-400 focus:bg-white focus:ring-4 focus:ring-blue-100" /></div>
        </div>

        <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1">
          <button type="button" onClick={() => { setMemberView('groups'); setActiveGroupStart(memberGroups[0] ?? 1); }} className={`min-h-11 rounded-lg px-3 text-sm font-extrabold transition ${memberView === 'groups' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'}`}>Groups</button>
          <button type="button" onClick={() => setMemberView('all')} className={`min-h-11 rounded-lg px-3 text-sm font-extrabold transition ${memberView === 'all' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'}`}>All</button>
        </div>
        {memberView === 'groups' && !query.trim() && (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
            {memberGroups.map((start) => {
              const end = Math.min(start + 9, maxMemberNumber);
              const pendingInGroup = activeMembers.filter((member) => {
                const id = Number(member.id);
                return id >= start && id <= end && !closedIds.has(member.id);
              }).length;
              return (
                <button key={start} type="button" onClick={() => setActiveGroupStart(start)} className={`min-h-[64px] rounded-2xl border p-3 text-left transition ${activeGroupStart === start ? 'border-blue-500 bg-blue-50 ring-2 ring-blue-100' : 'border-slate-200 bg-slate-50 hover:border-blue-300 hover:bg-blue-50/60'}`}>
                  <span className="block text-sm font-black text-slate-900">{start}-{end}</span>
                  <span className="mt-1 block text-[11px] font-semibold text-slate-500">{pendingInGroup} pending</span>
                </button>
              );
            })}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-3 text-xs font-bold"><span className="inline-flex items-center gap-2 rounded-full bg-rose-50 px-3 py-1.5 text-rose-700"><span className="h-2.5 w-2.5 rounded-full bg-rose-500" /> RED · Pending</span><span className="inline-flex items-center gap-2 rounded-full bg-emerald-50 px-3 py-1.5 text-emerald-700"><span className="h-2.5 w-2.5 rounded-full bg-emerald-500" /> GREEN · Settled</span><span className="text-slate-500">Showing {filteredMembers.length} members</span></div>

        {filteredMembers.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-10 text-center text-sm font-semibold text-slate-500">No members match your search.</div>
        ) : (
          <div className="max-h-[55vh] min-h-[220px] overflow-y-auto overscroll-contain pr-2">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
            {filteredMembers.map((member) => {
              const isClosed = closedIds.has(member.id);
              const record = activeClosings.find((item) => item.selectedMemberIds.includes(member.id));
              return (
                <button key={member.id} type="button" onClick={() => isClosed && record ? setViewRecord(record) : openSettlement(member.id)} className={`group min-w-0 rounded-xl border-2 p-3 text-left transition-all hover:-translate-y-0.5 hover:shadow-lg focus:outline-none focus:ring-4 focus:ring-blue-100 ${isClosed ? 'border-emerald-200 bg-gradient-to-br from-emerald-50 to-green-100 hover:border-emerald-400' : 'border-rose-200 bg-gradient-to-br from-white to-rose-50 hover:border-rose-400'}`}>
                  <div className="flex items-center justify-between gap-2"><span className="text-xs font-black text-slate-500">ID #{member.id}</span><span className={`h-3 w-3 shrink-0 rounded-full ${isClosed ? 'bg-emerald-500 shadow-[0_0_0_4px_rgba(16,185,129,.13)]' : 'bg-rose-500 shadow-[0_0_0_4px_rgba(244,63,94,.10)]'}`} /></div>
                  <p className="mt-3 truncate text-sm font-extrabold text-slate-900">{member.name}</p>
                  <span className={`mt-2 inline-flex rounded-full px-2.5 py-1 text-[10px] font-black tracking-wide ${isClosed ? 'bg-emerald-600 text-white' : 'bg-rose-100 text-rose-700'}`}>{isClosed ? 'CLOSED' : 'PENDING'}</span>
                  {isClosed && <p className="mt-2 truncate text-[11px] font-semibold text-emerald-700">View settlement record</p>}
                </button>
              );
            })}
            </div>
          </div>
        )}
      </section>

      {showSettlement && primary && (
        <div className="fixed inset-0 z-[100] flex items-start justify-center overflow-y-auto bg-slate-950/65 p-3 backdrop-blur-sm sm:items-center sm:p-5">
          <div className="my-3 w-full max-w-3xl overflow-visible rounded-[28px] bg-white shadow-2xl sm:my-6">
            <div className="rounded-t-[28px] bg-gradient-to-r from-indigo-600 via-blue-600 to-cyan-600 p-5 text-white sm:p-6">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-[11px] font-black uppercase tracking-[.18em] text-blue-100">Last Month Settlement</p>
                  <h3 className="mt-1 text-2xl font-black">{settlementStep === 'details' ? 'Settlement Calculation' : 'Sheet Holder Confirmation'}</h3>
                  <p className="mt-1 text-sm text-blue-100">{primary.name} · Member ID #{primary.id}</p>
                </div>
                <button type="button" onClick={() => setShowSettlement(false)} className="rounded-xl bg-white/15 p-2 transition hover:bg-white/25" aria-label="Close settlement"><X size={20} /></button>
              </div>
              {sheetCount > 1 && (
                <div className="mt-4 flex items-center gap-2 text-xs font-bold">
                  <span className={`rounded-full px-3 py-1.5 ${settlementStep === 'details' ? 'bg-white text-indigo-700' : 'bg-white/15 text-white'}`}>1 · Calculate</span>
                  <ChevronRight size={14} className="text-white/60" />
                  <span className={`rounded-full px-3 py-1.5 ${settlementStep === 'holders' ? 'bg-white text-indigo-700' : 'bg-white/15 text-white'}`}>2 · Confirm holders</span>
                </div>
              )}
            </div>

            {settlementStep === 'details' ? (
              <div className="space-y-5 p-4 sm:p-6">
                <div className="rounded-2xl border border-blue-100 bg-gradient-to-r from-blue-50 to-indigo-50 p-4">
                  <p className="text-xs font-black uppercase tracking-wide text-blue-700">Last Month Balance</p>
                  <p className="mt-1 text-3xl font-black tracking-tight text-slate-900">{money(lastBalance)}</p>
                </div>

                <div className="grid grid-cols-3 gap-2 sm:gap-3">
                  <div className="rounded-2xl border border-blue-100 bg-blue-50 p-3"><p className="text-[10px] font-black uppercase tracking-wide text-blue-700 sm:text-xs">Monthly</p><p className="mt-2 text-base font-black text-blue-950 sm:text-xl">{money(monthly)}</p><p className="mt-1 text-[10px] text-blue-700">{sheetCount} × {money(setup.monthlyContribution)}</p></div>
                  <div className="rounded-2xl border border-violet-100 bg-violet-50 p-3"><p className="text-[10px] font-black uppercase tracking-wide text-violet-700 sm:text-xs">Interest</p><p className="mt-2 text-base font-black text-violet-950 sm:text-xl">{money(interest)}</p><p className="mt-1 text-[10px] text-violet-700">{setup.interestRate}% of balance</p></div>
                  <div className="rounded-2xl border border-emerald-100 bg-emerald-50 p-3"><p className="text-[10px] font-black uppercase tracking-wide text-emerald-700 sm:text-xs">Total</p><p className="mt-2 text-base font-black text-emerald-950 sm:text-xl">{money(total)}</p><p className="mt-1 text-[10px] text-emerald-700">Monthly + Interest</p></div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-3 sm:p-4">
                  <div><p className="text-sm font-extrabold text-slate-800">Sheet selector</p><p className="text-xs text-slate-500">Each sheet payout: {money(setup.perSheetPayout)}</p></div>
                  <div className="flex items-center gap-3">
                    <button type="button" onClick={() => changeSheetCount(sheetCount - 1)} disabled={sheetCount <= 1} className="rounded-xl bg-rose-100 p-3 text-rose-700 transition hover:bg-rose-200 disabled:cursor-not-allowed disabled:opacity-40" aria-label="Reduce sheet count"><Minus size={18} /></button>
                    <span className="min-w-8 text-center text-2xl font-black text-slate-900">{sheetCount}</span>
                    <button type="button" onClick={() => changeSheetCount(sheetCount + 1)} disabled={sheetCount >= activeMembers.filter((member) => !closedIds.has(member.id)).length} className="rounded-xl bg-emerald-100 p-3 text-emerald-700 transition hover:bg-emerald-200 disabled:cursor-not-allowed disabled:opacity-40" aria-label="Increase sheet count"><Plus size={18} /></button>
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <button type="button" onClick={() => { setCalculationMode('sheetReduce'); setAmountReceived(''); setAmountPaidToMember(''); }} className={`rounded-2xl border-2 p-4 text-left transition ${calculationMode === 'sheetReduce' ? 'border-blue-500 bg-blue-50 shadow-sm ring-2 ring-blue-100' : 'border-slate-200 bg-white hover:border-blue-200'}`}>
                    <span className="text-sm font-black text-slate-900">Sheet Reduce Amount</span>
                    <p className="mt-1 text-xs text-slate-500">Adjust customer amount due against the member payout; only the difference is exchanged.</p>
                  </button>
                  <button type="button" onClick={() => { setCalculationMode('totalAmountPaid'); setAmountReceived(''); setAmountPaidToMember(''); }} className={`rounded-2xl border-2 p-4 text-left transition ${calculationMode === 'totalAmountPaid' ? 'border-violet-500 bg-violet-50 shadow-sm ring-2 ring-violet-100' : 'border-slate-200 bg-white hover:border-violet-200'}`}>
                    <span className="text-sm font-black text-slate-900">Total Amount Paid</span>
                    <p className="mt-1 text-xs text-slate-500">Collect the full customer amount and pay the full sheet payout separately.</p>
                  </button>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="rounded-2xl border border-emerald-200 bg-gradient-to-br from-emerald-50 to-teal-50 p-4">
                    <div className="flex items-center justify-between gap-2"><p className="text-[11px] font-black uppercase tracking-wide text-emerald-700">+ Money Comes IN</p><span className="rounded-full bg-emerald-600 px-2 py-1 text-[10px] font-black text-white">GREEN</span></div>
                    <p className="mt-2 text-2xl font-black text-emerald-950">+{money(calculationMode === 'totalAmountPaid' ? customerAmountDue : Math.max(0, netDifference))}</p>
                    <p className="mt-1 text-xs text-emerald-800">{calculationMode === 'totalAmountPaid' ? 'Full amount customer must pay' : 'Net amount customer pays after payout reduction'}</p>
                  </div>
                  <div className="rounded-2xl border border-rose-200 bg-gradient-to-br from-rose-50 to-red-50 p-4">
                    <div className="flex items-center justify-between gap-2"><p className="text-[11px] font-black uppercase tracking-wide text-rose-700">− Money Goes OUT</p><span className="rounded-full bg-rose-600 px-2 py-1 text-[10px] font-black text-white">RED</span></div>
                    <p className="mt-2 text-2xl font-black text-rose-950">−{money(calculationMode === 'totalAmountPaid' ? payout : Math.max(0, -netDifference))}</p>
                    <p className="mt-1 text-xs text-rose-800">{calculationMode === 'totalAmountPaid' ? 'Full payout paid to member' : 'Net amount office pays after adjustment'}</p>
                  </div>
                </div>

                {calculationMode === 'sheetReduce' ? (
                  <div className={`rounded-2xl border p-4 ${settlementDirection === 'payMember' ? 'border-rose-200 bg-rose-50' : settlementDirection === 'collect' ? 'border-emerald-200 bg-emerald-50' : 'border-sky-200 bg-sky-50'}`}>
                    <p className="text-[11px] font-black uppercase tracking-[.16em] text-slate-600">Net cash settlement</p>
                    <p className={`mt-1 text-4xl font-black tracking-tight ${settlementDirection === 'payMember' ? 'text-rose-700' : settlementDirection === 'collect' ? 'text-emerald-700' : 'text-sky-800'}`}>
                      {money(Math.abs(netDifference))}
                    </p>
                    <p className="mt-1 text-sm font-bold text-slate-700">
                      {settlementDirection === 'payMember' ? '− Office pays this amount to the member' : settlementDirection === 'collect' ? '+ Customer pays this amount to the office' : 'No cash exchange — both amounts are equal'}
                    </p>
                    <div className="mt-3 grid grid-cols-2 gap-2 border-t border-black/10 pt-3 text-xs"><div><p className="text-slate-500">Customer amount due</p><p className="font-black text-emerald-800">{money(customerAmountDue)}</p></div><div><p className="text-slate-500">Member sheet payout</p><p className="font-black text-rose-800">{money(payout)}</p></div></div>
                  </div>
                ) : (
                  <div className="rounded-2xl border border-indigo-100 bg-indigo-50 p-4">
                    <p className="text-[11px] font-black uppercase tracking-wide text-indigo-700">Separate transactions — no reduction</p>
                    <p className="mt-2 text-sm font-semibold text-indigo-950">Customer amount due and member payout are handled independently. Both full amounts must be recorded.</p>
                    <div className="mt-3 flex items-center justify-between border-t border-indigo-200 pt-3 text-sm"><span className="font-bold text-emerald-800">Net cash movement</span><span className={`font-black ${netDifference >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>{netDifference >= 0 ? '+' : '−'}{money(Math.abs(netDifference))}</span></div>
                  </div>
                )}

                {(cashInRequired > 0) && (
                  <div className="rounded-2xl border border-emerald-200 bg-white p-4">
                    <label className="block text-sm font-extrabold text-emerald-800">+ Amount Received <span className="font-semibold text-slate-500">(Money Comes IN)</span>
                      <input type="number" min="0" step="1" value={amountReceived} onChange={(event) => setAmountReceived(event.target.value)} placeholder={`Optional · exact ${money(cashInRequired)} if left empty`} className="mt-2 w-full rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-2xl font-black text-emerald-950 outline-none transition focus:border-emerald-400 focus:bg-white focus:ring-4 focus:ring-emerald-100" />
                    </label>
                    <div className="mt-3 flex flex-wrap gap-2">{receiveQuickAmounts.map((option, index) => <button key={`receive-${option.value}-${index}`} type="button" onClick={() => setAmountReceived(String(option.value))} className={`rounded-xl border px-3 py-2 text-xs font-extrabold transition ${index === 0 ? 'border-emerald-300 bg-emerald-100 text-emerald-900' : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-emerald-300 hover:bg-emerald-50'}`}>{option.label}</button>)}</div>
                    <div className="mt-3 flex items-center justify-between rounded-xl bg-emerald-50 px-3 py-2 text-sm"><span className="font-bold text-emerald-800">Change to return (optional)</span><span className="font-black text-emerald-800">{money(changeReturned)}</span></div>
                  </div>
                )}

                {(cashOutRequired > 0) && (
                  <div className="rounded-2xl border border-rose-200 bg-white p-4">
                    <label className="block text-sm font-extrabold text-rose-800">− Amount Paid to Member <span className="font-semibold text-slate-500">(Money Goes OUT)</span>
                      <input type="number" min="0" step="1" value={amountPaidToMember} onChange={(event) => setAmountPaidToMember(event.target.value)} placeholder={`Optional · exact ${money(cashOutRequired)} if left empty`} className="mt-2 w-full rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-2xl font-black text-rose-950 outline-none transition focus:border-rose-400 focus:bg-white focus:ring-4 focus:ring-rose-100" />
                    </label>
                    <div className="mt-3 flex flex-wrap gap-2">{payQuickAmounts.map((option, index) => <button key={`pay-${option.value}-${index}`} type="button" onClick={() => setAmountPaidToMember(String(option.value))} className={`rounded-xl border px-3 py-2 text-xs font-extrabold transition ${index === 0 ? 'border-rose-300 bg-rose-100 text-rose-900' : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-rose-300 hover:bg-rose-50'}`}>{option.label}</button>)}</div>
                    <div className="mt-3 flex items-center justify-between rounded-xl bg-rose-50 px-3 py-2 text-sm"><span className="font-bold text-rose-800">Extra paid to member (optional)</span><span className="font-black text-rose-800">{money(extraPaidToMember)}</span></div>
                  </div>
                )}

                {cashInRequired === 0 && cashOutRequired === 0 && (
                  <div className="rounded-2xl border border-sky-200 bg-sky-50 p-4 text-sm font-bold text-sky-900">The customer amount due and member payout are equal. No cash needs to be collected or paid in Sheet Reduce Amount mode.</div>
                )}

                <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
                  <p className="mb-2 text-[10px] font-black uppercase tracking-wide text-slate-500">Compact cash summary</p>
                  <div className="flex items-center justify-between gap-3 text-sm"><span className="font-bold text-emerald-700">+ Money Comes IN</span><span className="font-black text-emerald-700">+{money(cashInRequired > 0 ? Math.max(0, receivedValue - changeReturned) : 0)}</span></div>
                  <div className="mt-1 flex items-center justify-between gap-3 text-sm"><span className="font-bold text-rose-700">− Money Goes OUT</span><span className="font-black text-rose-700">−{money(cashOutRequired > 0 ? paidValue : 0)}</span></div>
                  <div className="mt-2 flex items-center justify-between gap-3 border-t border-slate-200 pt-2 text-sm"><span className="font-black text-slate-700">Net cash movement</span><span className={`font-black ${(cashInRequired > 0 ? receivedValue - changeReturned : 0) - (cashOutRequired > 0 ? paidValue : 0) >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>{((cashInRequired > 0 ? receivedValue - changeReturned : 0) - (cashOutRequired > 0 ? paidValue : 0)) >= 0 ? '+' : '−'}{money(Math.abs((cashInRequired > 0 ? receivedValue - changeReturned : 0) - (cashOutRequired > 0 ? paidValue : 0)))}</span></div>
                </div>

                <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
                  <button type="button" onClick={() => setShowSettlement(false)} className="rounded-xl border border-slate-200 px-5 py-3 text-sm font-bold text-slate-600 hover:bg-slate-50">Cancel</button>
                  {sheetCount === 1 ? (
                    <button type="button" onClick={completeSettlement} disabled={saving} className="inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 px-6 py-3 text-sm font-extrabold text-white shadow-lg transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"><ShieldCheck size={17} /> {saving ? 'Saving…' : 'Confirm Payment'}</button>
                  ) : (
                    <button type="button" onClick={continueToHolders} disabled={false} className="inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 px-6 py-3 text-sm font-extrabold text-white shadow-lg transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40">Continue to Confirmation <ChevronRight size={17} /></button>
                  )}
                </div>
              </div>
            ) : (
              <div className="space-y-5 p-4 sm:p-6">
                <div className="rounded-2xl border border-indigo-100 bg-indigo-50 p-4"><p className="text-sm font-black text-indigo-950">Select the additional sheet holder(s)</p><p className="mt-1 text-xs leading-5 text-indigo-800">The main member is already assigned to Sheet 1. Select {Math.max(0, sheetCount - 1)} additional member(s) for the remaining sheets.</p></div>
                <div className="flex items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4"><div><p className="text-xs font-black uppercase tracking-wide text-emerald-700">Sheet 1 · Main member</p><p className="mt-1 font-extrabold text-emerald-950">{primary.name} (#{primary.id})</p></div><span className="rounded-full bg-emerald-600 px-3 py-1 text-[10px] font-black text-white">AUTO SELECTED</span></div>
                {Array.from({ length: Math.max(0, sheetCount - 1) }, (_, index) => {
                  const usedByOtherSlots = additionalHolderIds.filter((id, slotIndex) => slotIndex !== index && id);
                  const candidates = activeMembers.filter((member) => member.id !== primary.id && !closedIds.has(member.id) && !usedByOtherSlots.includes(member.id));
                  return <div key={`holder-slot-${index}`} className="rounded-2xl border border-slate-200 p-4"><p className="mb-2 text-xs font-black uppercase tracking-wide text-slate-500">Sheet {index + 2} · Additional holder</p><SearchableMemberSelect members={candidates} value={additionalHolderIds[index] || ''} onChange={(memberId) => setHolder(index, memberId)} placeholder="Search by member name or ID" className="w-full" /></div>;
                })}
                <div className="rounded-2xl border border-slate-200 bg-white p-4">
                  <h4 className="text-sm font-black text-slate-900">Final payment summary</h4>
                  <div className="mt-3 space-y-2 text-sm">
                    <div className="flex justify-between gap-3"><span className="text-slate-500">Main member</span><span className="font-bold text-slate-800">{primary.name} (#{primary.id})</span></div>
                    <div className="flex justify-between gap-3"><span className="text-slate-500">Sheet holders</span><span className="text-right font-bold text-slate-800">{selectedHolders.map((member) => `${member.name} (#${member.id})`).join(', ')}</span></div>
                    <div className="flex justify-between gap-3"><span className="text-slate-500">Number of sheets</span><span className="font-bold text-slate-800">{sheetCount}</span></div>
                    <div className="flex justify-between gap-3"><span className="text-slate-500">Customer amount due</span><span className="font-bold text-emerald-700">{money(customerAmountDue)}</span></div>
                    <div className="flex justify-between gap-3"><span className="text-slate-500">Member gross payout</span><span className="font-bold text-rose-700">{money(payout)}</span></div>
                    <div className="flex justify-between gap-3"><span className="text-slate-500">+ Money received</span><span className="font-bold text-emerald-700">{money(cashInRequired > 0 ? Math.max(0, receivedValue - changeReturned) : 0)}</span></div>
                    <div className="flex justify-between gap-3"><span className="text-slate-500">− Money paid to member</span><span className="font-bold text-rose-700">{money(cashOutRequired > 0 ? paidValue : 0)}</span></div>
                    {changeReturned > 0 && <div className="flex justify-between gap-3"><span className="text-slate-500">Change returned</span><span className="font-bold text-emerald-700">{money(changeReturned)}</span></div>}
                    {extraPaidToMember > 0 && <div className="flex justify-between gap-3"><span className="text-slate-500">Extra paid to member (optional)</span><span className="font-bold text-rose-700">{money(extraPaidToMember)}</span></div>}
                  </div>
                </div>
                {selectedIds.length !== sheetCount && <p className="rounded-xl bg-amber-50 px-4 py-3 text-xs font-bold text-amber-800">Select {sheetCount - 1 - selectedAdditionalMembers.length} more additional holder(s) to continue.</p>}
                <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between"><button type="button" onClick={() => setSettlementStep('details')} className="rounded-xl border border-slate-200 px-5 py-3 text-sm font-bold text-slate-600 hover:bg-slate-50">Back</button><button type="button" disabled={saving || selectedIds.length !== sheetCount} onClick={completeSettlement} className="inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 px-6 py-3 text-sm font-extrabold text-white shadow-lg transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"><ShieldCheck size={17} /> {saving ? 'Saving settlement…' : 'Confirm Payment & Close Sheets'}</button></div>
              </div>
            )}
          </div>
        </div>
      )}

      {viewRecord && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"><div className="w-full max-w-lg rounded-3xl bg-white p-6 shadow-2xl"><div className="flex items-start justify-between gap-3"><div className="flex items-center gap-3"><div className="rounded-xl bg-emerald-100 p-3 text-emerald-700"><BadgeCheck size={22} /></div><div><p className="text-xs font-black uppercase tracking-wide text-emerald-700">Completed settlement</p><h3 className="text-xl font-black text-slate-900">{viewRecord.primaryMemberName}</h3><p className="text-xs text-slate-500">Member ID #{viewRecord.primaryMemberId}</p></div></div><button type="button" onClick={() => setViewRecord(null)} className="rounded-lg p-2 text-slate-400 hover:bg-slate-100"><X size={19} /></button></div><div className="mt-5 space-y-2 rounded-2xl bg-slate-50 p-4 text-sm"><div className="flex justify-between gap-3"><span className="text-slate-500">Sheet holders</span><span className="text-right font-bold text-slate-800">{viewRecord.selectedMemberNames.map((name, index) => `${name} (#${viewRecord.selectedMemberIds[index]})`).join(', ')}</span></div><div className="flex justify-between"><span className="text-slate-500">Sheet count</span><span className="font-bold">{viewRecord.sheetCount}</span></div><div className="flex justify-between"><span className="text-slate-500">Calculation mode</span><span className="font-bold">{viewRecord.calculationMode === 'totalAmountPaid' ? 'Total Amount Paid' : 'Sheet Reduce Amount'}</span></div><div className="flex justify-between"><span className="text-slate-500">Customer amount due</span><span className="font-bold text-emerald-700">{money(viewRecord.customerMustPay)}</span></div><div className="flex justify-between"><span className="text-slate-500">Member gross payout</span><span className="font-bold text-rose-700">{money(viewRecord.payout)}</span></div><div className="flex justify-between"><span className="text-slate-500">+ Money actually received</span><span className="font-bold text-emerald-700">+{money(Math.max(0, viewRecord.amountReceived - (viewRecord.changeReturned || 0)))}</span></div><div className="flex justify-between"><span className="text-slate-500">− Money paid to member</span><span className="font-bold text-rose-700">−{money(viewRecord.amountPaidToMember ?? viewRecord.poolDeduction ?? viewRecord.payout)}</span></div><div className="flex justify-between"><span className="text-slate-500">Change returned</span><span className="font-bold text-emerald-700">{money(viewRecord.changeReturned || 0)}</span></div><div className="flex justify-between"><span className="text-slate-500">Extra paid to member (optional)</span><span className="font-bold text-rose-700">{money(viewRecord.extraPaidToMember || 0)}</span></div><div className="flex justify-between border-t border-slate-200 pt-2"><span className="font-extrabold text-slate-700">Pool cash deduction</span><span className="font-black text-rose-700">{money(viewRecord.poolDeduction ?? viewRecord.payout)}</span></div></div><div className="mt-5 flex gap-3"><button type="button" onClick={() => setViewRecord(null)} className="flex-1 rounded-xl border border-slate-200 px-4 py-3 text-sm font-bold text-slate-600">Close</button><button type="button" onClick={() => setConfirmUndo(viewRecord)} className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-amber-600 px-4 py-3 text-sm font-bold text-white hover:bg-amber-700"><RotateCcw size={16} /> Undo Settlement</button></div></div></div>
      )}

      {confirmUndo && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-sm"><div className="w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl"><div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-100 text-amber-700"><RotateCcw size={24} /></div><h3 className="mt-4 text-center text-xl font-black text-slate-900">Undo this settlement?</h3><p className="mt-2 text-center text-sm leading-6 text-slate-500">This reverses the actual cash payout of {money(confirmUndo.poolDeduction ?? confirmUndo.payout)}, restores it to the pool, and reopens {confirmUndo.selectedMemberNames.join(', ')}. The original record is retained for audit.</p><div className="mt-6 flex gap-3"><button type="button" disabled={saving} onClick={() => setConfirmUndo(null)} className="flex-1 rounded-xl border border-slate-200 px-4 py-3 text-sm font-bold text-slate-600">Cancel</button><button type="button" disabled={saving} onClick={undoSettlement} className="flex-1 rounded-xl bg-amber-600 px-4 py-3 text-sm font-bold text-white disabled:opacity-50">{saving ? 'Reversing…' : 'Confirm Undo'}</button></div></div></div>
      )}
    </div>
  );
}
