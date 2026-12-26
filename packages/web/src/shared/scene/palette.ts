import { Color } from 'three';

const NAMES = [
  'ground',
  'block',
  'frame',
  'ghost',
  'removed',
  'moved',
  'ink',
  'hand',
  'added',
  'changed',
  'violation',
] as const;
export type ColorName = (typeof NAMES)[number];

/** Colours of the design system, read from the CSS variables, so themes work by themselves. */
export function createPalette(host: HTMLElement) {
  const probe = document.createElement('i');
  probe.style.display = 'none';
  host.append(probe);
  const colors = Object.fromEntries(NAMES.map((name) => [name, new Color()])) as Record<
    ColorName,
    Color
  >;
  const read = (): void => {
    for (const name of NAMES) {
      probe.style.color = `var(--${name})`;
      colors[name].set(getComputedStyle(probe).color);
    }
  };
  read();
  return {
    colors,
    read,
    isDark: () => colors.ground.getHSL({ h: 0, s: 0, l: 0 }).l < 0.3,
    dispose: () => probe.remove(),
  };
}
export type Palette = ReturnType<typeof createPalette>;
