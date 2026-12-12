// Reminder rules and the scheduling math. Shared by the app (to preview the
// next reminder) and the Worker (which actually sends the push).

export type Reminder =
  | {
      id: string;
      kind: 'time';
      enabled: boolean;
      /** Local time of day, "HH:MM". */
      time: string;
      /** Active weekdays, 0 = Sunday. */
      days: number[];
    }
  | {
      id: string;
      kind: 'interval';
      enabled: boolean;
      /** Remind this many hours after the later of the last check-in or the start of the day. */
      hours: number;
      /** Local "HH:MM" when the day starts and ends. No reminders outside this window. */
      dayStart: string;
      dayEnd: string;
      days: number[];
    };

export interface ReminderState {
  /** Epoch ms of the most recent check-in. */
  lastCheckin?: number;
  /** Epoch ms this reminder last fired. */
  lastFired?: number;
}

export const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

interface LocalParts {
  y: number;
  m: number; // 1-12
  d: number;
  h: number;
  min: number;
  wd: number; // 0 = Sunday
}

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function fmt(tz: string): Intl.DateTimeFormat {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
      weekday: 'short',
    });
    fmtCache.set(tz, f);
  }
  return f;
}

const WD: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export function localParts(ts: number, tz: string): LocalParts & { s: number } {
  const out: Record<string, string> = {};
  for (const p of fmt(tz).formatToParts(new Date(ts))) out[p.type] = p.value;
  return {
    y: +out.year,
    m: +out.month,
    d: +out.day,
    h: +out.hour % 24,
    min: +out.minute,
    s: +out.second,
    wd: WD[out.weekday] ?? 0,
  };
}

/** Offset of tz from UTC at instant ts, in ms (local = utc + offset). */
function tzOffset(ts: number, tz: string): number {
  const p = localParts(ts, tz);
  const asUtc = Date.UTC(p.y, p.m - 1, p.d, p.h, p.min, p.s);
  return asUtc - Math.floor(ts / 1000) * 1000;
}

/** Epoch ms for a wall-clock time in tz. Day overflow (d = 32) is fine. */
export function zonedTime(y: number, m: number, d: number, h: number, min: number, tz: string): number {
  const guess = Date.UTC(y, m - 1, d, h, min);
  let ts = guess - tzOffset(guess, tz);
  // Second pass settles DST transitions.
  const off2 = tzOffset(ts, tz);
  ts = guess - off2;
  return ts;
}

export function parseHM(s: string): [number, number] {
  const [h, m] = s.split(':').map((x) => parseInt(x, 10));
  return [Number.isFinite(h) ? h : 0, Number.isFinite(m) ? m : 0];
}

/** The local calendar day `offset` days from the day containing `now`. */
function dayInfo(now: number, offset: number, tz: string) {
  const today = localParts(now, tz);
  // Noon avoids DST edge cases when stepping days.
  const noon = zonedTime(today.y, today.m, today.d + offset, 12, 0, tz);
  const p = localParts(noon, tz);
  return { y: p.y, m: p.m, d: p.d, wd: p.wd };
}

/** Next time (epoch ms, strictly after `now`) this reminder should fire, or null. */
export function nextFire(r: Reminder, state: ReminderState, now: number, tz: string): number | null {
  if (!r.enabled || r.days.length === 0) return null;

  for (let i = 0; i <= 8; i++) {
    const day = dayInfo(now, i, tz);
    if (!r.days.includes(day.wd)) continue;

    if (r.kind === 'time') {
      const [h, m] = parseHM(r.time);
      const t = zonedTime(day.y, day.m, day.d, h, m, tz);
      if (t > now) return t;
      continue;
    }

    if (!(r.hours > 0)) return null;
    const [sh, sm] = parseHM(r.dayStart);
    const [eh, em] = parseHM(r.dayEnd);
    const start = zonedTime(day.y, day.m, day.d, sh, sm, tz);
    let end = zonedTime(day.y, day.m, day.d, eh, em, tz);
    if (end <= start) end += DAY; // day ends after midnight

    const step = r.hours * HOUR;
    const anchor = Math.max(start, state.lastCheckin ?? 0, state.lastFired ?? 0);
    let t = anchor + step;
    // If we're already past due (e.g. settings changed mid-day), wait for the next step
    // instead of firing immediately.
    if (t <= now) t += Math.ceil((now - t + 1) / step) * step;
    if (t <= end) return t;
  }
  return null;
}

export function describeReminder(r: Reminder): string {
  const days =
    r.days.length === 7
      ? 'every day'
      : r.days.length === 5 && [1, 2, 3, 4, 5].every((d) => r.days.includes(d))
        ? 'weekdays'
        : r.days.length === 2 && r.days.includes(0) && r.days.includes(6)
          ? 'weekends'
          : r.days
              .slice()
              .sort()
              .map((d) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d])
              .join(', ');
  if (r.kind === 'time') return `At ${r.time}, ${days}`;
  const h = r.hours === 1 ? '1 hour' : `${r.hours} hours`;
  return `${h} after last check-in, ${r.dayStart}–${r.dayEnd}, ${days}`;
}
