// ─────────────────────────────────────────────────────────────────────────────
// OAC WEEK CALENDAR (church week numbering) — ported from f6145ff1 capture page.
// Week 1 = the 2nd Sunday of the month. The final week = the 1st Sunday of the
// NEXT month. weekKey format: YYYY-MM-Wn. Pure functions (property-tested).
// ─────────────────────────────────────────────────────────────────────────────

export interface OacWeek {
  weekKey: string; // e.g. "2024-03-W1"
  weekNum: number;
  date: Date; // the Sunday that opens this OAC week
  label: string; // e.g. "Mar 2024 - Week 1 [09 Mar]"
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * Compute the OAC weeks for a given year/month.
 * Internally: collect every Sunday in the month, then append the 1st Sunday of the
 * next month. Week n opens on the (n+1)-th collected Sunday, so Week 1 opens on the
 * 2nd Sunday of the month and the final week opens on the 1st Sunday of next month.
 */
export function getOacWeeks(year: number, month: number): OacWeek[] {
  const sundays: Date[] = [];
  const daysInMonth = new Date(year, month, 0).getDate();
  for (let d = 1; d <= daysInMonth; d++) {
    if (new Date(year, month - 1, d).getDay() === 0) sundays.push(new Date(year, month - 1, d));
  }
  // Append the 1st Sunday of the next month.
  const nm = month === 12 ? 1 : month + 1;
  const ny = month === 12 ? year + 1 : year;
  for (let d = 1; d <= 7; d++) {
    if (new Date(ny, nm - 1, d).getDay() === 0) {
      sundays.push(new Date(ny, nm - 1, d));
      break;
    }
  }

  const weeks: OacWeek[] = [];
  for (let i = 1; i < sundays.length; i++) {
    const dt = sundays[i];
    weeks.push({
      weekKey: `${year}-${String(month).padStart(2, "0")}-W${i}`,
      weekNum: i,
      date: dt,
      label: `${MONTHS[month - 1]} ${year} - Week ${i} [${String(dt.getDate()).padStart(2, "0")} ${MONTHS[dt.getMonth()]}]`,
    });
  }
  return weeks;
}

// Africa/Johannesburg is a fixed UTC+2 offset year-round (no DST). Deriving the local
// calendar date this way keeps the OAC-week default independent of the device/runner
// timezone: we shift the UTC instant by +2h and read its UTC calendar fields.
const SAST_OFFSET_MS = 2 * 60 * 60 * 1000;

/** Today's calendar year/month/day in Africa/Johannesburg (fixed UTC+2) for a given `now`. */
export function sastToday(now: Date = new Date()): { year: number; month: number; day: number } {
  const shifted = new Date(now.getTime() + SAST_OFFSET_MS);
  return { year: shifted.getUTCFullYear(), month: shifted.getUTCMonth() + 1, day: shifted.getUTCDate() };
}

// Compare calendar dates as a single ordinal (YYYYMMDD) so time-of-day never matters.
const ymdOrdinal = (y: number, m: number, d: number): number => y * 10000 + m * 100 + d;
const weekOrdinal = (w: OacWeek): number =>
  ymdOrdinal(w.date.getFullYear(), w.date.getMonth() + 1, w.date.getDate());

/**
 * The current OAC week: the latest week whose opening Sunday is on/before TODAY in
 * Africa/Johannesburg. Candidates are drawn from BOTH the previous calendar month and
 * the current calendar month, so an OAC week that belongs to the previous month (e.g.
 * its W5 opening on the 1st Sunday of this month) is still selectable. The returned
 * year/month/weekKey are the selected week's OWN calendar month — not necessarily the
 * month that contains today.
 */
export function getCurrentOacWeek(now: Date = new Date()): { year: number; month: number; weekKey: string } {
  const today = sastToday(now);
  const todayOrd = ymdOrdinal(today.year, today.month, today.day);

  const prevYear = today.month === 1 ? today.year - 1 : today.year;
  const prevMonth = today.month === 1 ? 12 : today.month - 1;

  const build = (y: number, m: number) => getOacWeeks(y, m).map((w) => ({ w, year: y, month: m }));
  const candidates = [...build(prevYear, prevMonth), ...build(today.year, today.month)];

  let current = candidates[0];
  for (const c of candidates) {
    if (weekOrdinal(c.w) <= todayOrd) current = c;
  }

  return {
    year: current.year,
    month: current.month,
    weekKey: current.w.weekKey,
  };
}

// ─── Task 2: future-service guard + compact label (pure) ─────────────────────
const _MONTHS2 = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/**
 * A service is "future" when its OAC week opens AFTER today in Africa/Johannesburg
 * (compared by calendar day; time ignored). Routing 'today' through the same SAST helper
 * as getCurrentOacWeek keeps the future-capture guard consistent with the week default.
 * An unknown week returns false (controlled; never blocks a valid week).
 * LIMITATION: this trusts the device clock. An authoritative check needs a server-side
 * constraint/trigger comparing year/month/week to server time (recorded as a backend dependency).
 */
export function isFutureOacService(year: number, month: number, week: number, now: Date = new Date()): boolean {
  const w = getOacWeeks(year, month).find((x) => x.weekNum === week);
  if (!w) return false;
  const today = sastToday(now);
  return weekOrdinal(w) > ymdOrdinal(today.year, today.month, today.day);
}

/** Compact service-date label for a period's OAC week, e.g. "08 Nov" ("" if unknown). */
export function oacServiceDateLabel(year: number, month: number, week: number): string {
  const w = getOacWeeks(year, month).find((x) => x.weekNum === week);
  if (!w) return "";
  return `${String(w.date.getDate()).padStart(2, "0")} ${_MONTHS2[w.date.getMonth()]}`;
}
