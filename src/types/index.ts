export interface Member {
  id: string;
  name: string;
  phone: string;
  joinDate: string;
  balance: number;
  active?: boolean;
  notes?: string;
}

export interface MonthlyPayment {

  id: string;
  memberId: string;
  month: number;
  year: number;

  previousBalance: number;
  contribution: number;

  principalPaid: number;
  interest: number;
  totalPaid: number;

  newBalance: number;
  givenMoney: number;
  
  paidAt: string;
}

export interface Distribution {
  id: string;
  memberId: string;
  month: number;
  year: number;
  amount: number;
  givenAt: string;
}

export interface Chit {
  id: string;
  name: string;
  createdDate: string;
  memberCount: number;
  totalCollected: number;
  ownerId: string;
}

export interface Settings {
  firstMonthAmount: number;
  monthlyAmount: number;
  interestRate: number;
  durationMonths: number;
  totalMembers: number;
  startMonth: number;
  startYear: number;
}


export const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
] as const;

export type Month = typeof MONTHS[number];
