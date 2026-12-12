import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Item } from './db';
import { chartMode, fmtNum, unitLabel, type Bucket } from './stats';

const H = 150;
const PAD = { l: 30, r: 8, t: 10, b: 22 };

function nice(v: number): number {
  if (v <= 0) return 1;
  const exp = Math.pow(10, Math.floor(Math.log10(v)));
  const f = v / exp;
  const n = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return n * exp;
}

/** Round axis bounds to a step so ticks land on readable numbers. */
function niceScale(mn: number, mx: number, zero: boolean): { lo: number; hi: number; ticks: number[] } {
  if (zero) mn = Math.min(0, mn);
  const step = nice(Math.max(mx - mn, 1) / 2);
  const lo = Math.floor(mn / step) * step;
  let hi = Math.ceil(mx / step) * step;
  if (hi <= lo) hi = lo + step;
  const ticks: number[] = [];
  for (let t = lo; t <= hi + step / 2; t += step) ticks.push(+t.toFixed(6));
  return { lo, hi, ticks };
}

function fmtDate(ts: number, withYear = false): string {
  return new Date(ts).toLocaleDateString(undefined, withYear ? { month: 'short', year: 'numeric' } : { month: 'short', day: 'numeric' });
}

function bucketLabel(b: Bucket, weekly: boolean): string {
  if (!weekly) return new Date(b.start).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  return `Week of ${fmtDate(b.start)}`;
}

export function Chart({ item, data }: { item: Item; data: Bucket[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(320);
  const [hover, setHover] = useState<number | null>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const [tipW, setTipW] = useState(120);
  useLayoutEffect(() => {
    if (tipRef.current) setTipW(tipRef.current.offsetWidth);
  }, [hover]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth || 320));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const mode = chartMode(item);
  const n0 = data.length;
  const long = data.length > 1 && data[n0 - 1].start - data[0].start > 200 * 86_400_000;
  const weekly = data.length > 1 && data[1].start - data[0].start > 2 * 86_400_000;
  const vals = data.map((b) => b.value).filter((v): v is number => v !== null);
  const mn = Math.min(...vals);
  const mx = Math.max(...vals);
  const { lo, hi, ticks } =
    item.type === 'rating'
      ? { lo: 1, hi: 5, ticks: [1, 3, 5] }
      : niceScale(mn, mx, mode === 'bar' || item.type === 'boolean');

  const iw = Math.max(10, w - PAD.l - PAD.r);
  const ih = H - PAD.t - PAD.b;
  const n = data.length;
  const slot = iw / n;
  const cx = (i: number) => PAD.l + slot * (i + 0.5);
  const y = (v: number) => PAD.t + ih - ((v - lo) / (hi - lo)) * ih;

  // Line path broken across gaps.
  let path = '';
  let pen = false;
  data.forEach((b, i) => {
    if (b.value === null) {
      pen = false;
      return;
    }
    path += `${pen ? 'L' : 'M'}${cx(i).toFixed(1)},${y(b.value).toFixed(1)}`;
    pen = true;
  });

  const barW = Math.max(1, Math.min(28, slot - 2));
  const r = Math.min(4, barW / 2);
  const bar = (i: number, v: number) => {
    const x = cx(i) - barW / 2;
    const top = y(v);
    const base = y(lo);
    const h = Math.max(0, base - top);
    if (h < r) return `M${x},${base}h${barW}v${-h}h${-barW}Z`;
    return `M${x},${base}V${top + r}q0,${-r} ${r},${-r}h${barW - 2 * r}q${r},0 ${r},${r}V${base}Z`;
  };

  const onMove = (e: PointerEvent) => {
    const rect = (e.currentTarget as SVGElement).getBoundingClientRect();
    const i = Math.floor((e.clientX - rect.left - PAD.l) / slot);
    setHover(i >= 0 && i < n ? i : null);
  };

  const hb = hover !== null ? data[hover] : null;
  const showDots = n <= 35;
  const unit = unitLabel(item);

  return (
    <div class="chart" ref={ref}>
      <svg
        width={w}
        height={H}
        role="img"
        aria-label={`${item.name} chart`}
        onPointerMove={onMove}
        onPointerDown={onMove}
        onPointerLeave={() => setHover(null)}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line class="grid" x1={PAD.l} x2={w - PAD.r} y1={y(t)} y2={y(t)} />
            <text class="tick" x={PAD.l - 6} y={y(t)} text-anchor="end" dominant-baseline="middle">
              {fmtNum(t)}
            </text>
          </g>
        ))}
        <text class="tick" x={PAD.l} y={H - 4} text-anchor="start">
          {fmtDate(data[0].start, long)}
        </text>
        <text class="tick" x={w - PAD.r} y={H - 4} text-anchor="end">
          {weekly ? 'This week' : 'Today'}
        </text>

        {hover !== null && <line class="crosshair" x1={cx(hover)} x2={cx(hover)} y1={PAD.t} y2={PAD.t + ih} />}

        {mode === 'bar' &&
          data.map((b, i) =>
            b.value !== null && b.value > 0 ? (
              <path key={i} class={`bar${hover === i ? ' on' : ''}`} d={bar(i, b.value)} />
            ) : null,
          )}

        {mode === 'line' && (
          <>
            <path class="line" d={path} />
            {data.map((b, i) =>
              b.value !== null && (showDots || hover === i || vals.length === 1) ? (
                <circle key={i} class="dot" cx={cx(i)} cy={y(b.value)} r={hover === i ? 5 : 4} />
              ) : null,
            )}
          </>
        )}
      </svg>
      {hb && (
        <div
          class="tooltip"
          ref={tipRef}
          style={{ left: `${Math.min(Math.max(cx(hover!) - tipW / 2, 0), w - tipW)}px` }}
          role="status"
        >
          <strong>{hb.value === null ? '–' : `${fmtNum(hb.value)}${unit ? ' ' + unit : ''}`}</strong>
          <span>
            {bucketLabel(hb, weekly)}
            {mode === 'line' && hb.n > 1 ? ` · avg of ${hb.n}` : ''}
          </span>
        </div>
      )}
    </div>
  );
}
