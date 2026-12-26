import {
  canEnter,
  StatusMark,
  usersOf,
  type ElementLink,
  type Project,
  type ProjectElement,
} from '@/entities/review';
import { explore, useExplore } from '@/features/explore';
import { inImports, signed } from '@/shared/lib';
import { Row } from '@/shared/ui';
import { openFile, openModule } from '../model/navigate';
import { DeadNote } from './DeadEnds';
import { Description } from './Description';
import { ProblemList } from './Problems';

function describe({ status, before, after, movedFrom, kind }: ProjectElement): string {
  const delta = `${signed(after - before)} рядків`;
  const isFolder = kind === 'folder';
  switch (status) {
    case 'added':
      return `${isFolder ? 'Нова директорія' : 'Новий файл'}, ${delta}`;
    case 'removed':
      return `${isFolder ? 'Директорію' : 'Файл'} видалено, ${delta}`;
    case 'changed':
      return `Змінено, ${after === before ? 'рядків стільки ж' : delta}`;
    case 'moved':
      return `Ймовірно, переміщено з ${movedFrom}`;
    default:
      return 'Без змін у цій гілці';
  }
}

interface LinksProps {
  project: Project;
  links: ElementLink[];
  end: 'from' | 'to';
}

function Links({ project, links, end }: LinksProps) {
  if (links.length === 0) return <p className="soft">Немає</p>;
  return (
    <div className="box">
      {links.map((link) => {
        const element = project.elements.get(link[end]);
        const name = element?.short ?? project.modules.get(link[end])?.short;
        return (
          <Row
            key={link.id}
            icon={
              <StatusMark
                status={link.problems.length > 0 ? 'bad' : link.status}
                otherwise={element?.kind === 'file' ? 'file' : 'module'}
              />
            }
            extra={
              link.status === 'removed' ? 'прибрано' : inImports(Math.max(link.before, link.after))
            }
            {...(link.names.length > 0 ? { title: link.names.join(', ') } : {})}
            onClick={() =>
              element ? explore.select(element.id) : openModule(project, link[end])
            }
          >
            {name}
          </Row>
        );
      })}
    </div>
  );
}

/** A component, a service or a file of the shared layer: who uses it and what it is made of. */
export function ElementCard({ project, element }: { project: Project; element: ProjectElement }) {
  const isDesign = useExplore((state) => state.mode === 'design');
  const { id, short, status, kind } = element;
  const isHere = useExplore(({ place }) => place.kind === 'module' && place.id === id);
  const incoming = project.elementLinks.filter((link) => link.to === id);
  const outgoing = project.elementLinks.filter((link) => link.from === id);
  const problems = [...new Set([...incoming, ...outgoing].flatMap((link) => link.problems))];
  const files = element.files.flatMap((file) => project.files.get(file) ?? []);
  return (
    <>
      <h1 className="mono">{short}</h1>
      {!(isDesign && status === null) && (
        <p className={status === null ? 'soft' : `t-${status}`}>{describe(element)}</p>
      )}
      <DeadNote project={project} id={id} />
      <Description of={element} />
      {!isHere && canEnter(project, id) && (
        <button className="go" onClick={() => explore.goTo({ kind: 'module', id })}>
          Зайти всередину
        </button>
      )}
      {problems.length > 0 && (
        <>
          <h2>Порушення</h2>
          <ProblemList project={project} problems={problems} />
        </>
      )}
      <h2>Його використовують модулів: {usersOf(project, id).length}</h2>
      <Links project={project} links={incoming} end="from" />
      <h2>Залежить від</h2>
      <Links project={project} links={outgoing} end="to" />
      <h2>{kind === 'folder' ? 'Файли директорії' : 'Файл'}</h2>
      <div className="box">
        {files.map((file) => (
          <Row
            key={file.id}
            icon={<StatusMark status={file.status} otherwise="file" />}
            onClick={() =>
              openFile(project, file.id, file.status === null ? { tab: 'code' } : {})
            }
          >
            {file.name}
          </Row>
        ))}
      </div>
    </>
  );
}
