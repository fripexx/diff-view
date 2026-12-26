import type { KeyboardEvent } from 'react';
import { classNames } from '@/shared/lib';

interface TabsProps<T extends string> {
  label: string;
  tabs: { id: T; title: string; count?: number | undefined }[];
  selected: T;
  onSelect: (id: T) => void;
  className?: string;
}

export function Tabs<T extends string>({ label, tabs, selected, onSelect, className }: TabsProps<T>) {
  const move = (event: KeyboardEvent<HTMLDivElement>): void => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (step === undefined) return;
    const at = tabs.findIndex((tab) => tab.id === selected);
    const next = (at + step + tabs.length) % tabs.length;
    const tab = tabs[next];
    if (!tab) return;
    onSelect(tab.id);
    (event.currentTarget.children[next] as HTMLElement).focus();
  };
  return (
    <div className={classNames('tabs', className)} role="tablist" aria-label={label} onKeyDown={move}>
      {tabs.map(({ id, title, count }) => (
        <button
          key={id}
          role="tab"
          aria-selected={id === selected}
          tabIndex={id === selected ? 0 : -1}
          onClick={() => onSelect(id)}
        >
          {title}
          {count !== undefined && count > 0 && <span className="n">{count}</span>}
        </button>
      ))}
    </div>
  );
}
