import type { CheckIn, Item } from './db';

export type Range = '1w' | '1m' | '3m' | '6m' | '1y';

export const RANGES: { id: Range; label: string; days: number; bucket: 'day' | 'week' }[] = [
  { id: '1w', label: '1W', days: 7, bucket: 'day' },
  { id: '1m', label: '1M', days: 30, bucket: 'day' },
  { id: '3m', label: '3M', days: 91, bucket: 'week' },
  { id: '6m', label: '6M', days: 182, bucket: 'week' },
  { id: '1y', label: '1Y', days: 365, bucket: 'week' },
];

export interface Bucket {
  start: number; // epoch ms, local midnight
  end: number;
  value: number | null;
  n: number;
}

export type ChartMode = 'line' | 'bar';

export function chartMode(item: Item): ChartMode {
  if (item.type === 'rating') return 'line';
  if (item.type === 'number') return item.agg === 'avg' ? 'line' : 'bar';
  return 'bar';
}

export function startOfDay(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function addDays(ts: number, n: number): number {
  const d = new Date(ts);
  d.setDate(d.getDate() + n);
  return d.getTime();
}

function startOfWeek(ts: number): number {
  const d = new Date(startOfDay(ts));
  const offset = (d.getDay() + 6) % 7; // Monday start
  d.setDate(d.getDate() - offset);
  return d.getTime();
}

export function buckets(item: Item, checkins: CheckIn[], range: Range, now = Date.now()): Bucket[] {
  const cfg = RANGES.find((r) => r.id === range)!;
  const end = addDays(startOfDay(now), 1);
  const from = addDays(end, -cfg.days);
  const out: Bucket[] = [];
  let s = cfg.bucket === 'day' ? from : startOfWeek(from);
  while (s < end) {
    const e = addDays(s, cfg.bucket === 'day' ? 1 : 7);
    out.push({ start: s, end: e, value: null, n: 0 });
    s = e;
  }

  const sums = new Array(out.length).fill(0);
  for (const c of checkins) {
    if (c.at < out[0].start || c.at >= end) continue;
    const v = c.values[item.id];
    if (v === undefined || v === '' || v === null) continue;
    // Binary search would be faster; bucket counts are small enough not to matter.
    const i = out.findIndex((b) => c.at >= b.start && c.at < b.end);
    if (i < 0) continue;
    let num: number;
    if (item.type === 'boolean') num = v === true ? 1 : 0;
    else if (item.type === 'text') num = 1;
    else num = Number(v);
    if (!Number.isFinite(num)) continue;
    sums[i] += num;
    out[i].n++;
  }

  const mode = chartMode(item);
  for (let i = 0; i < out.length; i++) {
    if (!out[i].n) continue;
    out[i].value = mode === 'line' ? sums[i] / out[i].n : sums[i];
  }
  return out;
}

export function summary(item: Item, bs: Bucket[]): { label: string; value: string } | null {
  const vals = bs.filter((b) => b.value !== null).map((b) => b.value!) as number[];
  if (!vals.length) return null;
  const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
  const mode = chartMode(item);
  if (mode === 'line') {
    return { label: 'avg', value: fmtNum(mean) };
  }
  const total = vals.reduce((a, b) => a + b, 0);
  return { label: 'total', value: fmtNum(total) };
}

export function fmtNum(n: number): string {
  if (Number.isInteger(n)) return String(n);
  return n.toFixed(Math.abs(n) >= 100 ? 0 : 1);
}

export function unitLabel(item: Item): string {
  if (item.type === 'boolean') return 'yes';
  if (item.type === 'text') return 'entries';
  return item.unit ?? '';
}
