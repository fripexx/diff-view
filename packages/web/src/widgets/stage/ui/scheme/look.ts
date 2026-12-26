import { create } from 'zustand';
import type { LinkLabel, SchemeLook } from '@/shared/scheme';

interface LookState extends SchemeLook {
  labels: LinkLabel[];
  /**
   * The link that is being drawn. `targets` holds what it may lead to; true when no rule is
   * against it. Null until the engine answers.
   */
  linking: { from: string; targets: ReadonlyMap<string, boolean> | null } | null;
}

/** Every card follows only its own line of this, so pointing at one does not redraw the rest. */
export const useLook = create<LookState>(() => ({
  items: new Map(),
  links: new Map(),
  labels: [],
  linking: null,
}));

/** A link that breaks a rule can be drawn too: the draft shows it as a violation. */
export function canLink(id: string | null): boolean {
  const { linking } = useLook.getState();
  if (id === null || linking === null || id === linking.from) return false;
  return linking.targets?.has(id) ?? true;
}
