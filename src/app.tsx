import { useEffect } from 'preact/hooks';
import { useStore } from './store';
import { useRoute } from './router';
import { CheckInForm } from './CheckInForm';
import { History, Trends } from './views';
import { Settings } from './Settings';

const TABS = [
  { path: '/', label: 'Check in', icon: 'M12 5v14M5 12h14' },
  { path: '/history', label: 'History', icon: 'M4 6h16M4 12h16M4 18h10' },
  { path: '/trends', label: 'Trends', icon: 'M4 18l5-6 4 3 7-9' },
  { path: '/settings', label: 'Settings', icon: 'M4 7h10M18 7h2M4 17h4M12 17h8M16 5v4M10 15v4' },
] as const;

const TITLES: Record<string, string> = {
  '/': 'Check in',
  '/history': 'History',
  '/trends': 'Trends',
  '/settings': 'Settings',
};

function useTheme() {
  const { settings } = useStore();
  useEffect(() => {
    const root = document.documentElement;
    if (settings.theme === 'system') delete root.dataset.theme;
    else root.dataset.theme = settings.theme;
    const apply = () => {
      const dark = getComputedStyle(root).getPropertyValue('--bg').trim();
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark || '#ffffff');
    };
    apply();
    const mq = matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [settings.theme]);
}

export function App() {
  const { ready } = useStore();
  const path = useRoute();
  useTheme();

  const [, base, arg] = path.split('/');
  const top = base === 'edit' ? '/history' : `/${base ?? ''}`;

  let view;
  if (!ready) view = null;
  else if (base === 'edit' && arg) view = <CheckInForm key={arg} editId={arg} />;
  else if (base === 'history') view = <History />;
  else if (base === 'trends') view = <Trends />;
  else if (base === 'settings') view = <Settings section={arg} />;
  else view = <CheckInForm key="new" />;

  return (
    <>
      <header class="top">
        <h1>{base === 'edit' ? 'Edit check-in' : TITLES[top] ?? 'me'}</h1>
        <span class="brand" aria-hidden="true">me</span>
      </header>
      <main>{view}</main>
      <nav class="tabs" aria-label="Main">
        {TABS.map((t) => (
          <a href={`#${t.path}`} class={top === t.path ? 'on' : ''} aria-current={top === t.path ? 'page' : undefined}>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d={t.icon} />
            </svg>
            <span>{t.label}</span>
          </a>
        ))}
      </nav>
    </>
  );
}
