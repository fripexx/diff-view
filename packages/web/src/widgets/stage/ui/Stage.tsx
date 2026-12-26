import type { Project } from '@/entities/review';
import { LinkHint } from '@/features/edit-draft';
import { useExplore } from '@/features/explore';
import { TimeBar } from './TimeBar';
import { Toolbar } from './Toolbar';
import { TreeView } from './TreeView';

interface StageProps {
  project: Project | null;
  isLoading: boolean;
  error: string | null;
}

/** The place for a view, with everything that is the same for all of them. */
export function Stage({ project, isLoading, error }: StageProps) {
  const isDesign = useExplore((state) => state.mode === 'design');
  const notice = useExplore((state) => state.notice);
  return (
    <main>
      <Toolbar />
      <div id="stage" aria-label="Архітектура проєкту">
        <TreeView project={project} />
        {project === null && (
          <div id="fail" role="status">
            {error ?? 'Читаю проєкт…'}
          </div>
        )}
        {project !== null && (isLoading || error !== null) && (
          <div id="hint" role="status">
            {error ?? 'Порівнюю гілки…'}
          </div>
        )}
        {project !== null && !isLoading && error === null && notice !== null && (
          <div id="hint" role="status">
            {notice}
            <button className="btn" onClick={() => useExplore.setState({ notice: null })}>
              Закрити
            </button>
          </div>
        )}
        {isDesign && <LinkHint />}
      </div>
      {!isDesign && <TimeBar />}
    </main>
  );
}
