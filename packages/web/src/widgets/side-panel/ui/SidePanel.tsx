import { useEffect, useRef, type ReactNode } from 'react';
import type { Project } from '@/entities/review';
import { editDraft, useDraft } from '@/features/edit-draft';
import { explore, useExplore, type PanelTab } from '@/features/explore';
import { PanelGrip } from '@/features/resize-panel';
import { Icon, Tabs } from '@/shared/ui';
import { DeadEndsTab } from './DeadEnds';
import { Directories } from './Directories';
import { DraftPanel } from './DraftPanel';
import { ElementCard } from './ElementCard';
import { FileCard } from './FileCard';
import { LayerCard } from './LayerCard';
import { ModuleCard } from './ModuleCard';
import { PlanView } from './PlanView';
import { ProblemsTab } from './Problems';
import { SearchResults } from './SearchResults';
import { Summary } from './Summary';

function Back({ title, onClick }: { title: string; onClick: () => void }) {
  return (
    <button className="btn back" onClick={onClick}>
      <Icon name="arrow-left" />
      {title}
    </button>
  );
}

function Content({ project }: { project: Project }) {
  const { place, selected, isPeeking, file, tab, query, mode, lens } = useExplore();
  const plan = useDraft((state) => state.plan);
  const isDesign = mode === 'design';
  const layer = place.kind === 'layer' ? project.layers.find(({ id }) => id === place.id) : null;
  const inside = place.kind === 'module' ? project.elements.get(place.id) : undefined;
  const here = place.kind === 'module' ? (inside ?? project.modules.get(place.id)) : null;
  const hereTitle = here && `До ${inside ? 'елемента' : 'модуля'} ${here.name}`;

  if (query.trim() !== '') return <SearchResults project={project} query={query} />;

  const opened = project.files.get(file?.id ?? selected ?? '');
  if (opened) {
    const isFromTree = !layer && !here;
    const card = <FileCard project={project} file={opened} />;
    const back = file ? explore.closeFile : () => explore.select(null);
    if (!isFromTree) {
      return (
        <>
          <Back title={hereTitle ?? 'Назад'} onClick={back} />
          {card}
        </>
      );
    }
    return (
      <div className="split">
        <Directories project={project} />
        <div>
          <Back
            title="До директорій"
            onClick={() => {
              back();
              useExplore.setState({ tab: 'files' });
            }}
          />
          {card}
        </div>
      </div>
    );
  }

  const element = project.elements.get(selected ?? '');
  const module = project.modules.get(selected ?? '');
  if ((module && !(isPeeking && !layer && !here)) || element) {
    const tabs = { summary: isDesign ? 'До чернетки' : 'До підсумку', problems: isDesign ? 'До чернетки' : 'До порушень', dead: 'До тупиків', files: 'До директорій' };
    const title = hereTitle ? hereTitle : layer ? `До шару ${layer.name}` : tabs[tab];
    return (
      <>
        <Back title={title} onClick={() => explore.select(null)} />
        {element && <ElementCard project={project} element={element} />}
        {module && <ModuleCard project={project} module={module} />}
      </>
    );
  }
  if (here || layer) {
    return (
      <>
        <Back title="До всього застосунку" onClick={explore.up} />
        {inside && <ElementCard project={project} element={inside} />}
        {here && 'parts' in here && <ModuleCard project={project} module={here} />}
        {layer && lens === 'dead' && <DeadEndsTab project={project} layer={layer} />}
        {layer && lens !== 'dead' && <LayerCard project={project} layer={layer} />}
      </>
    );
  }
  if (tab === 'files') return <Directories project={project} />;
  if (isDesign) return plan ? <PlanView plan={plan} /> : <DraftPanel project={project} />;
  if (tab === 'dead') return <DeadEndsTab project={project} layer={null} />;
  return tab === 'problems' ? <ProblemsTab project={project} /> : <Summary project={project} />;
}

/** Scrolls to the top for another question, and returns to the same place on the way back. */
function useScrollMemory(key: string) {
  const element = useRef<HTMLDivElement>(null);
  const positions = useRef(new Map<string, number>());
  useEffect(() => {
    const { current } = element;
    if (!current) return undefined;
    const saved = positions.current;
    if (!key.startsWith('file:')) current.scrollTop = saved.get(key) ?? 0;
    const remember = (): void => void saved.set(key, current.scrollTop);
    current.addEventListener('scroll', remember);
    return () => current.removeEventListener('scroll', remember);
  }, [key]);
  return element;
}

interface SidePanelProps {
  project: Project | null;
  error: string | null;
}

export function SidePanel({ project, error }: SidePanelProps) {
  const { place, selected, isPeeking, file, tab, query, mode, lens } = useExplore();
  const changes = useDraft((state) => state.draft?.operations.length ?? 0);
  const field = useRef<HTMLInputElement>(null);
  const isRoot =
    query.trim() === '' && (selected === null || isPeeking) && !file && place.kind === 'application';
  const placeKey = place.kind === 'application' ? tab : place.id;
  const scroll = useScrollMemory(
    file?.id ?? (query.trim() === '' && !isRoot ? `${placeKey} ${selected}` : placeKey),
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      const isTyping = (event.target as HTMLElement).matches('input, select, textarea');
      if (event.key === '/' && !isTyping) {
        event.preventDefault();
        useExplore.setState({ isPanelOpen: true });
        field.current?.focus();
        return;
      }
      const isMenuOpen = document.querySelector(':popover-open') !== null;
      if (event.key !== 'Escape' || isMenuOpen) return;
      const state = useExplore.getState();
      if (useDraft.getState().linking !== null) editDraft.stopLinking();
      else if (state.query !== '') useExplore.setState({ query: '' });
      else if (state.file) explore.closeFile();
      else if (state.selected !== null) explore.select(null);
      else explore.up();
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);

  const active = project?.problems.filter((problem) => problem.exception === null).length ?? 0;
  const files = { id: 'files' as const, title: 'Директорії' };
  const tabs: { id: PanelTab; title: string; count?: number }[] =
    mode === 'design'
      ? [{ id: 'summary', title: 'Чернетка', count: changes }, files]
      : [
          // Four of them do not fit, so the list takes the place of the summary.
          lens === 'dead' ? { id: 'dead', title: 'Тупики' } : { id: 'summary', title: 'Підсумок' },
          { id: 'problems', title: 'Порушення', count: active },
          files,
        ];
  let content: ReactNode = null;
  if (project) content = <Content project={project} />;
  else if (error !== null) content = <p className="err">{error}</p>;

  return (
    <aside id="aside" aria-label="Панель">
      <PanelGrip />
      <div className="find">
        <Icon name="search" />
        <input
          ref={field}
          id="find"
          type="search"
          placeholder="Знайти директорію або файл"
          aria-label="Знайти директорію або файл"
          autoComplete="off"
          value={query}
          onChange={(event) => useExplore.setState({ query: event.target.value })}
        />
        <kbd aria-hidden="true">/</kbd>
      </div>
      {isRoot && (
        <div className="panel-tabs">
          <Tabs
            label="Розділи панелі"
            tabs={tabs}
            selected={mode === 'design' && tab === 'problems' ? 'summary' : tab}
            onSelect={(id) => useExplore.setState({ tab: id })}
          />
        </div>
      )}
      <div id="scroll" ref={scroll}>
        {content}
      </div>
    </aside>
  );
}
