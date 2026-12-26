import { useEffect, useRef } from 'react';
import type { Project } from '@/entities/review';
import { LinkHint } from '@/features/edit-draft';
import { explore, useExplore } from '@/features/explore';
import type { SceneHandle } from '@/shared/scene';
import { Icon } from '@/shared/ui';
import { useScene } from '../model/useScene';
import { TimeBar } from './TimeBar';
import { Toolbar } from './Toolbar';

interface GoToButtonProps {
  project: Project | null;
  getScene: () => SceneHandle | null;
}

function GoToButton({ project, getScene }: GoToButtonProps) {
  const offer = useExplore((state) => state.offer);
  const place = useExplore((state) => state.place);
  const button = useRef<HTMLButtonElement>(null);

  // React listens to wheels passively, and this one has to stop the page from scrolling.
  useEffect(() => {
    const element = button.current;
    const onWheel = (event: WheelEvent): void => getScene()?.wheel(event);
    element?.addEventListener('wheel', onWheel, { passive: false });
    return () => element?.removeEventListener('wheel', onWheel);
  });

  if (!offer || (offer.kind === 'up' && place.kind === 'application')) return null;
  const name =
    offer.kind === 'up'
      ? ''
      : (project?.modules.get(offer.id)?.name ?? project?.files.get(offer.id)?.name ?? '');
  const title = {
    up: 'Перейти до всього застосунку',
    enter: `Перейти в модуль ${name}`,
    open: `Відкрити файл ${name}`,
  }[offer.kind];
  const go = (): void => {
    getScene()?.hold();
    if (offer.kind === 'up') explore.up();
    else if (offer.kind === 'enter') explore.enter(offer.id);
    else explore.select(offer.id);
  };
  return (
    <button className="b" id="goto" ref={button} onClick={go}>
      <Icon name={offer.kind === 'up' ? 'arrow-left' : 'chevron-right'} />
      <span>{title}</span>
    </button>
  );
}

interface TreeStageProps {
  project: Project | null;
  isLoading: boolean;
  error: string | null;
}

export function TreeStage({ project, isLoading, error }: TreeStageProps) {
  const stage = useRef<HTMLDivElement>(null);
  const labels = useRef<HTMLDivElement>(null);
  const { scene, hasFailed } = useScene(stage, labels, project);
  const isDesign = useExplore((state) => state.mode === 'design');

  const showAll = (): void => {
    const { isFlat } = useExplore.getState();
    explore.setAngle(isFlat ? 'flat' : 'normal');
    scene.current?.go(isFlat ? 'flat' : 'normal');
  };
  return (
    <main>
      <Toolbar />
      <div id="stage" ref={stage} aria-label="3D-дерево архітектури">
        <div id="labels" ref={labels} />
        {hasFailed && (
          <div id="fail">
            Браузер не зміг показати 3D. Усі модулі, зміни й порушення є в панелі поруч.
          </div>
        )}
        {project === null && !hasFailed && (
          <div id="fail" role="status">
            {error ?? 'Будую дерево…'}
          </div>
        )}
        {project !== null && (isLoading || error !== null) && (
          <div id="hint" role="status">
            {error ?? 'Порівнюю гілки…'}
          </div>
        )}
        {isDesign && <LinkHint />}
        <GoToButton project={project} getScene={() => scene.current} />
        <div className="cam" role="group" aria-label="Камера">
          <button title="Наблизити" aria-label="Наблизити" onClick={() => scene.current?.zoom(0.7)}>
            <Icon name="plus" />
          </button>
          <button
            title="Віддалити"
            aria-label="Віддалити"
            onClick={() => scene.current?.zoom(1.35)}
          >
            <Icon name="dash" />
          </button>
          <button title="Показати все" aria-label="Показати все" onClick={showAll}>
            <Icon name="screen-full" />
          </button>
        </div>
      </div>
      {!isDesign && <TimeBar />}
    </main>
  );
}
