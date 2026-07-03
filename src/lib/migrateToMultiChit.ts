import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  deleteDoc,
  writeBatch,
} from "firebase/firestore";

import { db } from "@/lib/firebase";
import type { Chit, Distribution, Member, MonthlyPayment, Settings } from "@/types";

const DELETE_BATCH_SIZE = 450;

/**
 * Migrates existing flat Firestore data (users/{uid}/members|payments|distributions|settings)
 * into the new chit-scoped structure (users/{uid}/chits/{chitId}/...).
 *
 * This is a one-time migration for existing users who have data in the old format.
 */
export async function migrateFlatDataToChit(
  userId: string,
  chitName: string,
): Promise<string> {
  // 1. Read existing flat data
  const [membersSnap, paymentsSnap, distributionsSnap, settingsSnap] =
    await Promise.all([
      getDocs(collection(db, "users", userId, "members")),
      getDocs(collection(db, "users", userId, "payments")),
      getDocs(collection(db, "users", userId, "distributions")),
      getDoc(doc(db, "users", userId, "settings", "chit")),
    ]);

  if (membersSnap.empty && paymentsSnap.empty && distributionsSnap.empty) {
    throw new Error("No data to migrate");
  }

  const members: Member[] = membersSnap.docs.map((d) => ({
    id: d.id,
    ...(d.data() as Omit<Member, "id">),
  }));

  const payments: MonthlyPayment[] = paymentsSnap.docs.map((d) => ({
    id: d.id,
    ...(d.data() as Omit<MonthlyPayment, "id">),
  }));

  const distributions: Distribution[] = distributionsSnap.docs.map((d) => ({
    id: d.id,
    ...(d.data() as Omit<Distribution, "id">),
  }));

  const settings: Settings | null = settingsSnap.exists()
    ? (settingsSnap.data() as Settings)
    : null;

  // 2. Create chit document
  const chitRef = doc(collection(db, "users", userId, "chits"));
  const chitId = chitRef.id;

  const totalCollected = payments.reduce((sum, p) => sum + (p.totalPaid ?? 0), 0);

  const chitData: Chit = {
    id: chitId,
    name: chitName,
    createdDate: new Date().toISOString(),
    memberCount: members.length,
    totalCollected,
    ownerId: userId,
  };

  await setDoc(chitRef, chitData);

  // 3. Write members to chit scope
  for (let i = 0; i < members.length; i += DELETE_BATCH_SIZE) {
    const batch = writeBatch(db);
    for (const member of members.slice(i, i + DELETE_BATCH_SIZE)) {
      batch.set(
        doc(db, "users", userId, "chits", chitId, "members", member.id),
        member,
        { merge: true },
      );
    }
    await batch.commit();
  }

  // 4. Write payments to chit scope
  for (let i = 0; i < payments.length; i += DELETE_BATCH_SIZE) {
    const batch = writeBatch(db);
    for (const payment of payments.slice(i, i + DELETE_BATCH_SIZE)) {
      batch.set(
        doc(db, "users", userId, "chits", chitId, "payments", payment.id),
        payment,
        { merge: true },
      );
    }
    await batch.commit();
  }

  // 5. Write distributions to chit scope
  for (let i = 0; i < distributions.length; i += DELETE_BATCH_SIZE) {
    const batch = writeBatch(db);
    for (const dist of distributions.slice(i, i + DELETE_BATCH_SIZE)) {
      batch.set(
        doc(db, "users", userId, "chits", chitId, "distributions", dist.id),
        dist,
        { merge: true },
      );
    }
    await batch.commit();
  }

  // 6. Write settings
  if (settings) {
    await setDoc(
      doc(db, "users", userId, "chits", chitId, "settings", "chit"),
      settings,
      { merge: true },
    );
  }

  return chitId;
}

/**
 * Checks whether the user has data in the old flat format (before multi-chit migration).
 */
export async function hasFlatData(userId: string): Promise<boolean> {
  const snap = await getDocs(
    collection(db, "users", userId, "members"),
  );
  return !snap.empty;
}

/**
 * Deletes old flat-format data after successful migration.
 * Call this only after verifying the migration was successful.
 */
export async function deleteFlatData(userId: string): Promise<void> {
  const collections = ["members", "payments", "distributions"] as const;

  for (const colName of collections) {
    while (true) {
      const snap = await getDocs(
        collection(db, "users", userId, colName),
      );
      if (snap.empty) break;

      const batch = writeBatch(db);
      snap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }
  }

  // Delete old settings
  const settingsRef = doc(db, "users", userId, "settings", "chit");
  const settingsSnap = await getDoc(settingsRef);
  if (settingsSnap.exists()) {
    await deleteDoc(settingsRef);
  }
}
