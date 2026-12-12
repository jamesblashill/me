import { useEffect, useRef, useState } from 'preact/hooks';
import type { Agg, CheckIn, Item, ItemType } from './db';
import { uid } from './db';
import { deleteItem, importData, reorderItems, saveItem, updateSettings, useStore, type Theme } from './store';
import { ALL_DAYS, describeReminder, nextFire, type Reminder } from '../shared/reminders';
import { isIOS, isStandalone, pushSupport, sendTest, syncReminders } from './push';

const TYPES: { id: ItemType; label: string; hint: string }[] = [
  { id: 'rating', label: 'Rating 1–5', hint: 'e.g. mood, allergies' },
  { id: 'number', label: 'Number', hint: 'e.g. sleep score, beers' },
  { id: 'boolean', label: 'Yes / No', hint: 'e.g. exercised' },
  { id: 'text', label: 'Journal', hint: 'free text notes' },
];

const SUGGESTIONS: Omit<Item, 'id' | 'order' | 'createdAt'>[] = [
  { name: 'How I feel', type: 'text' },
  { name: 'Mood', type: 'rating' },
  { name: 'Allergies', type: 'rating' },
  { name: 'Sleep score', type: 'number', agg: 'avg' },
  { name: 'Beers', type: 'number', unit: 'beers', agg: 'sum' },
];

const typeLabel = (t: ItemType) => TYPES.find((x) => x.id === t)!.label;

function ItemEditor({ item, onDone }: { item?: Item; onDone: () => void }) {
  const { items } = useStore();
  const [name, setName] = useState(item?.name ?? '');
  const [type, setType] = useState<ItemType>(item?.type ?? 'rating');
  const [unit, setUnit] = useState(item?.unit ?? '');
  const [agg, setAgg] = useState<Agg>(item?.agg ?? 'sum');

  const save = async (e: Event) => {
    e.preventDefault();
    if (!name.trim()) return;
    await saveItem({
      id: item?.id ?? uid(),
      name: name.trim(),
      type,
      unit: type === 'number' && unit.trim() ? unit.trim() : undefined,
      agg: type === 'number' ? agg : undefined,
      archived: item?.archived,
      order: item?.order ?? (items.length ? Math.max(...items.map((i) => i.order)) + 1 : 0),
      createdAt: item?.createdAt ?? Date.now(),
    });
    onDone();
  };

  return (
    <form class="editor" onSubmit={save}>
      <label>
        Name
        <input value={name} onInput={(e) => setName((e.currentTarget as HTMLInputElement).value)} placeholder="e.g. Allergies" autoFocus />
      </label>
      <fieldset>
        <legend>Type</legend>
        <div class="types">
          {TYPES.map((t) => (
            <label class={`type${type === t.id ? ' on' : ''}`}>
              <input type="radio" name="type" checked={type === t.id} onChange={() => setType(t.id)} />
              <strong>{t.label}</strong>
              <span class="muted">{t.hint}</span>
            </label>
          ))}
        </div>
        {item && type !== item.type && <p class="warn">Changing type can make old entries display oddly.</p>}
      </fieldset>
      {type === 'number' && (
        <>
          <label>
            Unit <span class="muted">(optional)</span>
            <input value={unit} onInput={(e) => setUnit((e.currentTarget as HTMLInputElement).value)} placeholder="e.g. beers, hours" />
          </label>
          <fieldset>
            <legend>When graphing several entries in a day</legend>
            <div class="seg">
              <button type="button" class={agg === 'sum' ? 'on' : ''} onClick={() => setAgg('sum')}>
                Add them up
              </button>
              <button type="button" class={agg === 'avg' ? 'on' : ''} onClick={() => setAgg('avg')}>
                Average them
              </button>
            </div>
          </fieldset>
        </>
      )}
      <div class="actions">
        <button type="button" class="btn" onClick={onDone}>
          Cancel
        </button>
        <button type="submit" class="btn primary" disabled={!name.trim()}>
          {item ? 'Save' : 'Add item'}
        </button>
      </div>
    </form>
  );
}

function Items() {
  const { items, checkins } = useStore();
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const active = items.filter((i) => !i.archived);
  const archived = items.filter((i) => i.archived);
  const ideas = SUGGESTIONS.filter((s) => !items.some((i) => i.name.toLowerCase() === s.name.toLowerCase()));

  // Drag to reorder. `order` holds the live order while a drag is in progress.
  const listRef = useRef<HTMLUListElement>(null);
  const [order, setOrder] = useState<string[] | null>(null);
  const [drag, setDrag] = useState<{ id: string; grab: number; y: number } | null>(null);
  const byId = new Map(active.map((i) => [i.id, i]));
  const shown = (order ?? active.map((i) => i.id)).map((id) => byId.get(id)).filter((i): i is Item => !!i);

  const commit = (ids: string[]) => reorderItems([...ids, ...archived.map((i) => i.id)]);

  const move = (id: string, dir: -1 | 1) => {
    const ids = active.map((i) => i.id);
    const at = ids.indexOf(id);
    const to = at + dir;
    if (to < 0 || to >= ids.length) return;
    [ids[at], ids[to]] = [ids[to], ids[at]];
    commit(ids);
  };

  const rowEl = (id: string) => listRef.current?.querySelector<HTMLElement>(`[data-id="${id}"]`);

  const onDown = (e: PointerEvent, id: string) => {
    const row = rowEl(id);
    const list = listRef.current;
    if (!row || !list) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const top = row.getBoundingClientRect().top;
    setOrder(active.map((i) => i.id));
    setDrag({ id, grab: e.clientY - top, y: e.clientY });
  };

  const onMove = (e: PointerEvent) => {
    if (!drag || !order || !listRef.current) return;
    const listTop = listRef.current.getBoundingClientRect().top;
    const row = rowEl(drag.id)!;
    const mid = e.clientY - drag.grab - listTop + row.offsetHeight / 2;
    // Find the slot whose midpoint the dragged row's middle has passed.
    const others = order.filter((x) => x !== drag.id);
    let idx = 0;
    for (const oid of others) {
      const o = rowEl(oid);
      if (o && mid > o.offsetTop + o.offsetHeight / 2) idx++;
    }
    const next = [...others.slice(0, idx), drag.id, ...others.slice(idx)];
    if (next.join() !== order.join()) setOrder(next);
    setDrag({ ...drag, y: e.clientY });
  };

  const onUp = () => {
    if (order && order.join() !== active.map((i) => i.id).join()) commit(order);
    setDrag(null);
    setOrder(null);
  };

  const dragOffset = (id: string) => {
    if (!drag || drag.id !== id || !listRef.current) return 0;
    const row = rowEl(id);
    if (!row) return 0;
    const listTop = listRef.current.getBoundingClientRect().top;
    return drag.y - drag.grab - listTop - row.offsetTop;
  };

  const remove = async (item: Item) => {
    const used = checkins.filter((c) => c.values[item.id] !== undefined).length;
    const msg = used
      ? `"${item.name}" has ${used} recorded value${used === 1 ? '' : 's'}. Deleting hides them everywhere. Archive instead to keep the history.\n\nDelete anyway?`
      : `Delete "${item.name}"?`;
    if (confirm(msg)) await deleteItem(item.id);
  };

  const addSuggestion = (s: (typeof SUGGESTIONS)[number], i: number) =>
    saveItem({ ...s, id: uid(), order: items.length + i, createdAt: Date.now() });

  return (
    <section class="settings-section" id="items">
      <h2>Check-in items</h2>
      {ideas.length > 0 && editing === null && (
        <div class="suggest">
          <p class="muted">{active.length ? 'More ideas:' : 'Start with some of these, or add your own.'}</p>
          <div class="chips">
            {ideas.map((s, i) => (
              <button class="chip" onClick={() => addSuggestion(s, i)}>
                + {s.name}
              </button>
            ))}
          </div>
        </div>
      )}
      <ul class={`list sortable${drag ? ' dragging' : ''}`} ref={listRef}>
        {shown.map((item, idx) =>
          editing === item.id ? (
            <li key={item.id}>
              <ItemEditor item={item} onDone={() => setEditing(null)} />
            </li>
          ) : (
            <li
              key={item.id}
              data-id={item.id}
              class={`row${drag?.id === item.id ? ' lifted' : ''}`}
              style={drag?.id === item.id ? { transform: `translateY(${dragOffset(item.id)}px)` } : undefined}
            >
              <button
                class="handle"
                aria-label={`Reorder ${item.name}. Drag, or use arrow keys.`}
                onPointerDown={(e) => onDown(e, item.id)}
                onPointerMove={onMove}
                onPointerUp={onUp}
                onPointerCancel={onUp}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowUp' && idx > 0) {
                    e.preventDefault();
                    move(item.id, -1);
                  } else if (e.key === 'ArrowDown' && idx < shown.length - 1) {
                    e.preventDefault();
                    move(item.id, 1);
                  }
                }}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01" />
                </svg>
              </button>
              <div class="grow">
                <strong>{item.name}</strong>
                <span class="muted">
                  {typeLabel(item.type)}
                  {item.unit ? ` · ${item.unit}` : ''}
                </span>
              </div>
              <button class="link" onClick={() => setEditing(item.id)}>
                Edit
              </button>
              <button class="link" onClick={() => saveItem({ ...item, archived: true })}>
                Archive
              </button>
            </li>
          ),
        )}
      </ul>
      {editing === 'new' ? (
        <ItemEditor onDone={() => setEditing(null)} />
      ) : (
        <button class="btn" onClick={() => setEditing('new')}>
          + Add item
        </button>
      )}
      {archived.length > 0 && (
        <details class="archived">
          <summary>Archived ({archived.length})</summary>
          <ul class="list">
            {archived.map((item) => (
              <li key={item.id} class="row">
                <div class="grow">
                  <strong>{item.name}</strong>
                  <span class="muted">{typeLabel(item.type)}</span>
                </div>
                <button class="link" onClick={() => saveItem({ ...item, archived: false, order: items.length })}>
                  Restore
                </button>
                <button class="link danger" onClick={() => remove(item)}>
                  Delete
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

const DAY_NAMES = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

function DayPicker({ days, onChange }: { days: number[]; onChange: (d: number[]) => void }) {
  return (
    <div class="days" role="group" aria-label="Days">
      {[1, 2, 3, 4, 5, 6, 0].map((d) => (
        <button
          type="button"
          aria-pressed={days.includes(d)}
          aria-label={['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][d]}
          class={days.includes(d) ? 'on' : ''}
          onClick={() => onChange(days.includes(d) ? days.filter((x) => x !== d) : [...days, d])}
        >
          {DAY_NAMES[d]}
        </button>
      ))}
    </div>
  );
}

function ReminderEditor({ r, onChange, onDelete }: { r: Reminder; onChange: (r: Reminder) => void; onDelete: () => void }) {
  return (
    <div class="reminder">
      {r.kind === 'time' ? (
        <label class="inline">
          At
          <input type="time" value={r.time} onChange={(e) => onChange({ ...r, time: (e.currentTarget as HTMLInputElement).value || r.time })} />
        </label>
      ) : (
        <>
          <label class="inline">
            <input
              type="number"
              min="0.5"
              max="24"
              step="0.5"
              inputMode="decimal"
              value={r.hours}
              onChange={(e) => {
                const h = parseFloat((e.currentTarget as HTMLInputElement).value);
                if (h >= 0.5 && h <= 24) onChange({ ...r, hours: h });
              }}
            />
            hours after my last check-in or the start of the day
          </label>
          <div class="inline">
            <label class="inline">
              Day starts
              <input type="time" value={r.dayStart} onChange={(e) => onChange({ ...r, dayStart: (e.currentTarget as HTMLInputElement).value || r.dayStart })} />
            </label>
            <label class="inline">
              ends
              <input type="time" value={r.dayEnd} onChange={(e) => onChange({ ...r, dayEnd: (e.currentTarget as HTMLInputElement).value || r.dayEnd })} />
            </label>
          </div>
        </>
      )}
      <DayPicker days={r.days} onChange={(days) => onChange({ ...r, days })} />
      <div class="actions">
        <button class="link danger" onClick={onDelete}>
          Remove
        </button>
      </div>
    </div>
  );
}

function Reminders() {
  const { settings, checkins } = useStore();
  const [draft, setDraft] = useState<Reminder[]>(settings.reminders);
  const [open, setOpen] = useState<string | null>(null);
  const [status, setStatus] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const support = pushSupport();
  const dirty = JSON.stringify(draft) !== JSON.stringify(settings.reminders);

  useEffect(() => setDraft(settings.reminders), [settings.reminders]);

  const add = (kind: Reminder['kind']) => {
    const r: Reminder =
      kind === 'time'
        ? { id: uid(), kind, enabled: true, time: '21:00', days: ALL_DAYS }
        : { id: uid(), kind, enabled: true, hours: 3, dayStart: '08:00', dayEnd: '22:00', days: ALL_DAYS };
    setDraft([...draft, r]);
    setOpen(r.id);
  };

  const apply = async () => {
    setBusy(true);
    setStatus(null);
    const prev = settings.reminders;
    try {
      await updateSettings({ reminders: draft });
      await syncReminders();
      setOpen(null);
      setStatus({ kind: 'ok', text: draft.some((r) => r.enabled) ? 'Reminders saved.' : 'Reminders turned off.' });
    } catch (e) {
      await updateSettings({ reminders: prev });
      setStatus({ kind: 'err', text: (e as Error).message || 'Could not save reminders.' });
    } finally {
      setBusy(false);
    }
  };

  const test = async () => {
    setStatus(null);
    try {
      await sendTest();
      setStatus({ kind: 'ok', text: 'Test sent. It should arrive in a few seconds.' });
    } catch (e) {
      setStatus({ kind: 'err', text: (e as Error).message });
    }
  };

  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const now = Date.now();

  return (
    <section class="settings-section" id="reminders">
      <h2>Reminders</h2>
      {!support.ok && (
        <p class="notice">
          {support.reason === 'ios-not-installed'
            ? 'On iPhone, reminders only work after you add me to your Home Screen. Tap Share, then "Add to Home Screen", and open me from there.'
            : support.reason === 'denied'
              ? 'Notifications are blocked for this site. Allow them in your browser or system settings to get reminders.'
              : "This browser doesn't support push notifications."}
        </p>
      )}
      <ul class="list">
        {draft.map((r, i) => {
          const next = settings.reminders.find((x) => x.id === r.id) && !dirty
            ? nextFire(r, { lastCheckin: checkins[0]?.at }, now, tz)
            : null;
          return (
            <li key={r.id}>
              <div class="row">
                <label class="switch">
                  <input
                    type="checkbox"
                    checked={r.enabled}
                    onChange={(e) => {
                      const copy = draft.slice();
                      copy[i] = { ...r, enabled: (e.currentTarget as HTMLInputElement).checked };
                      setDraft(copy);
                    }}
                  />
                  <span aria-hidden="true" />
                </label>
                <div class="grow">
                  <strong>{describeReminder(r)}</strong>
                  {next && settings.pushEnabled && (
                    <span class="muted">
                      Next: {new Date(next).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}
                    </span>
                  )}
                </div>
                <button class="link" onClick={() => setOpen(open === r.id ? null : r.id)}>
                  {open === r.id ? 'Done' : 'Edit'}
                </button>
              </div>
              {open === r.id && (
                <ReminderEditor
                  r={r}
                  onChange={(nr) => {
                    const copy = draft.slice();
                    copy[i] = nr;
                    setDraft(copy);
                  }}
                  onDelete={() => setDraft(draft.filter((x) => x.id !== r.id))}
                />
              )}
            </li>
          );
        })}
      </ul>
      <div class="actions wrap">
        <button class="btn" onClick={() => add('time')}>
          + At a time
        </button>
        <button class="btn" onClick={() => add('interval')}>
          + Every few hours
        </button>
      </div>
      {(dirty || status) && (
        <div class="actions">
          {status && <span class={status.kind === 'err' ? 'error' : 'ok'} role="status">{status.text}</span>}
          {dirty && (
            <button class="btn primary" disabled={busy || !support.ok} onClick={apply}>
              {busy ? 'Saving…' : 'Save reminders'}
            </button>
          )}
        </div>
      )}
      {settings.pushEnabled && !dirty && (
        <button class="link" onClick={test}>
          Send a test notification
        </button>
      )}
      <p class="muted small">
        Reminders are sent by a small service at me.blashill.com. It only knows your reminder times, your time zone and when you last
        checked in. Your check-in data never leaves this device.
      </p>
    </section>
  );
}

function Appearance() {
  const { settings } = useStore();
  const opts: [Theme, string][] = [
    ['system', 'System'],
    ['light', 'Light'],
    ['dark', 'Dark'],
  ];
  return (
    <section class="settings-section">
      <h2>Appearance</h2>
      <div class="seg">
        {opts.map(([id, label]) => (
          <button class={settings.theme === id ? 'on' : ''} aria-pressed={settings.theme === id} onClick={() => updateSettings({ theme: id })}>
            {label}
          </button>
        ))}
      </div>
    </section>
  );
}

function Data() {
  const { items, checkins } = useStore();
  const [msg, setMsg] = useState<string | null>(null);

  const exportJson = () => {
    const blob = new Blob([JSON.stringify({ app: 'me', version: 1, exportedAt: new Date().toISOString(), items, checkins }, null, 2)], {
      type: 'application/json',
    });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `me-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const importJson = async (e: Event) => {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (data?.app !== 'me' || !Array.isArray(data.items) || !Array.isArray(data.checkins)) throw new Error();
      const okItem = (i: any): i is Item => typeof i?.id === 'string' && typeof i?.name === 'string' && TYPES.some((t) => t.id === i.type);
      const okCheckin = (c: any): c is CheckIn => typeof c?.id === 'string' && typeof c?.at === 'number' && c.values && typeof c.values === 'object';
      const its = data.items.filter(okItem);
      const cs = data.checkins.filter(okCheckin);
      if (!confirm(`Replace everything on this device with ${its.length} items and ${cs.length} check-ins from the file?`)) return;
      await importData(its, cs);
      setMsg(`Imported ${its.length} items and ${cs.length} check-ins.`);
    } catch {
      setMsg("That file doesn't look like a me backup.");
    }
  };

  return (
    <section class="settings-section">
      <h2>Your data</h2>
      <p class="muted small">
        Everything is stored only in this browser on this device. Export a backup now and then, especially before clearing site data or
        switching phones.
      </p>
      <div class="actions wrap">
        <button class="btn" onClick={exportJson}>
          Export backup
        </button>
        <label class="btn">
          Import backup
          <input type="file" accept="application/json,.json" hidden onChange={importJson} />
        </label>
      </div>
      {msg && <p role="status">{msg}</p>}
      <p class="muted small">
        {checkins.length} check-ins · {items.length} items
      </p>
    </section>
  );
}

function Install() {
  if (isStandalone()) return null;
  return (
    <section class="settings-section">
      <h2>Install</h2>
      <p class="muted small">
        {isIOS()
          ? 'In Safari, tap Share, then "Add to Home Screen". Reminders on iPhone need this.'
          : 'In Chrome, open the ⋮ menu and choose "Add to Home screen" or "Install app".'}
      </p>
    </section>
  );
}

export function Settings({ section }: { section?: string }) {
  useEffect(() => {
    if (section) document.getElementById(section)?.scrollIntoView();
  }, [section]);
  return (
    <div class="settings">
      <Items />
      <Reminders />
      <Appearance />
      <Data />
      <Install />
    </div>
  );
}
