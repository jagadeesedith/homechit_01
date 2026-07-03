import {
  doc,
  setDoc,
  collection,
} from 'firebase/firestore';

import {
  db,
  auth,
} from './lib/firebase';

export async function setupFirestore() {
  const user = auth.currentUser;

  if (!user) {
    alert('Login first');
    return;
  }

  const chitRef = doc(collection(db, 'users', user.uid, 'chits'));
  const chitId = chitRef.id;

  // Create chit document
  await setDoc(chitRef, {
    id: chitId,
    name: 'Chit 2025',
    createdDate: new Date().toISOString(),
    memberCount: 60,
    totalCollected: 0,
    ownerId: user.uid,
  });

  // Settings
  const settingsRef = doc(db, 'users', user.uid, 'chits', chitId, 'settings', 'chit');
  await setDoc(settingsRef, {
    firstMonthAmount: 2000,
    monthlyAmount: 500,
    interestRate: 2,
    durationMonths: 36,
    totalMembers: 60,
    startMonth: 4,
    startYear: 2026,
  });

  // Sample member
  await setDoc(
    doc(db, 'users', user.uid, 'chits', chitId, 'members', '1'),
    {
      name: 'Sample Member',
      phone: '9876543210',
      joinDate: new Date().toLocaleDateString(),
      balance: 0,
      active: true,
      notes: '',
    },
    { merge: true },
  );

  alert(`Firestore setup complete. Chit ID: ${chitId}`);
}
