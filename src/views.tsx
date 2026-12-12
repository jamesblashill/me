import { useState } from 'preact/hooks';
import type { CheckIn, Item } from './db';
import { useStore } from './store';
import { buckets, RANGES, summary, type Range } from './stats';
import { Chart } from './Chart';

function dayKey(ts: number) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function dayLabel(ts: number) {
  const d = new Date(ts);
  const today = new Date();
  const yest = new Date();
  yest.setDate(today.getDate() - 1);
  if (dayKey(ts) === dayKey(today.getTime())) return 'Today';
  if (dayKey(ts) === dayKey(yest.getTime())) return 'Yesterday';
  return d.toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
    year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric',
  });
}

function fmtValue(item: Item, v: unknown): string {
  if (item.type === 'boolean') return v ? 'Yes' : 'No';
  if (item.type === 'rating') return `${v}/5`;
  if (item.type === 'number')
    return item.unit && item.unit.toLowerCase() !== item.name.toLowerCase() ? `${v} ${item.unit}` : String(v);
  return String(v);
}

function Entry({ c, items }: { c: CheckIn; items: Map<string, Item> }) {
  const time = new Date(c.at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const entries = Object.entries(c.values).filter(([id]) => items.has(id));
  const notes = entries.filter(([id]) => items.get(id)!.type === 'text');
  const metrics = entries.filter(([id]) => items.get(id)!.type !== 'text');
  return (
    <a class="entry" href={`#/edit/${c.id}`}>
      <time>{time}</time>
      <div class="entry-body">
        {metrics.length > 0 && (
          <ul class="chips">
            {metrics.map(([id, v]) => (
              <li key={id}>
                <span class="k">{items.get(id)!.name}</span> <span class="v">{fmtValue(items.get(id)!, v)}</span>
              </li>
            ))}
          </ul>
        )}
        {notes.map(([id, v]) => (
          <p class="note" key={id}>
            {notes.length > 1 || metrics.length > 0 ? <span class="k">{items.get(id)!.name}: </span> : null}
            {String(v)}
          </p>
        ))}
        {entries.length === 0 && <p class="muted">Only deleted items</p>}
      </div>
    </a>
  );
}

const PAGE = 50;

export function History() {
  const { items, checkins } = useStore();
  const [limit, setLimit] = useState(PAGE);
  const map = new Map(items.map((i) => [i.id, i]));

  if (!checkins.length) {
    return (
      <section class="empty">
        <h2>No check-ins yet</h2>
        <p>Your check-ins will show up here.</p>
        <a class="btn primary" href="#/">
          Check in
        </a>
      </section>
    );
  }

  const groups: { key: string; label: string; list: CheckIn[] }[] = [];
  for (const c of checkins.slice(0, limit)) {
    const k = dayKey(c.at);
    let g = groups[groups.length - 1];
    if (!g || g.key !== k) groups.push((g = { key: k, label: dayLabel(c.at), list: [] }));
    g.list.push(c);
  }

  return (
    <section class="history">
      {groups.map((g) => (
        <div class="day" key={g.key}>
          <h3>{g.label}</h3>
          {g.list.map((c) => (
            <Entry key={c.id} c={c} items={map} />
          ))}
        </div>
      ))}
      {checkins.length > limit && (
        <button class="btn" onClick={() => setLimit(limit + PAGE)}>
          Show more
        </button>
      )}
    </section>
  );
}

export function Trends() {
  const { items, checkins } = useStore();
  const [range, setRange] = useState<Range>(() => (sessionStorage.getItem('range') as Range) || '1m');
  const chartable = items.filter((i) => !i.archived && i.type !== 'text');

  const pick = (r: Range) => {
    setRange(r);
    sessionStorage.setItem('range', r);
  };

  if (!chartable.length) {
    return (
      <section class="empty">
        <h2>Nothing to graph yet</h2>
        <p>Ratings, numbers and yes/no items are graphed here.</p>
        <a class="btn primary" href="#/settings/items">
          Add items
        </a>
      </section>
    );
  }

  return (
    <section class="trends">
      <div class="seg range" role="tablist" aria-label="Time range">
        {RANGES.map((r) => (
          <button role="tab" aria-selected={range === r.id} class={range === r.id ? 'on' : ''} onClick={() => pick(r.id)}>
            {r.label}
          </button>
        ))}
      </div>
      {chartable.map((item) => {
        const data = buckets(item, checkins, range);
        const s = summary(item, data);
        return (
          <article class="card" key={item.id}>
            <header>
              <h3>{item.name}</h3>
              {s && (
                <span class="muted">
                  <strong>{s.value}</strong> {s.label === 'avg' ? 'avg' : item.type === 'boolean' ? 'times yes' : [item.unit, 'total'].filter(Boolean).join(' ')}
                </span>
              )}
            </header>
            {s ? <Chart item={item} data={data} /> : <p class="muted nodata">No data in this range</p>}
          </article>
        );
      })}
    </section>
  );
}
