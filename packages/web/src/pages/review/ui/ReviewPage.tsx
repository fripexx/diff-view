import { useEffect, type CSSProperties } from 'react';
import { explore, useExplore } from '@/features/explore';
import { openFromAddress, useReview } from '@/features/open-review';
import { usePanelSize } from '@/features/resize-panel';
import { classNames } from '@/shared/lib';
import { SidePanel } from '@/widgets/side-panel';
import { TopBar } from '@/widgets/top-bar';
import { TreeStage } from '@/widgets/tree-stage';

export function ReviewPage() {
  const isPanelOpen = useExplore((state) => state.isPanelOpen);
  const { size, isNarrow } = usePanelSize();
  const project = useReview((state) => state.project);

  useEffect(() => {
    explore.follow();
    void openFromAddress();
    const onPopState = (): void => {
      const { base, head } = useReview.getState();
      const params = new URLSearchParams(location.search);
      const isSame = (params.get('base') ?? base) === base && (params.get('head') ?? head) === head;
      if (!isSame) void openFromAddress();
    };
    addEventListener('hashchange', explore.follow);
    addEventListener('popstate', onPopState);
    return () => {
      removeEventListener('hashchange', explore.follow);
      removeEventListener('popstate', onPopState);
    };
  }, []);

  useEffect(() => {
    if (!project) return;
    document.title = `${project.data.head} · ${project.name}`;
    // The opened level may be missing in other branches.
    const { place } = useExplore.getState();
    const isKnown =
      place.kind === 'application' ||
      project.modules.has(place.id) ||
      project.layers.some((layer) => layer.id === place.id);
    if (!isKnown) explore.goTo({ kind: 'application' });
    else useExplore.setState({ selected: null, isPeeking: false, file: null, time: 1 });
  }, [project]);

  const style = { [isNarrow ? '--tall' : '--side']: `${size}px` } as CSSProperties;
  return (
    <div id="screen" className={classNames(!isPanelOpen && 'wide')} style={style}>
      <TopBar />
      <TreeStage />
      <SidePanel />
    </div>
  );
}
