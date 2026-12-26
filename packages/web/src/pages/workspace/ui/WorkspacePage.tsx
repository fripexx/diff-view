import { useEffect, type CSSProperties } from 'react';
import { editDraft, useDraft } from '@/features/edit-draft';
import { explore, keepLook, useExplore } from '@/features/explore';
import { openFromAddress, useReview } from '@/features/open-review';
import { usePanelSize } from '@/features/resize-panel';
import { classNames } from '@/shared/lib';
import { SidePanel } from '@/widgets/side-panel';
import { Stage } from '@/widgets/stage';
import { TopBar } from '@/widgets/top-bar';
import { followRequests, readTarget, showPending } from '../model/requests';

export function WorkspacePage() {
  const mode = useExplore((state) => state.mode);
  const isPanelOpen = useExplore((state) => state.isPanelOpen);
  const { size, isNarrow } = usePanelSize();
  const review = useReview();
  const draft = useDraft();
  const isDesign = mode === 'design';
  const project = isDesign ? draft.project : review.project;
  // Later errors are shown next to what has caused them.
  const error = isDesign ? (project ? null : draft.error) : review.error;

  useEffect(() => {
    readTarget();
    explore.follow();
    const onPopState = (): void => {
      const params = new URLSearchParams(location.search);
      if ((params.get('mode') ?? 'review') !== useExplore.getState().mode) explore.followMode();
      const { base, head } = useReview.getState();
      const isSame = (params.get('base') ?? base) === base && (params.get('head') ?? head) === head;
      if (!isSame && base !== '') void openFromAddress();
      keepLook();
    };
    const stopFollowing = followRequests();
    addEventListener('hashchange', explore.follow);
    addEventListener('popstate', onPopState);
    return () => {
      stopFollowing();
      removeEventListener('hashchange', explore.follow);
      removeEventListener('popstate', onPopState);
    };
  }, []);

  // Each mode loads its data when it is opened for the first time.
  useEffect(() => {
    if (mode === 'design') return editDraft.start();
    if (useReview.getState().base === '') void openFromAddress();
    return undefined;
  }, [mode]);

  useEffect(() => {
    if (!project) return;
    const { data, name, modules, elements, files, layers } = project;
    document.title = isDesign ? `Чернетка · ${name}` : `${data.head} · ${name}`;
    // The opened level may be missing in other branches.
    const { place, selected } = useExplore.getState();
    const isKnown =
      place.kind === 'application' ||
      modules.has(place.id) ||
      elements.has(place.id) ||
      layers.some((layer) => layer.id === place.id);
    if (!isKnown) explore.goTo({ kind: 'application' });
    else if (!isDesign) {
      useExplore.setState({ selected: null, isPeeking: false, file: null, time: 1 });
    } else if (selected !== null && ![modules, elements, files].some((all) => all.has(selected))) {
      explore.select(null);
    }
    showPending(project);
  }, [project, isDesign]);

  const style = { [isNarrow ? '--tall' : '--side']: `${size}px` } as CSSProperties;
  return (
    <div id="screen" className={classNames(!isPanelOpen && 'wide')} style={style}>
      <TopBar project={project} />
      <Stage project={project} isLoading={!isDesign && review.isLoading} error={error} />
      <SidePanel project={project} error={error} />
    </div>
  );
}
