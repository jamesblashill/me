// All data lives in this browser's IndexedDB. Nothing here leaves the device.

export type ItemType = 'text' | 'rating' | 'number' | 'boolean';
export type Agg = 'sum' | 'avg';

export interface Item {
  id: string;
  name: string;
  type: ItemType;
  /** Number items: unit label, e.g. "beers". */
  unit?: string;
  /** Number items: how to combine several entries in a day. */
  agg?: Agg;
  archived?: boolean;
  order: number;
  createdAt: number;
}

export type Value = string | number | boolean;

export interface CheckIn {
  id: string;
  at: number;
  values: Record<string, Value>;
}

const DB_NAME = 'me';
const DB_VERSION = 1;

let dbp: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('items')) db.createObjectStore('items', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('checkins')) {
        const s = db.createObjectStore('checkins', { keyPath: 'id' });
        s.createIndex('at', 'at');
      }
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

function wrap<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function store(name: string, mode: IDBTransactionMode = 'readonly') {
  return (await open()).transaction(name, mode).objectStore(name);
}

export async function getAll<T>(name: 'items' | 'checkins'): Promise<T[]> {
  return wrap((await store(name)).getAll()) as Promise<T[]>;
}

export async function put(name: 'items' | 'checkins', value: Item | CheckIn): Promise<void> {
  await wrap((await store(name, 'readwrite')).put(value));
}

export async function del(name: 'items' | 'checkins', id: string): Promise<void> {
  await wrap((await store(name, 'readwrite')).delete(id));
}

export async function kvGet<T>(key: string): Promise<T | undefined> {
  return wrap((await store('kv')).get(key)) as Promise<T | undefined>;
}

export async function kvSet(key: string, value: unknown): Promise<void> {
  await wrap((await store('kv', 'readwrite')).put(value, key));
}

/** Replace everything (used by import). */
export async function replaceAll(items: Item[], checkins: CheckIn[]): Promise<void> {
  const db = await open();
  const tx = db.transaction(['items', 'checkins'], 'readwrite');
  const is = tx.objectStore('items');
  const cs = tx.objectStore('checkins');
  is.clear();
  cs.clear();
  for (const i of items) is.put(i);
  for (const c of checkins) cs.put(c);
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export function uid(): string {
  return crypto.randomUUID();
}
