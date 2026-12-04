export type SettlementCalculationMode = 'sheetReduce' | 'totalAmountPaid';
export type SettlementDirection = 'collect' | 'payMember' | 'both' | 'balanced';

export interface SettlementMathInput {
  lastMonthBalance: number;
  sheetCount: number;
  perSheetPayout: number;
  monthlyContributionPerSheet: number;
  interestRate: number;
  mode: SettlementCalculationMode;
}

export interface SettlementMathResult {
  monthly: number;
  interest: number;
  total: number;
  payout: number;
  customerAmountDue: number;
  /** Customer due minus member payout. Positive means money comes in; negative means money goes out. */
  netDifference: number;
  /** Kept for compatibility with existing consumers: net amount for Sheet Reduce, full customer due for Total Amount Paid. */
  calculationAmount: number;
  direction: SettlementDirection;
  amountToCollect: number;
  amountToPayMember: number;
}

const safeInteger = (value: number) => Math.round(Number.isFinite(value) ? value : 0);

export function calculateLastMonthSettlement(input: SettlementMathInput): SettlementMathResult {
  const balance = Math.max(0, safeInteger(input.lastMonthBalance));
  const sheets = Math.max(1, safeInteger(input.sheetCount));
  const perSheetPayout = Math.max(0, safeInteger(input.perSheetPayout));
  const monthlyContributionPerSheet = Math.max(0, safeInteger(input.monthlyContributionPerSheet));
  const interestRate = Math.max(0, Number.isFinite(input.interestRate) ? input.interestRate : 0);

  const monthly = sheets * monthlyContributionPerSheet;
  const interest = safeInteger((balance * interestRate) / 100);
  const total = monthly + interest;
  const payout = sheets * perSheetPayout;
  const customerAmountDue = balance + total;
  const netDifference = customerAmountDue - payout;

  if (input.mode === 'totalAmountPaid') {
    return {
      monthly,
      interest,
      total,
      payout,
      customerAmountDue,
      netDifference,
      calculationAmount: customerAmountDue,
      direction: 'both',
      amountToCollect: customerAmountDue,
      amountToPayMember: payout,
    };
  }

  const direction: SettlementDirection = netDifference > 0
    ? 'collect'
    : netDifference < 0
      ? 'payMember'
      : 'balanced';
  const netAmount = Math.abs(netDifference);

  return {
    monthly,
    interest,
    total,
    payout,
    customerAmountDue,
    netDifference,
    calculationAmount: netDifference,
    direction,
    amountToCollect: direction === 'collect' ? netAmount : 0,
    amountToPayMember: direction === 'payMember' ? netAmount : 0,
  };
}

export function calculateSettlementChange(amountDue: number, amountReceived: number): number {
  return Math.max(0, safeInteger(amountReceived) - Math.max(0, safeInteger(amountDue)));
}

export function getSettlementQuickAmounts(amountDue: number): Array<{ label: string; value: number }> {
  const amount = Math.max(0, safeInteger(amountDue));
  if (amount === 0) return [];
  const options = [
    { label: 'Exact Amount', value: amount },
    { label: Math.ceil(amount / 100) * 100, value: Math.ceil(amount / 100) * 100 },
    { label: Math.ceil(amount / 500) * 500, value: Math.ceil(amount / 500) * 500 },
    { label: Math.ceil(amount / 1000) * 1000, value: Math.ceil(amount / 1000) * 1000 },
  ];
  const unique = options.filter((option, index) => options.findIndex((item) => item.value === option.value) === index);
  return unique.map((option, index) => ({
    label: index === 0 ? 'Exact Amount' : `₹${option.value.toLocaleString('en-IN')}`,
    value: option.value,
  }));
}


export interface OpeningSettlementPoolInput {
  totalLastMonthBalance: number;
  stayedBalance: number;
  monthlyContributionPerMember: number;
  totalMembers: number;
  interestRate: number;
}

export interface OpeningSettlementPoolResult {
  totalLastMonthBalance: number;
  stayedBalance: number;
  monthlyContributionTotal: number;
  interestTotal: number;
  openingPool: number;
}

/**
 * Opening pool = all members' last-month balances + stayed office cash
 * + monthly contribution for all members + interest on the combined balance.
 */
export function calculateOpeningSettlementPool(
  input: OpeningSettlementPoolInput,
): OpeningSettlementPoolResult {
  const totalLastMonthBalance = Math.max(0, safeInteger(input.totalLastMonthBalance));
  const stayedBalance = Math.max(0, safeInteger(input.stayedBalance));
  const monthlyContributionPerMember = Math.max(0, safeInteger(input.monthlyContributionPerMember));
  const totalMembers = Math.max(0, safeInteger(input.totalMembers));
  const interestRate = Math.max(0, Number.isFinite(input.interestRate) ? input.interestRate : 0);
  const monthlyContributionTotal = monthlyContributionPerMember * totalMembers;
  const interestTotal = safeInteger((totalLastMonthBalance * interestRate) / 100);
  return {
    totalLastMonthBalance,
    stayedBalance,
    monthlyContributionTotal,
    interestTotal,
    openingPool: totalLastMonthBalance + stayedBalance + monthlyContributionTotal + interestTotal,
  };
}
