import { useMemo, useState } from 'preact/hooks';
import type { CheckIn, Item, Value } from './db';
import { uid } from './db';
import { deleteCheckin, saveCheckin, useStore } from './store';
import { notifyCheckin } from './push';
import { navigate } from './router';

function toLocalInput(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function Field({ item, value, onChange }: { item: Item; value: Value | undefined; onChange: (v: Value | undefined) => void }) {
  const id = `f-${item.id}`;
  switch (item.type) {
    case 'text':
      return (
        <textarea
          id={id}
          rows={3}
          placeholder="Write anything…"
          value={(value as string) ?? ''}
          onInput={(e) => onChange((e.currentTarget as HTMLTextAreaElement).value || undefined)}
        />
      );
    case 'rating':
      return (
        <div class="rating" role="radiogroup" aria-labelledby={`${id}-l`}>
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              type="button"
              role="radio"
              aria-checked={value === n}
              class={value === n ? 'on' : ''}
              onClick={() => onChange(value === n ? undefined : n)}
            >
              {n}
            </button>
          ))}
        </div>
      );
    case 'number': {
      const num = typeof value === 'number' ? value : undefined;
      return (
        <div class="number">
          <button type="button" aria-label="Decrease" onClick={() => onChange(Math.max(0, (num ?? 0) - 1))}>
            −
          </button>
          <input
            id={id}
            type="number"
            inputMode="decimal"
            step="any"
            placeholder="–"
            value={num ?? ''}
            onInput={(e) => {
              const s = (e.currentTarget as HTMLInputElement).value;
              const n = parseFloat(s);
              onChange(s === '' || !Number.isFinite(n) ? undefined : n);
            }}
          />
          <button type="button" aria-label="Increase" onClick={() => onChange((num ?? 0) + 1)}>
            +
          </button>
          {item.unit && <span class="unit">{item.unit}</span>}
        </div>
      );
    }
    case 'boolean':
      return (
        <div class="seg" role="radiogroup" aria-labelledby={`${id}-l`}>
          {[
            [true, 'Yes'],
            [false, 'No'],
          ].map(([v, l]) => (
            <button
              type="button"
              role="radio"
              aria-checked={value === v}
              class={value === v ? 'on' : ''}
              onClick={() => onChange(value === v ? undefined : (v as boolean))}
            >
              {l as string}
            </button>
          ))}
        </div>
      );
  }
}

export function CheckInForm({ editId }: { editId?: string }) {
  const { items, checkins } = useStore();
  const existing = editId ? checkins.find((c) => c.id === editId) : undefined;
  const [values, setValues] = useState<Record<string, Value>>(existing?.values ?? {});
  const [at, setAt] = useState<number | null>(existing?.at ?? null);
  const [editTime, setEditTime] = useState(false);
  const [saved, setSaved] = useState(false);

  // Show active items, plus archived ones that already have a value in this check-in.
  const shown = useMemo(
    () => items.filter((i) => !i.archived || (existing && existing.values[i.id] !== undefined)),
    [items, existing],
  );

  if (editId && !existing) {
    return (
      <section class="empty">
        <p>That check-in no longer exists.</p>
        <a href="#/history">Back to history</a>
      </section>
    );
  }

  if (!shown.length) {
    return (
      <section class="empty">
        <h2>Nothing to check in yet</h2>
        <p>Add the things you want to track, like mood, sleep score or a journal note.</p>
        <a class="btn primary" href="#/settings/items">
          Add items
        </a>
      </section>
    );
  }

  const filled = Object.keys(values).length > 0;

  const set = (id: string, v: Value | undefined) => {
    setSaved(false);
    setValues((prev) => {
      const next = { ...prev };
      if (v === undefined) delete next[id];
      else next[id] = v;
      return next;
    });
  };

  const submit = async (e: Event) => {
    e.preventDefault();
    if (!filled) return;
    const c: CheckIn = { id: existing?.id ?? uid(), at: at ?? Date.now(), values };
    await saveCheckin(c);
    notifyCheckin(c.at);
    if (existing) {
      navigate('/history');
      return;
    }
    setValues({});
    setAt(null);
    setEditTime(false);
    setSaved(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const remove = async () => {
    if (!existing) return;
    if (!confirm('Delete this check-in?')) return;
    await deleteCheckin(existing.id);
    navigate('/history');
  };

  return (
    <form class="checkin" onSubmit={submit}>
      <header class="when">
        {editTime || existing ? (
          <input
            type="datetime-local"
            aria-label="Check-in time"
            value={toLocalInput(at ?? Date.now())}
            onInput={(e) => {
              const t = new Date((e.currentTarget as HTMLInputElement).value).getTime();
              if (Number.isFinite(t)) setAt(t);
            }}
          />
        ) : (
          <button type="button" class="link" onClick={() => setEditTime(true)}>
            Now · change time
          </button>
        )}
        {saved && <span class="saved" role="status">Saved ✓</span>}
      </header>

      {shown.map((item) => (
        <div class="field" key={item.id}>
          <label id={`f-${item.id}-l`} for={`f-${item.id}`}>
            {item.name}
          </label>
          <Field item={item} value={values[item.id]} onChange={(v) => set(item.id, v)} />
        </div>
      ))}

      <div class="actions sticky">
        {existing && (
          <button type="button" class="btn danger" onClick={remove}>
            Delete
          </button>
        )}
        <button type="submit" class="btn primary" disabled={!filled}>
          {existing ? 'Save changes' : 'Save check-in'}
        </button>
      </div>
    </form>
  );
}
