import {
  buildDebtSchedule,
  dueDateFor,
  splitInstallments,
} from './debt-schedule';

// Datos reales de la tarjeta Mercado Pago al 4 dic 2026 (corte 27, paga el 7).
const noon = (day: string) => new Date(`${day}T12:00:00Z`);
const entry = (
  id: string,
  amount: number,
  installments: number,
  day: string,
  type = 'INCREASE',
) => ({
  id,
  type,
  amount,
  installments,
  purchaseDate: noon(day),
  note: id,
});
const mercadoPago = [
  entry('prestamo', 5664.72, 3, '2026-11-15'),
  entry('msi289', 216.75, 3, '2026-11-15'),
  entry('ml799', 799, 4, '2026-11-16'),
  entry('telcelNov', 100, 1, '2026-11-06'),
  entry('redondeo', 0.02, 1, '2026-11-20'),
  entry('pedalera', 2314.04, 4, '2026-11-30'),
  entry('juguete', 93.89, 4, '2026-11-30'),
  entry('telcelDic', 50, 1, '2026-12-04'),
];
const base = {
  statementDay: 27,
  dueDate: new Date('2026-12-07T00:00:00Z'),
  currentAmount: 9238.42,
  entries: mercadoPago,
  now: new Date('2026-12-04T19:00:00Z'),
};

describe('splitInstallments', () => {
  it('lets the last installment absorb the rounding, like the bank', () => {
    expect(splitInstallments(2407.93, 4)).toEqual([
      601.98, 601.98, 601.98, 601.99,
    ]);
    expect(splitInstallments(799, 4)).toEqual([199.75, 199.75, 199.75, 199.75]);
    expect(splitInstallments(50, 1)).toEqual([50]);
  });
});

describe('dueDateFor', () => {
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  it('is the next due day after the cut', () => {
    expect(iso(dueDateFor(new Date('2026-11-27T00:00:00Z'), 7))).toBe(
      '2026-12-07',
    );
    expect(iso(dueDateFor(new Date('2026-11-05T00:00:00Z'), 25))).toBe(
      '2026-11-25',
    );
    expect(iso(dueDateFor(new Date('2027-01-20T00:00:00Z'), 31))).toBe(
      '2027-01-31',
    );
    expect(iso(dueDateFor(new Date('2027-02-01T00:00:00Z'), 31))).toBe(
      '2027-02-28',
    );
  });
});

describe('buildDebtSchedule', () => {
  it('matches the Mercado Pago statements to the cent', () => {
    const s = buildDebtSchedule(base);
    expect(s.payableCut).toBe('2026-11-27');
    expect(s.payableDue).toBe('2026-12-07');
    expect(s.cycles.map((c) => [c.due, c.total])).toEqual([
      ['2026-12-07', 2260.26],
      ['2027-01-07', 2812.22],
      ['2027-02-07', 2762.22],
      ['2027-03-07', 801.73],
      ['2027-04-07', 601.99],
    ]);
    expect(s.scheduledTotal).toBe(9238.42);
    expect(s.unitemized).toBe(0);
  });

  it('lists installment plans with paid count and remaining', () => {
    const plan = buildDebtSchedule(base).plans.find(
      (p) => p.entryId === 'ml799',
    );
    expect(plan).toEqual(
      expect.objectContaining({
        installments: 4,
        monthly: 199.75,
        paid: 0,
        remaining: 799,
        lastCut: '2027-02-27',
      }),
    );
  });

  it('moves to the next statement once the due date passes', () => {
    const s = buildDebtSchedule({
      ...base,
      now: new Date('2026-12-09T19:00:00Z'),
    });
    expect(s.payableCut).toBe('2026-12-27');
    expect(s.plans.find((p) => p.entryId === 'ml799')?.paid).toBe(1);
  });

  it('moves to the next statement once it is paid in full', () => {
    const s = buildDebtSchedule({
      ...base,
      currentAmount: 9238.42 - 2260.26,
      entries: [
        ...mercadoPago,
        entry('pago', 2260.26, 1, '2026-12-05', 'PAYMENT'),
      ],
      now: new Date('2026-12-05T19:00:00Z'),
    });
    expect(s.payableCut).toBe('2026-12-27');
    expect(s.unitemized).toBe(0);
  });

  it('reports balance not backed by entries as unitemized', () => {
    const s = buildDebtSchedule({ ...base, currentAmount: 10000 });
    expect(s.unitemized).toBe(761.58);
  });

  it('starts at the current cycle when no due date is known', () => {
    expect(buildDebtSchedule({ ...base, dueDate: null }).payableCut).toBe(
      '2026-12-27',
    );
  });
});
