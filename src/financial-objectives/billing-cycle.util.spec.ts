import {
  addCycles,
  getBillingCycleCut,
  getCurrentBillingPeriod,
} from './billing-cycle.util';

// Times are given in UTC; the app time zone is America/Tijuana (UTC-8 in winter).
const iso = (d: Date) => d.toISOString().slice(0, 10);

describe('billing cycle (statementDay=20)', () => {
  it('reports Nov 21 – Dec 20 for a date in that cycle', () => {
    const period = getCurrentBillingPeriod(
      20,
      new Date('2026-11-30T20:00:00Z'),
    );
    expect(period.periodStart).toBe('2026-11-21');
    expect(period.periodEnd).toBe('2026-12-20');
  });

  it('keeps a purchase made on the cut day in the cycle that closes that day', () => {
    // Nov 20, 6pm Tijuana = Nov 21 02:00 UTC
    const cut = getBillingCycleCut(new Date('2026-11-21T02:00:00Z'), 20);
    expect(iso(cut)).toBe('2026-11-20');
  });

  it('moves a purchase made the day after the cut to the next cycle', () => {
    // Nov 21, 9am Tijuana
    const cut = getBillingCycleCut(new Date('2026-11-21T17:00:00Z'), 20);
    expect(iso(cut)).toBe('2026-12-20');
  });

  it('treats date-only inputs stored at server noon as that same day', () => {
    // parseDateInput("2026-11-20") on a UTC server → 2026-11-20T12:00Z
    const cut = getBillingCycleCut(new Date('2026-11-20T12:00:00Z'), 20);
    expect(iso(cut)).toBe('2026-11-20');
  });
});

describe('billing cycle edge cases', () => {
  it('clamps statementDay=31 to the end of short months', () => {
    const period = getCurrentBillingPeriod(
      31,
      new Date('2027-02-10T20:00:00Z'),
    );
    expect(period.periodStart).toBe('2027-02-01');
    expect(period.periodEnd).toBe('2027-02-28');
  });

  it('crosses the year boundary', () => {
    const period = getCurrentBillingPeriod(
      20,
      new Date('2026-12-25T20:00:00Z'),
    );
    expect(period.periodStart).toBe('2026-12-21');
    expect(period.periodEnd).toBe('2027-01-20');
    expect(iso(addCycles(new Date('2026-12-20T00:00:00Z'), 2, 20))).toBe(
      '2027-02-20',
    );
  });
});
