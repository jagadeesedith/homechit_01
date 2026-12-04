import { describe, expect, it } from 'vitest';
import {
  calculateLastMonthSettlement,
  calculateOpeningSettlementPool,
  calculateSettlementChange,
  getSettlementQuickAmounts,
} from './lastMonthSettlementMath';

describe('last month settlement calculations', () => {
  const base = {
    lastMonthBalance: 124000,
    sheetCount: 2,
    perSheetPayout: 27200,
    monthlyContributionPerSheet: 500,
    interestRate: 2,
  };

  it('calculates Sheet Reduce Amount as customer due less member payout', () => {
    const result = calculateLastMonthSettlement({ ...base, mode: 'sheetReduce' });
    expect(result.monthly).toBe(1000);
    expect(result.interest).toBe(2480);
    expect(result.total).toBe(3480);
    expect(result.customerAmountDue).toBe(127480);
    expect(result.payout).toBe(54400);
    expect(result.netDifference).toBe(73080);
    expect(result.amountToCollect).toBe(73080);
    expect(result.amountToPayMember).toBe(0);
    expect(result.direction).toBe('collect');
  });

  it('shows a net amount to pay the member when payout is higher than customer due', () => {
    const result = calculateLastMonthSettlement({
      lastMonthBalance: 20000,
      sheetCount: 1,
      perSheetPayout: 27200,
      monthlyContributionPerSheet: 500,
      interestRate: 2,
      mode: 'sheetReduce',
    });
    expect(result.monthly).toBe(500);
    expect(result.interest).toBe(400);
    expect(result.total).toBe(900);
    expect(result.customerAmountDue).toBe(20900);
    expect(result.payout).toBe(27200);
    expect(result.netDifference).toBe(-6300);
    expect(result.amountToPayMember).toBe(6300);
    expect(result.direction).toBe('payMember');
  });

  it('keeps Total Amount Paid as two separate gross transactions', () => {
    const result = calculateLastMonthSettlement({ ...base, mode: 'totalAmountPaid' });
    expect(result.customerAmountDue).toBe(127480);
    expect(result.amountToCollect).toBe(127480);
    expect(result.amountToPayMember).toBe(54400);
    expect(result.direction).toBe('both');
  });


  it('calculates the opening pool from balances, stayed cash, all member contributions and interest', () => {
    const result = calculateOpeningSettlementPool({
      totalLastMonthBalance: 1_600_000,
      stayedBalance: 150_000,
      monthlyContributionPerMember: 500,
      totalMembers: 61,
      interestRate: 2,
    });
    expect(result.monthlyContributionTotal).toBe(30_500);
    expect(result.interestTotal).toBe(32_000);
    expect(result.openingPool).toBe(1_812_500);
  });

  it('calculates change returned for an overpayment', () => {
    expect(calculateSettlementChange(6320, 6400)).toBe(80);
  });

  it('provides the rounded quick cash amounts', () => {
    expect(getSettlementQuickAmounts(6320)).toEqual([
      { label: 'Exact Amount', value: 6320 },
      { label: '₹6,400', value: 6400 },
      { label: '₹6,500', value: 6500 },
      { label: '₹7,000', value: 7000 },
    ]);
  });
});
