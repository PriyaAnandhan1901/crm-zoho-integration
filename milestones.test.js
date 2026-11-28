import { describe, it, expect } from 'vitest';
const { splitMilestones } = require('./milestones');

describe('splitMilestones', () => {
  it('splits AED 120,000 + 5% VAT into 63,000 / 37,800 / 25,200', () => {
    const r = splitMilestones(12000000);
    expect(r.milestones.map(m => m.gross)).toEqual([6300000, 3780000, 2520000]);
    expect(r.total.gross).toBe(12600000);
  });

  it('invoice amounts add up exactly to the total, even with odd amounts', () => {
    [12000001, 9999999, 100001, 7].forEach(net => {
      const r = splitMilestones(net);
      const netSum = r.milestones.reduce((s, m) => s + m.net, 0);
      const vatSum = r.milestones.reduce((s, m) => s + m.vat, 0);
      const grossSum = r.milestones.reduce((s, m) => s + m.gross, 0);
      expect(netSum).toBe(r.total.net);
      expect(vatSum).toBe(r.total.vat);
      expect(grossSum).toBe(r.total.gross);
    });
  });

  it('returns three milestones', () => {
    expect(splitMilestones(12000000).milestones).toHaveLength(3);
  });
});