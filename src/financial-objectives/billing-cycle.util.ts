// A billing cycle is identified by its cut date (día de corte): it runs from the
// day after the previous cut through the cut day itself, inclusive. With
// statementDay=20 the cycle that cuts on Dec 20 covers Nov 21 – Dec 20, and a
// purchase made on the 20th still belongs to the cycle that closes that day.
//
// All calendar math happens in the user's time zone (not the server's, which is
// UTC in production), and days are represented as UTC-midnight Dates so they
// never shift when serialized. Months shorter than statementDay clamp to their
// last day (statementDay=31 cuts on Feb 28/29).
export const APP_TIME_ZONE = process.env.APP_TIME_ZONE ?? 'America/Tijuana';

const DAY_MS = 24 * 60 * 60 * 1000;

const dayFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: APP_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Calendar day of `date` in the app time zone, as a UTC-midnight Date. */
export function toLocalDay(date: Date): Date {
  const parts = dayFormatter.formatToParts(date);
  const get = (type: string) =>
    Number(parts.find((p) => p.type === type)?.value);
  return new Date(Date.UTC(get('year'), get('month') - 1, get('day')));
}

function cutDateFor(year: number, month: number, statementDay: number): Date {
  const lastDayOfMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(
    Date.UTC(year, month, Math.min(statementDay, lastDayOfMonth)),
  );
}

/** Cut date of the billing cycle that contains `date`. */
export function getBillingCycleCut(date: Date, statementDay: number): Date {
  const day = toLocalDay(date);
  const thisMonthCut = cutDateFor(
    day.getUTCFullYear(),
    day.getUTCMonth(),
    statementDay,
  );
  return day.getTime() <= thisMonthCut.getTime()
    ? thisMonthCut
    : cutDateFor(day.getUTCFullYear(), day.getUTCMonth() + 1, statementDay);
}

/** Cut date `cycles` cycles after (or before, if negative) `cycleCut`. */
export function addCycles(
  cycleCut: Date,
  cycles: number,
  statementDay: number,
): Date {
  return cutDateFor(
    cycleCut.getUTCFullYear(),
    cycleCut.getUTCMonth() + cycles,
    statementDay,
  );
}

const toIsoDay = (day: Date) => day.toISOString().slice(0, 10);

/**
 * Current cycle. `periodStart` / `periodEnd` are inclusive calendar days
 * formatted as YYYY-MM-DD so clients can display them without time-zone shifts.
 */
export function getCurrentBillingPeriod(
  statementDay: number,
  now: Date = new Date(),
) {
  const cycleCut = getBillingCycleCut(now, statementDay);
  const previousCut = addCycles(cycleCut, -1, statementDay);
  return {
    cycleCut,
    periodStart: toIsoDay(new Date(previousCut.getTime() + DAY_MS)),
    periodEnd: toIsoDay(cycleCut),
  };
}
