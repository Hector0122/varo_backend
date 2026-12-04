import {
  addCycles,
  getBillingCycleCut,
  toLocalDay,
} from './billing-cycle.util';

const round2 = (n: number) => Math.round(n * 100) / 100;
const isoDay = (d: Date) => d.toISOString().slice(0, 10);

/** Mensualidades de una compra: iguales a centavos y la última absorbe el redondeo (como el banco). */
export function splitInstallments(amount: number, installments: number) {
  const n = Math.max(1, installments);
  const base = round2(amount / n);
  return Array.from({ length: n }, (_, m) =>
    m === n - 1 ? round2(amount - base * (n - 1)) : base,
  );
}

/** Fecha límite del corte `cut`: el siguiente día `dueDay` después del corte (p. ej. corte 27, paga el 7). */
export function dueDateFor(cut: Date, dueDay: number) {
  const at = (monthOffset: number) => {
    const y = cut.getUTCFullYear();
    const m = cut.getUTCMonth() + monthOffset;
    const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    return new Date(Date.UTC(y, m, Math.min(dueDay, last)));
  };
  const sameMonth = at(0);
  return sameMonth.getTime() > cut.getTime() ? sameMonth : at(1);
}

export interface ScheduleEntryInput {
  id: string;
  type: string;
  amount: number;
  installments: number;
  purchaseDate: Date;
  note: string | null;
}

export interface DebtScheduleInput {
  statementDay: number;
  dueDate: Date | null;
  currentAmount: number;
  entries: ScheduleEntryInput[];
  now: Date;
}

export function buildDebtSchedule(input: DebtScheduleInput) {
  const sd = input.statementDay;
  // dueDate se guarda como medianoche UTC del día elegido: su día UTC es el real.
  const dueDay = input.dueDate ? input.dueDate.getUTCDate() : null;
  const dueOf = (cut: Date) =>
    dueDay === null ? null : dueDateFor(cut, dueDay);
  const today = toLocalDay(input.now);
  const currentCut = getBillingCycleCut(input.now, sd);
  const prevCut = addCycles(currentCut, -1, sd);
  const increases = input.entries.filter((e) => e.type === 'INCREASE');

  // Lo que le toca a un corte, sin importar si ya pasó.
  const cycleTotal = (cut: Date) =>
    increases.reduce((sum, e) => {
      const first = getBillingCycleCut(e.purchaseDate, sd);
      const parts = splitInstallments(Number(e.amount), e.installments);
      const m = parts.findIndex(
        (_, i) => addCycles(first, i, sd).getTime() === cut.getTime(),
      );
      return m >= 0 ? sum + parts[m] : sum;
    }, 0);

  // El estado de cuenta por pagar: el último corte mientras no pase su fecha límite ni esté pagado.
  let payableCut = currentCut;
  const prevDue = dueOf(prevCut);
  if (prevDue && today.getTime() <= prevDue.getTime()) {
    const paidSinceCut = input.entries
      .filter(
        (e) => e.type === 'PAYMENT' && toLocalDay(e.purchaseDate) > prevCut,
      )
      .reduce((s, e) => s + Number(e.amount), 0);
    const due = round2(cycleTotal(prevCut));
    if (due === 0 || paidSinceCut < due - 0.005) payableCut = prevCut;
  }

  const cycles = new Map<
    number,
    {
      cut: Date;
      items: {
        entryId: string;
        note: string | null;
        number: number;
        of: number;
        amount: number;
      }[];
    }
  >();
  const plans: {
    entryId: string;
    note: string | null;
    total: number;
    installments: number;
    monthly: number;
    paid: number;
    remaining: number;
    lastCut: string;
  }[] = [];

  for (const e of increases) {
    const first = getBillingCycleCut(e.purchaseDate, sd);
    const parts = splitInstallments(Number(e.amount), e.installments);
    let paid = 0;
    let remaining = 0;
    parts.forEach((amount, m) => {
      const cut = addCycles(first, m, sd);
      if (cut < payableCut) {
        paid++;
        return;
      }
      remaining += amount;
      const cycle = cycles.get(cut.getTime()) ?? { cut, items: [] };
      cycle.items.push({
        entryId: e.id,
        note: e.note,
        number: m + 1,
        of: parts.length,
        amount,
      });
      cycles.set(cut.getTime(), cycle);
    });
    if (parts.length > 1 && paid < parts.length) {
      plans.push({
        entryId: e.id,
        note: e.note,
        total: Number(e.amount),
        installments: parts.length,
        monthly: parts[0],
        paid,
        remaining: round2(remaining),
        lastCut: isoDay(addCycles(first, parts.length - 1, sd)),
      });
    }
  }

  const sorted = [...cycles.values()]
    .sort((a, b) => a.cut.getTime() - b.cut.getTime())
    .map((c) => ({
      cut: isoDay(c.cut),
      due: dueOf(c.cut) && isoDay(dueOf(c.cut)!),
      total: round2(c.items.reduce((s, i) => s + i.amount, 0)),
      items: c.items,
    }));
  const scheduledTotal = round2(sorted.reduce((s, c) => s + c.total, 0));

  return {
    payableCut: isoDay(payableCut),
    payableDue: dueOf(payableCut) && isoDay(dueOf(payableCut)!),
    cycles: sorted,
    plans: plans.sort((a, b) => a.lastCut.localeCompare(b.lastCut)),
    scheduledTotal,
    // Saldo que no viene de compras registradas (p. ej. un saldo inicial capturado de golpe).
    unitemized: round2(Number(input.currentAmount) - scheduledTotal),
  };
}
