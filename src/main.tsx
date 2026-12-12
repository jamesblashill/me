import { render } from 'preact';
import { App } from './app';
import { getState, load } from './store';
import { syncReminders } from './push';
import './styles.css';

render(<App />, document.getElementById('app')!);

load().then(() => {
  // Keep the reminder service's copy of the push subscription and time zone fresh.
  const { settings } = getState();
  if (settings.pushEnabled && 'Notification' in window && Notification.permission === 'granted') {
    syncReminders().catch(() => {});
  }
});

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register('/sw.js');
}
