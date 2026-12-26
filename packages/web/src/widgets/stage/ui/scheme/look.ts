import { create } from 'zustand';
import type { LinkLabel, SchemeLook } from '@/shared/scheme';

interface LookState extends SchemeLook {
  labels: LinkLabel[];
}

/** Every card follows only its own line of this, so pointing at one does not redraw the rest. */
export const useLook = create<LookState>(() => ({
  items: new Map(),
  links: new Map(),
  labels: [],
}));
