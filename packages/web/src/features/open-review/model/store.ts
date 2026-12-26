import type { Steps } from '@archview/server';
import { create } from 'zustand';
import {
  buildProject,
  fetchProject,
  fetchReview,
  fetchSteps,
  type Project,
} from '@/entities/review';

interface ReviewState {
  base: string;
  head: string;
  project: Project | null;
  /** Null until every commit has been scanned. */
  steps: Steps | null;
  isLoading: boolean;
  error: string | null;
}

export const useReview = create<ReviewState>(() => ({
  base: '',
  head: '',
  project: null,
  steps: null,
  isLoading: true,
  error: null,
}));
const { setState: set, getState: get } = useReview;

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

async function load(base: string, head: string): Promise<void> {
  set({ base, head, isLoading: true, error: null });
  const isCurrent = (): boolean => get().base === base && get().head === head;
  try {
    const data = await fetchReview(base, head);
    if (!isCurrent()) return;
    set({ project: buildProject(data), steps: null, isLoading: false });
    const steps = data.commits.length > 0 ? await fetchSteps(data.id) : [];
    if (isCurrent()) set({ steps });
  } catch (error) {
    if (isCurrent()) set({ error: messageOf(error), isLoading: false });
  }
}

/** Compares other branches. The address keeps them, so a page can be reloaded. */
export function openReview(base: string, head: string): Promise<void> {
  const params = new URLSearchParams(location.search);
  params.delete('mode');
  params.set('base', base);
  params.set('head', head);
  history.pushState(null, '', `?${params}`);
  return load(base, head);
}

/** Opens what the address says, or what the server was started with. */
export async function openFromAddress(): Promise<void> {
  const params = new URLSearchParams(location.search);
  const base = params.get('base');
  const head = params.get('head');
  if (base !== null && head !== null) return load(base, head);
  try {
    const project = await fetchProject();
    return await load(base ?? project.base, head ?? project.head);
  } catch (error) {
    set({ error: messageOf(error), isLoading: false });
  }
}
