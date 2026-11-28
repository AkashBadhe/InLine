/** Current calendar date (YYYY-MM-DD) in an IANA timezone. */
export function businessDate(now: Date, timezone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** Offset (ms) of `timezone` from UTC at instant `t`: wall-clock-in-tz minus UTC. */
function tzOffsetMs(t: number, timezone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(t));
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const wall = Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second'));
  return wall - Math.floor(t / 1000) * 1000;
}

/**
 * UTC instant of local midnight of `date` (YYYY-MM-DD) in `timezone`
 * (the equivalent of PostgreSQL `(date::date)::timestamp AT TIME ZONE tz`).
 */
export function zonedDayStart(date: string, timezone: string): Date {
  const [y, m, d] = date.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d);
  let start = guess - tzOffsetMs(guess, timezone);
  // a DST change between the guess and the real midnight shifts the offset: correct once
  const again = guess - tzOffsetMs(start, timezone);
  if (again !== start) start = again;
  return new Date(start);
}

/** Local midnight of the day after `date` in `timezone` (exclusive upper bound). */
export function zonedDayEnd(date: string, timezone: string): Date {
  const [y, m, d] = date.split('-').map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
  return zonedDayStart(next, timezone);
}
