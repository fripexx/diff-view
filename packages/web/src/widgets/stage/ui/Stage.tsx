import type { Project } from '@/entities/review';
import { LinkHint } from '@/features/edit-draft';
import { useExplore } from '@/features/explore';
import { lazy, Suspense } from 'react';
import { TimeBar } from './TimeBar';
import { Toolbar } from './Toolbar';
import { TreeView } from './TreeView';

interface StageProps {
  project: Project | null;
  isLoading: boolean;
  error: string | null;
}

/** Its library is loaded only when somebody opens the scheme. */
const SchemeView = lazy(() => import('./scheme/SchemeView'));

/** The place for a view, with everything that is the same for all of them. */
export function Stage({ project, isLoading, error }: StageProps) {
  const isDesign = useExplore((state) => state.mode === 'design');
  const isScheme = useExplore((state) => state.view === 'scheme');
  return (
    <main>
      <Toolbar />
      <div id="stage" aria-label="Архітектура проєкту">
        {isScheme ? (
          <Suspense fallback={<p id="fail">Відкриваю схему…</p>}>
            <SchemeView project={project} />
          </Suspense>
        ) : (
          <TreeView project={project} />
        )}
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
        {isScheme && !isDesign && project !== null && !isLoading && error === null && (
          <div id="hint" role="status">
            Зміни гілки на схемі ще не позначені. Їх видно у 3D і на панелі.
          </div>
        )}
        {isDesign && <LinkHint />}
      </div>
      {!isDesign && <TimeBar />}
    </main>
  );
}
