import { useEffect, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { create } from 'zustand';

const KEY = 'archview-panel';
const USUAL = 360;
const NARROW = matchMedia('(max-width: 860px)');

interface PanelSize {
  /** Width on a wide screen, height on a narrow one. */
  size: number;
  isNarrow: boolean;
}

const usual = (): number => (NARROW.matches ? Math.round(innerHeight * 0.36) : USUAL);
const limits = (): [min: number, max: number] =>
  NARROW.matches ? [140, innerHeight - 300] : [280, innerWidth - 320];
const fit = (size: number): number => {
  const [min, max] = limits();
  return Math.round(Math.max(min, Math.min(max, size)));
};
const remembered = (): number =>
  NARROW.matches ? usual() : Number(localStorage.getItem(KEY)) || usual();

export const usePanelSize = create<PanelSize>(() => ({
  size: fit(remembered()),
  isNarrow: NARROW.matches,
}));

export function setPanelSize(size: number): void {
  usePanelSize.setState({ size: fit(size) });
  if (!NARROW.matches) localStorage.setItem(KEY, String(fit(size)));
}
NARROW.addEventListener('change', () =>
  usePanelSize.setState({ size: fit(remembered()), isNarrow: NARROW.matches }),
);

const isWide = (size: number): boolean => size > limits()[1] * 0.6 && size > usual() + 40;

/** Gives the panel three quarters of the window, or takes them back. */
export function WidenButton() {
  const size = usePanelSize((state) => state.size);
  const wide = isWide(size);
  return (
    <button
      className="btn"
      aria-pressed={wide}
      onClick={() => setPanelSize(wide ? usual() : limits()[1] * 0.75)}
    >
      {wide ? 'Звузити' : 'Розширити'}
    </button>
  );
}

/** The edge of the panel: drag it, or use the arrows. A double click brings the usual size back. */
export function PanelGrip() {
  const { size, isNarrow } = usePanelSize();
  const [offset, setOffset] = useState<number | null>(null);
  const [min, max] = limits();

  useEffect(() => {
    document.body.classList.toggle('drag', offset !== null);
    return () => document.body.classList.remove('drag');
  }, [offset]);

  const at = (event: PointerEvent): number =>
    isNarrow ? innerHeight - event.clientY : innerWidth - event.clientX;
  const start = (event: PointerEvent<HTMLDivElement>): void => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    setOffset(at(event) - size);
  };
  const stop = (): void => setOffset(null);
  const onKey = (event: KeyboardEvent): void => {
    const step = { ArrowLeft: 24, ArrowUp: 24, ArrowRight: -24, ArrowDown: -24 }[event.key];
    if (step !== undefined) setPanelSize(size + step);
    else if (event.key === 'Home') setPanelSize(min);
    else if (event.key === 'End') setPanelSize(max);
    else return;
    event.preventDefault();
  };

  return (
    <div
      id="grip"
      role="separator"
      tabIndex={0}
      aria-label="Розмір панелі"
      aria-orientation={isNarrow ? 'horizontal' : 'vertical'}
      aria-valuemin={min}
      aria-valuemax={Math.max(min, max)}
      aria-valuenow={size}
      title="Потягніть, щоб змінити розмір. Подвійне натискання повертає звичайний"
      onPointerDown={start}
      onPointerMove={(event) => offset !== null && setPanelSize(at(event) - offset)}
      onPointerUp={stop}
      onPointerCancel={stop}
      onDoubleClick={() => setPanelSize(usual())}
      onKeyDown={onKey}
    />
  );
}
