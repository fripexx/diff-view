import { StatusMark, type Project, type ProjectLink, type ProjectModule } from '@/entities/review';
import { ModuleEditor } from '@/features/edit-draft';
import { explore, useExplore } from '@/features/explore';
import { classNames, inImports, number, signed } from '@/shared/lib';
import { Icon, Row, Tabs } from '@/shared/ui';
import { openModule } from '../model/navigate';
import { DeadNote } from './DeadEnds';
import { Description } from './Description';
import { FileTree } from './Directories';
import { ProblemList } from './Problems';

function describe({ status, before, after, movedFrom, similarity }: ProjectModule): string {
  const delta = `${signed(after - before)} рядків`;
  switch (status) {
    case 'added':
      return `Модуль новий, ${delta}`;
    case 'removed':
      return `Модуль видалено, ${delta}`;
    case 'changed':
      return `Модуль змінено, ${delta}`;
    case 'moved':
      return `Модуль, ймовірно, переміщено з ${movedFrom?.short}. Це здогадка: сюди перейшло ${Math.round((similarity ?? 0) * 100)}% його файлів.`;
    default:
      return 'Без змін у цій гілці';
  }
}

interface LinkListProps {
  project: Project;
  title: string;
  links: ProjectLink[];
  end: 'from' | 'to';
}

function LinkList({ project, title, links, end }: LinkListProps) {
  return (
    <>
      <h2>{title}</h2>
      {links.length === 0 && <p className="soft">Немає</p>}
      {links.length > 0 && (
        <div className="box">
          {links.map((link) => {
            const change = link.after - link.before;
            const count = inImports(Math.max(link.after, link.status === 'removed' ? link.before : 0));
            return (
              <Row
                key={link.id}
                icon={
                  <StatusMark
                    status={link.problems.length > 0 ? 'bad' : link.status}
                    otherwise="module"
                  />
                }
                extra={
                  link.status === 'removed'
                    ? 'прибрано'
                    : link.status === null && change !== 0
                      ? `${count}, ${signed(change)}`
                      : count
                }
                onClick={() => openModule(project, link[end])}
              >
                {project.modules.get(link[end])?.short}
              </Row>
            );
          })}
        </div>
      )}
    </>
  );
}

function Links({ project, module }: { project: Project; module: ProjectModule }) {
  const outgoing = project.moduleLinks.filter((link) => link.from === module.id);
  const incoming = project.moduleLinks.filter((link) => link.to === module.id);
  const problems = [...new Set([...outgoing, ...incoming].flatMap((link) => link.problems))];
  const packages = project.data.review.diff.head.externals
    .filter((item) => item.kind === 'package')
    .filter((item) => item.importedBy.some((file) => project.files.get(file)?.module === module.id));
  return (
    <>
      {problems.length > 0 && (
        <>
          <h2>Порушення</h2>
          <ProblemList project={project} problems={problems} />
        </>
      )}
      <LinkList project={project} title="Залежить від" links={outgoing} end="to" />
      <LinkList project={project} title="Його використовують" links={incoming} end="from" />
      {packages.length > 0 && (
        <>
          <h2>Зовнішні пакети</h2>
          <div className="box">
            {packages.map(({ name, declared }) => (
              <div className="op" key={name}>
                <Icon name="package" className="i-" />
                <code>{name}</code>
                <span className="soft">{declared ? '' : 'немає в package.json'}</span>
              </div>
            ))}
          </div>
        </>
      )}
    </>
  );
}

export function Sizes({ before, after }: { before: number; after: number }) {
  return before === after ? number(after) : `${number(before)} → ${number(after)}`;
}

function About({ project, module }: { project: Project; module: ProjectModule }) {
  const longest = Math.max(1, ...module.parts.map((part) => Math.max(part.before, part.after)));
  const files = [...project.files.values()].filter((file) => file.module === module.id);
  return (
    <>
      <Description of={module} />
      <h2>Частини, рядків коду</h2>
      {module.parts.map(({ id, name, before, after, status }) => (
        <div className="bar" key={id}>
          <code title={name}>{name}</code>
          <i
            className={status ?? ''}
            style={{ width: `${(Math.max(before, after) / longest) * 100}%` }}
          />
          <span className="soft">
            <Sizes before={before} after={after} />
          </span>
        </div>
      ))}
      <h2>Стан</h2>
      <dl>
        <dt>Рядків коду</dt>
        <dd>
          <Sizes before={module.before} after={module.after} />
        </dd>
        <dt>Файлів</dt>
        <dd>{files.filter((file) => file.status !== 'removed').length}</dd>
        <dt>Файлів тестів поруч</dt>
        <dd>{module.tests.files}</dd>
      </dl>
      <p className="note">
        Ризику, покриття, частоти змін і власників тут ще немає: цих даних поки ніхто не збирає.
      </p>
    </>
  );
}

function Details({ project, module }: { project: Project; module: ProjectModule }) {
  const moduleTab = useExplore((state) => state.moduleTab);
  const links = project.moduleLinks.filter(({ from, to }) => from === module.id || to === module.id);
  return (
    <>
      <Tabs
        label="Розділи модуля"
        className="ft"
        tabs={[
          { id: 'files', title: 'Файли' },
          { id: 'links', title: 'Звʼязки', count: links.length },
          { id: 'about', title: 'Про модуль' },
        ]}
        selected={moduleTab}
        onSelect={(id) => useExplore.setState({ moduleTab: id })}
      />
      {moduleTab === 'files' && (
        <div className="dirs">
          <FileTree
            project={project}
            files={[...project.files.values()].filter((file) => file.module === module.id)}
            depth={0}
            scope={module.id}
          />
        </div>
      )}
      {moduleTab === 'links' && <Links project={project} module={module} />}
      {moduleTab === 'about' && <About project={project} module={module} />}
    </>
  );
}

const describeInDraft = ({ status, before, after }: ProjectModule): string => {
  if (before + after === 0) return 'Запланований модуль. Коду ще немає, тому висота блока умовна.';
  return status === 'removed' ? 'Модуль прибрано в чернетці' : 'Модуль уже є в проєкті';
};

export function ModuleCard({ project, module }: { project: Project; module: ProjectModule }) {
  const isDesign = useExplore((state) => state.mode === 'design');
  const isHere = useExplore(
    ({ place }) => place.kind === 'module' && place.id === module.id,
  );
  const hasCode = module.before + module.after > 0;
  return (
    <>
      <h1 className="mono">{module.short}</h1>
      <p className={classNames(module.status === null ? 'soft' : `t-${module.status}`)}>
        {isDesign ? describeInDraft(module) : describe(module)}
      </p>
      <DeadNote project={project} id={module.id} />
      {isDesign && <ModuleEditor project={project} module={module} />}
      {!isHere && hasCode && (
        <button className="go" onClick={() => explore.enter(module.id)}>
          Зайти всередину
        </button>
      )}
      {(hasCode || !isDesign) && <Details project={project} module={module} />}
    </>
  );
}
