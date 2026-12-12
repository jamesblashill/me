import { useEffect, useState } from 'preact/hooks';
import * as db from './db';
import type { CheckIn, Item } from './db';
import type { Reminder } from '../shared/reminders';

export type Theme = 'system' | 'light' | 'dark';

export interface Settings {
  theme: Theme;
  reminders: Reminder[];
  /** Random id this device uses with the reminder service. */
  deviceId: string;
  /** Whether this device is registered for push reminders. */
  pushEnabled: boolean;
}

export interface State {
  ready: boolean;
  items: Item[];
  /** Newest first. */
  checkins: CheckIn[];
  settings: Settings;
}

const defaultSettings = (): Settings => ({
  theme: 'system',
  reminders: [],
  deviceId: db.uid(),
  pushEnabled: false,
});

let state: State = { ready: false, items: [], checkins: [], settings: defaultSettings() };
const listeners = new Set<() => void>();

function set(patch: Partial<State>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

export function getState() {
  return state;
}

export function useStore(): State {
  const [, force] = useState(0);
  const seen = state;
  useEffect(() => {
    const l = () => force((n) => n + 1);
    listeners.add(l);
    // State may have changed between render and this effect (e.g. a fast initial load).
    if (state !== seen) l();
    return () => {
      listeners.delete(l);
    };
  }, []);
  return state;
}

const byOrder = (a: Item, b: Item) => a.order - b.order;
const byNewest = (a: CheckIn, b: CheckIn) => b.at - a.at;

export async function load() {
  const [items, checkins, saved] = await Promise.all([
    db.getAll<Item>('items'),
    db.getAll<CheckIn>('checkins'),
    db.kvGet<Settings>('settings'),
  ]);
  const settings = { ...defaultSettings(), ...saved };
  if (!saved) await db.kvSet('settings', settings);
  set({ ready: true, items: items.sort(byOrder), checkins: checkins.sort(byNewest), settings });
  // Ask the browser not to evict our data under storage pressure.
  navigator.storage?.persist?.().catch(() => {});
}

export async function saveItem(item: Item) {
  await db.put('items', item);
  const items = state.items.filter((i) => i.id !== item.id).concat(item).sort(byOrder);
  set({ items });
}

export async function deleteItem(id: string) {
  await db.del('items', id);
  set({ items: state.items.filter((i) => i.id !== id) });
}

export async function reorderItems(ids: string[]) {
  const items = state.items.map((i) => ({ ...i, order: ids.indexOf(i.id) })).sort(byOrder);
  await Promise.all(items.map((i) => db.put('items', i)));
  set({ items });
}

export async function saveCheckin(c: CheckIn) {
  await db.put('checkins', c);
  const checkins = state.checkins.filter((x) => x.id !== c.id).concat(c).sort(byNewest);
  set({ checkins });
}

export async function deleteCheckin(id: string) {
  await db.del('checkins', id);
  set({ checkins: state.checkins.filter((c) => c.id !== id) });
}

export async function updateSettings(patch: Partial<Settings>) {
  const settings = { ...state.settings, ...patch };
  await db.kvSet('settings', settings);
  set({ settings });
}

export async function importData(items: Item[], checkins: CheckIn[]) {
  await db.replaceAll(items, checkins);
  set({ items: items.sort(byOrder), checkins: checkins.sort(byNewest) });
}
