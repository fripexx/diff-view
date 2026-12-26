import { useEffect, useState } from 'react';
import { Icon } from '@/shared/ui';

const KEY = 'archview-theme';
const prefersDark = (): MediaQueryList => matchMedia('(prefers-color-scheme: dark)');

const saved = localStorage.getItem(KEY);
if (saved === 'light' || saved === 'dark') document.documentElement.dataset['theme'] = saved;

const isDarkNow = (): boolean => {
  const { theme } = document.documentElement.dataset;
  return theme === undefined ? prefersDark().matches : theme === 'dark';
};

/** Follows the system until the person chooses. */
export function ThemeButton() {
  const [isDark, setDark] = useState(isDarkNow);
  useEffect(() => {
    const query = prefersDark();
    const update = (): void => setDark(isDarkNow());
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  const toggle = (): void => {
    const next = isDark ? 'light' : 'dark';
    document.documentElement.dataset['theme'] = next;
    localStorage.setItem(KEY, next);
    setDark(!isDark);
  };
  const title = isDark ? 'Світла тема' : 'Темна тема';
  return (
    <button className="b sq bare" onClick={toggle} title={title} aria-label={title}>
      <Icon name={isDark ? 'sun' : 'moon'} />
    </button>
  );
}
