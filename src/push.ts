// Talks to the reminder Worker. Only the push subscription, reminder rules,
// time zone and the time of the last check-in are sent. Never check-in contents.
import { getState, updateSettings } from './store';

export type PushSupport =
  | { ok: true }
  | { ok: false; reason: 'ios-not-installed' | 'unsupported' | 'denied' };

export function isIOS() {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

export function isStandalone() {
  return matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone === true;
}

export function pushSupport(): PushSupport {
  const has = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  if (!has) return { ok: false, reason: isIOS() && !isStandalone() ? 'ios-not-installed' : 'unsupported' };
  if (Notification.permission === 'denied') return { ok: false, reason: 'denied' };
  return { ok: true };
}

function keyBytes(b64: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const bin = atob(b64.replace(/-/g, '+').replace(/_/g, '/') + pad);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function subscription(create: boolean): Promise<PushSubscription | null> {
  const reg = await navigator.serviceWorker.ready;
  const existing = await reg.pushManager.getSubscription();
  if (existing || !create) return existing;
  const res = await fetch('/api/push/key');
  if (!res.ok) throw new Error('Reminder service unavailable');
  const { publicKey } = await res.json();
  return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
}

function lastCheckin() {
  return getState().checkins[0]?.at;
}

/** Register (or update) this device's reminders with the Worker. Must be called from a tap the first time. */
export async function syncReminders(): Promise<void> {
  const { settings } = getState();
  const active = settings.reminders.some((r) => r.enabled);
  if (!active) {
    if (settings.pushEnabled) await disablePush();
    return;
  }
  if (Notification.permission !== 'granted') {
    const p = await Notification.requestPermission();
    if (p !== 'granted') throw new Error('Notifications were not allowed');
  }
  const sub = await subscription(true);
  if (!sub) throw new Error('Could not subscribe to notifications');
  const res = await fetch(`/api/devices/${settings.deviceId}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      subscription: sub.toJSON(),
      reminders: settings.reminders,
      tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
      lastCheckin: lastCheckin(),
    }),
  });
  if (!res.ok) throw new Error('Reminder service rejected the update');
  if (!settings.pushEnabled) await updateSettings({ pushEnabled: true });
}

export async function disablePush() {
  const { settings } = getState();
  await fetch(`/api/devices/${settings.deviceId}`, { method: 'DELETE' }).catch(() => {});
  await updateSettings({ pushEnabled: false });
}

/** Fire-and-forget: tell the Worker a check-in happened so interval reminders reset. */
export function notifyCheckin(at: number) {
  const { settings } = getState();
  if (!settings.pushEnabled) return;
  fetch(`/api/devices/${settings.deviceId}/checkin`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ at }),
    keepalive: true,
  }).catch(() => {});
}

export async function sendTest(): Promise<void> {
  const { settings } = getState();
  const res = await fetch(`/api/devices/${settings.deviceId}/test`, { method: 'POST' });
  if (!res.ok) throw new Error('Test notification failed');
}
