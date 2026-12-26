import { useRef } from 'react';
import type { Project } from '@/entities/review';
import { explore, useExplore } from '@/features/explore';
import { Icon } from '@/shared/ui';
import { useScene } from '../model/useScene';
import { GoToButton } from './GoToButton';

/** The tree and the floors: one scene of Three.js, which starts and ends with this component. */
export function TreeView({ project }: { project: Project | null }) {
  const stage = useRef<HTMLDivElement>(null);
  const labels = useRef<HTMLDivElement>(null);
  const { scene, hasFailed } = useScene(stage, labels, project);

  const showAll = (): void => {
    const angle = useExplore.getState().view === 'floors' ? 'flat' : 'normal';
    explore.setAngle(angle);
    scene.current?.go(angle);
  };
  return (
    <div className="tree" ref={stage}>
      <div id="labels" ref={labels} />
      {hasFailed && (
        <div id="fail">
          Браузер не зміг показати 3D. Усі модулі, зміни й порушення є в панелі поруч.
        </div>
      )}
      <GoToButton
        project={project}
        onWheel={(event) => scene.current?.wheel(event)}
        onGo={() => scene.current?.hold()}
      />
      <div className="cam" role="group" aria-label="Камера">
        <button title="Наблизити" aria-label="Наблизити" onClick={() => scene.current?.zoom(0.7)}>
          <Icon name="plus" />
        </button>
        <button title="Віддалити" aria-label="Віддалити" onClick={() => scene.current?.zoom(1.35)}>
          <Icon name="dash" />
        </button>
        <button title="Показати все" aria-label="Показати все" onClick={showAll}>
          <Icon name="screen-full" />
        </button>
      </div>
    </div>
  );
}
