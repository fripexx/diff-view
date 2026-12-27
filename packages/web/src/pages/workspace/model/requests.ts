import type { ScreenView } from '@archview/server';
import { useDraft } from '@/features/edit-draft';
import type { Project } from '@/entities/review';
import { explore, LENS_OF, parseView, useExplore } from '@/features/explore';
import { useReview } from '@/features/open-review';
import { listen } from '@/shared/api';
import { openFile, openModule } from '@/widgets/side-panel';

type Target = Pick<ScreenView, 'module' | 'file'>;

/** A draft may get a module a moment after it was asked to be shown. */
const PATIENCE = 5000;

/** Waits for the data that it names. */
let pending: { target: Target; until: number } | null = null;

function show(project: Project, { module, file }: Target): boolean {
  if (file !== undefined) {
    const id = `file:${file}`;
    if (!project.files.has(id)) return false;
    openFile(project, id);
    return true;
  }
  if (module === null) {
    explore.goTo({ kind: 'application' });
    return true;
  }
  const found = [...project.modules.values()].find((item) => item.short === module);
  if (found) openModule(project, found.id);
  return found !== undefined;
}

/** Called when other data is on the screen. */
export function showPending(project: Project): void {
  if (!pending) return;
  if (show(project, pending.target) || Date.now() > pending.until) pending = null;
}

/** Changes how the screen looks. The draft and files are out of reach here. */
export function applyView(wish: ScreenView): void {
  const { view, links, highlight, direction, weight, module, file, ...rest } = wish;
  // Dead ends exist only in review.
  const mode = highlight === 'dead-ends' ? 'review' : rest.mode;
  const isOtherMode = mode !== undefined && mode !== useExplore.getState().mode;
  if (isOtherMode) explore.setMode(mode);
  if (highlight && LENS_OF[highlight] !== useExplore.getState().lens) {
    explore.setLens(LENS_OF[highlight]);
  }
  if (links) useExplore.setState({ allLinks: links === 'all' });
  if (view && parseView(view) !== useExplore.getState().view) explore.setView(parseView(view));
  if (direction && direction !== useExplore.getState().scheme.direction) {
    explore.setScheme({ direction });
  }
  if (weight && (weight === 'on') !== useExplore.getState().scheme.weight) {
    explore.setScheme({ weight: weight === 'on' });
  }
  if (module === undefined && file === undefined) return;

  const target: Target = { ...(module === undefined ? {} : { module }), ...(file ? { file } : {}) };
  const { mode: now } = useExplore.getState();
  const { project } = now === 'design' ? useDraft.getState() : useReview.getState();
  // Another mode clears the selection when it appears, so its target waits for that.
  if (isOtherMode || !project) pending = { target, until: Infinity };
  else pending = show(project, target) ? null : { target, until: Date.now() + PATIENCE };
}

/** Takes the module or the file out of the address: a person will soon choose another one. */
export function readTarget(): void {
  const params = new URLSearchParams(location.search);
  const [module, file] = [params.get('module'), params.get('file')];
  if (module === null && file === null) return;
  pending = {
    target: { ...(module === null ? {} : { module }), ...(file === null ? {} : { file }) },
    until: Infinity,
  };
  params.delete('module');
  params.delete('file');
  history.replaceState(null, '', `${location.pathname}?${params}${location.hash}`);
}

/** Follows what is asked from outside, by `archview show` or by an agent. */
export const followRequests = (): (() => void) =>
  listen('screen', (data) => applyView(JSON.parse(data) as ScreenView));
