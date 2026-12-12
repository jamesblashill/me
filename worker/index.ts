import { DurableObject } from 'cloudflare:workers';
import { nextFire, type Reminder } from '../shared/reminders';
import { generateVapidKeys, sendPush, type PushSubscriptionJSON, type VapidKeys } from './webpush';

interface Env {
  ASSETS: Fetcher;
  HUB: DurableObjectNamespace<Hub>;
}

/** What the Worker knows about one installed device. No check-in contents are ever sent here. */
interface Device {
  id: string;
  subscription: PushSubscriptionJSON;
  reminders: Reminder[];
  tz: string;
  lastCheckin?: number;
  lastFired: Record<string, number>;
  next: Record<string, number>;
  updatedAt: number;
}

const SUBJECT = 'https://me.blashill.com';
const MAX_REMINDERS = 20;

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

function validTz(tz: unknown): tz is string {
  if (typeof tz !== 'string' || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function validSub(s: any): s is PushSubscriptionJSON {
  return (
    s &&
    typeof s.endpoint === 'string' &&
    s.endpoint.startsWith('https://') &&
    s.endpoint.length < 2048 &&
    typeof s.keys?.p256dh === 'string' &&
    typeof s.keys?.auth === 'string'
  );
}

function sanitizeReminders(list: any): Reminder[] | null {
  if (!Array.isArray(list) || list.length > MAX_REMINDERS) return null;
  const hm = /^\d{1,2}:\d{2}$/;
  const out: Reminder[] = [];
  for (const r of list) {
    const days = Array.isArray(r?.days) ? r.days.filter((d: any) => Number.isInteger(d) && d >= 0 && d <= 6) : [];
    const id = typeof r?.id === 'string' ? r.id.slice(0, 64) : '';
    if (!id) return null;
    if (r.kind === 'time' && hm.test(r.time)) {
      out.push({ id, kind: 'time', enabled: !!r.enabled, time: r.time, days });
    } else if (r.kind === 'interval' && hm.test(r.dayStart) && hm.test(r.dayEnd) && r.hours >= 0.25 && r.hours <= 24) {
      out.push({
        id,
        kind: 'interval',
        enabled: !!r.enabled,
        hours: Number(r.hours),
        dayStart: r.dayStart,
        dayEnd: r.dayEnd,
        days,
      });
    } else return null;
  }
  return out;
}

export class Hub extends DurableObject<Env> {
  private async vapid(): Promise<VapidKeys> {
    let keys = await this.ctx.storage.get<VapidKeys>('vapid');
    if (!keys) {
      keys = await generateVapidKeys();
      await this.ctx.storage.put('vapid', keys);
    }
    return keys;
  }

  async publicKey(): Promise<string> {
    return (await this.vapid()).publicKey;
  }

  private schedule(d: Device, now: number) {
    d.next = {};
    for (const r of d.reminders) {
      const t = nextFire(r, { lastCheckin: d.lastCheckin, lastFired: d.lastFired[r.id] }, now, d.tz);
      if (t) d.next[r.id] = t;
    }
  }

  private async resetAlarm() {
    const devices = await this.ctx.storage.list<Device>({ prefix: 'device:' });
    let min = Infinity;
    for (const d of devices.values()) for (const t of Object.values(d.next)) min = Math.min(min, t);
    if (min === Infinity) await this.ctx.storage.deleteAlarm();
    else await this.ctx.storage.setAlarm(min);
  }

  async upsert(id: string, subscription: PushSubscriptionJSON, reminders: Reminder[], tz: string, lastCheckin?: number) {
    const prev = await this.ctx.storage.get<Device>(`device:${id}`);
    const now = Date.now();
    const d: Device = {
      id,
      subscription,
      reminders,
      tz,
      lastCheckin: Math.max(prev?.lastCheckin ?? 0, lastCheckin ?? 0) || undefined,
      lastFired: prev?.lastFired ?? {},
      next: {},
      updatedAt: now,
    };
    this.schedule(d, now);
    await this.ctx.storage.put(`device:${id}`, d);
    await this.resetAlarm();
    return { next: d.next };
  }

  async remove(id: string) {
    await this.ctx.storage.delete(`device:${id}`);
    await this.resetAlarm();
  }

  async checkin(id: string, at: number) {
    const d = await this.ctx.storage.get<Device>(`device:${id}`);
    if (!d) return null;
    const now = Date.now();
    if (at > now + 60_000) at = now;
    d.lastCheckin = Math.max(d.lastCheckin ?? 0, at);
    this.schedule(d, now);
    await this.ctx.storage.put(`device:${id}`, d);
    await this.resetAlarm();
    return { next: d.next };
  }

  async test(id: string): Promise<number | null> {
    const d = await this.ctx.storage.get<Device>(`device:${id}`);
    if (!d) return null;
    const res = await sendPush(
      d.subscription,
      { title: 'me', body: 'Test reminder. Notifications are working.', tag: 'test' },
      await this.vapid(),
      SUBJECT,
    );
    if (res.status === 404 || res.status === 410) await this.remove(id);
    return res.status;
  }

  async alarm() {
    const now = Date.now();
    const keys = await this.vapid();
    const devices = await this.ctx.storage.list<Device>({ prefix: 'device:' });
    for (const d of devices.values()) {
      const due = d.reminders.filter((r) => d.next[r.id] && d.next[r.id] <= now + 30_000);
      if (!due.length) continue;
      let gone = false;
      try {
        const res = await sendPush(
          d.subscription,
          { title: 'me', body: 'Time to check in.', tag: 'checkin', url: '/' },
          keys,
          SUBJECT,
        );
        gone = res.status === 404 || res.status === 410;
        if (!res.ok && !gone) console.log('push failed', res.status, await res.text().catch(() => ''));
      } catch (e) {
        console.log('push error', String(e));
      }
      if (gone) {
        await this.ctx.storage.delete(`device:${d.id}`);
        continue;
      }
      for (const r of due) d.lastFired[r.id] = now;
      this.schedule(d, now + 30_000);
      await this.ctx.storage.put(`device:${d.id}`, d);
    }
    await this.resetAlarm();
  }
}

async function body(req: Request): Promise<any> {
  const text = await req.text();
  if (text.length > 16_384) throw new Error('too large');
  return text ? JSON.parse(text) : {};
}

async function api(req: Request, env: Env, url: URL): Promise<Response> {
  const hub = env.HUB.get(env.HUB.idFromName('hub'));
  const path = url.pathname;

  if (path === '/api/push/key' && req.method === 'GET') {
    return json({ publicKey: await hub.publicKey() });
  }

  const m = path.match(/^\/api\/devices\/([A-Za-z0-9-]{16,64})(\/checkin|\/test)?$/);
  if (!m) return json({ error: 'not found' }, 404);
  const [, id, action] = m;

  try {
    if (!action && req.method === 'PUT') {
      const b = await body(req);
      const reminders = sanitizeReminders(b.reminders);
      if (!validSub(b.subscription) || !reminders || !validTz(b.tz)) return json({ error: 'bad request' }, 400);
      const lastCheckin = typeof b.lastCheckin === 'number' ? b.lastCheckin : undefined;
      return json(await hub.upsert(id, b.subscription, reminders, b.tz, lastCheckin));
    }
    if (!action && req.method === 'DELETE') {
      await hub.remove(id);
      return json({ ok: true });
    }
    if (action === '/checkin' && req.method === 'POST') {
      const b = await body(req);
      const at = typeof b.at === 'number' ? b.at : Date.now();
      const r = await hub.checkin(id, at);
      return r ? json(r) : json({ error: 'unknown device' }, 404);
    }
    if (action === '/test' && req.method === 'POST') {
      const status = await hub.test(id);
      if (status === null) return json({ error: 'unknown device' }, 404);
      return json({ status }, status >= 200 && status < 300 ? 200 : 502);
    }
  } catch {
    return json({ error: 'bad request' }, 400);
  }
  return json({ error: 'method not allowed' }, 405);
}

export default {
  async fetch(req, env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/api/')) return api(req, env, url);
    return env.ASSETS.fetch(req);
  },
} satisfies ExportedHandler<Env>;
