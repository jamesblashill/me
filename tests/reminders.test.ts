import { describe, expect, it } from 'vitest';
import { nextFire, zonedTime, type Reminder } from '../shared/reminders';

const TZ = 'America/Los_Angeles';
const at = (y: number, m: number, d: number, h: number, min = 0) => zonedTime(y, m, d, h, min, TZ);
const ALL = [0, 1, 2, 3, 4, 5, 6];

describe('zonedTime', () => {
  it('converts wall clock to UTC across DST', () => {
    expect(new Date(at(2026, 1, 15, 9)).toISOString()).toBe('2026-01-15T17:00:00.000Z'); // PST
    expect(new Date(at(2026, 7, 15, 9)).toISOString()).toBe('2026-07-15T16:00:00.000Z'); // PDT
  });
});

describe('time reminders', () => {
  const r: Reminder = { id: 'a', kind: 'time', enabled: true, time: '21:00', days: ALL };
  it('fires later today', () => {
    expect(nextFire(r, {}, at(2026, 12, 12, 10), TZ)).toBe(at(2026, 12, 12, 21));
  });
  it('rolls to tomorrow once passed', () => {
    expect(nextFire(r, {}, at(2026, 12, 12, 21, 1), TZ)).toBe(at(2026, 12, 13, 21));
  });
  it('respects weekdays (2026-12-12 is a Saturday)', () => {
    const wk = { ...r, days: [1, 2, 3, 4, 5] };
    expect(nextFire(wk, {}, at(2026, 12, 12, 10), TZ)).toBe(at(2026, 12, 14, 21));
  });
  it('returns null when disabled', () => {
    expect(nextFire({ ...r, enabled: false }, {}, at(2026, 12, 12, 10), TZ)).toBeNull();
  });
});

describe('interval reminders', () => {
  const r: Reminder = { id: 'b', kind: 'interval', enabled: true, hours: 3, dayStart: '08:00', dayEnd: '22:00', days: ALL };
  it('counts from start of day when no check-in today', () => {
    expect(nextFire(r, { lastCheckin: at(2026, 12, 11, 20) }, at(2026, 12, 12, 7), TZ)).toBe(at(2026, 12, 12, 11));
  });
  it('counts from the last check-in', () => {
    expect(nextFire(r, { lastCheckin: at(2026, 12, 12, 12, 30) }, at(2026, 12, 12, 13), TZ)).toBe(at(2026, 12, 12, 15, 30));
  });
  it('repeats after firing if ignored', () => {
    expect(nextFire(r, { lastCheckin: at(2026, 12, 12, 9), lastFired: at(2026, 12, 12, 12) }, at(2026, 12, 12, 12, 1), TZ)).toBe(
      at(2026, 12, 12, 15),
    );
  });
  it('does not fire after the day ends; moves to tomorrow', () => {
    expect(nextFire(r, { lastCheckin: at(2026, 12, 12, 20) }, at(2026, 12, 12, 20, 30), TZ)).toBe(at(2026, 12, 13, 11));
  });
  it('waits for the next step instead of firing at once when overdue', () => {
    expect(nextFire(r, {}, at(2026, 12, 12, 12), TZ)).toBe(at(2026, 12, 12, 14));
  });
});
