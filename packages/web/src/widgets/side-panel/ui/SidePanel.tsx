import { useEffect, useRef, type ReactNode } from 'react';
import type { Project } from '@/entities/review';
import { explore, useExplore, type PanelTab } from '@/features/explore';
import { useReview } from '@/features/open-review';
import { PanelGrip } from '@/features/resize-panel';
import { Icon, Tabs } from '@/shared/ui';
import { Directories } from './Directories';
import { FileCard } from './FileCard';
import { LayerCard } from './LayerCard';
import { ModuleCard } from './ModuleCard';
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
  const { place, selected, isPeeking, file, tab, query } = useExplore();
  const layer = place.kind === 'layer' ? project.layers.find(({ id }) => id === place.id) : null;
  const here = place.kind === 'module' ? project.modules.get(place.id) : null;

  if (query.trim() !== '') return <SearchResults project={project} query={query} />;

  const opened = project.files.get(file?.id ?? selected ?? '');
  if (opened) {
    const isFromTree = !layer && !here;
    const card = <FileCard project={project} file={opened} />;
    const back = file ? explore.closeFile : () => explore.select(null);
    if (!isFromTree) {
      return (
        <>
          <Back title={here ? `До модуля ${here.name}` : 'Назад'} onClick={back} />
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

  const module = project.modules.get(selected ?? '');
  if (module && !(isPeeking && !layer && !here)) {
    const tabs = { summary: 'До підсумку', problems: 'До порушень', files: 'До директорій' };
    const title = here ? `До модуля ${here.name}` : layer ? `До шару ${layer.name}` : tabs[tab];
    return (
      <>
        <Back title={title} onClick={() => explore.select(null)} />
        <ModuleCard project={project} module={module} />
      </>
    );
  }
  if (here || layer) {
    return (
      <>
        <Back title="До всього застосунку" onClick={explore.up} />
        {here && <ModuleCard project={project} module={here} />}
        {layer && <LayerCard project={project} layer={layer} />}
      </>
    );
  }
  if (tab === 'problems') return <ProblemsTab project={project} />;
  return tab === 'files' ? <Directories project={project} /> : <Summary project={project} />;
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

export function SidePanel() {
  const { place, selected, isPeeking, file, tab, query } = useExplore();
  const project = useReview((state) => state.project);
  const error = useReview((state) => state.error);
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
      if (state.query !== '') useExplore.setState({ query: '' });
      else if (state.file) explore.closeFile();
      else if (state.selected !== null) explore.select(null);
      else explore.up();
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);

  const active = project?.problems.filter((problem) => problem.exception === null).length ?? 0;
  const tabs: { id: PanelTab; title: string; count?: number }[] = [
    { id: 'summary', title: 'Підсумок' },
    { id: 'problems', title: 'Порушення', count: active },
    { id: 'files', title: 'Директорії' },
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
            selected={tab}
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
