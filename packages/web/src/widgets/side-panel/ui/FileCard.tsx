import type { FileData } from '@archview/server';
import { useEffect, useMemo, useState } from 'react';
import { fetchFile, type Project, type ProjectFile, isFileOf } from '@/entities/review';
import { StatusMark } from '@/entities/review';
import { explore, useExplore } from '@/features/explore';
import { inImports, signed } from '@/shared/lib';
import { Row, Tabs } from '@/shared/ui';
import { openFile } from '../model/navigate';
import { CodeView } from './CodeView';
import { Sizes } from './ModuleCard';
import { ProblemList } from './Problems';

function describe({ status, before, after, oldPath, similarity }: ProjectFile): string {
  const delta = `${signed(after - before)} рядків`;
  switch (status) {
    case 'added':
      return `Файл новий, ${delta}`;
    case 'removed':
      return `Файл видалено, ${delta}`;
    case 'changed':
      return `Файл змінено, ${after === before ? 'рядків стільки ж' : delta}`;
    case 'moved':
      return `Файл, ймовірно, переміщено з ${oldPath}. Код збігається на ${Math.round((similarity ?? 0) * 100)}%.`;
    default:
      return 'Без змін у цій гілці';
  }
}

function FileCode({ project, file, isDiff }: { project: Project; file: ProjectFile; isDiff: boolean }) {
  const [data, setData] = useState<FileData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const review = project.data.id;
  useEffect(() => {
    let isCurrent = true;
    fetchFile(review, file.path).then(
      (next) => isCurrent && setData(next),
      (reason: Error) => isCurrent && setError(reason.message),
    );
    return () => {
      isCurrent = false;
    };
  }, [review, file.path]);

  const forbidden = useMemo(
    () =>
      new Set(
        project.fileLinks
          .filter((link) => link.from === file.id && link.problems.length > 0)
          .map((link) => link.to.replace(/^file:/, '')),
      ),
    [project, file.id],
  );
  if (error !== null) return <p className="err">{error}</p>;
  if (data === null) return <p className="soft">Читаю файл…</p>;
  return (
    <CodeView
      data={data}
      isDiff={isDiff}
      forbidden={forbidden}
      onOpen={(path) => {
        const id = `file:${path}`;
        return project.files.has(id) ? () => openFile(project, id, { tab: 'code' }) : null;
      }}
    />
  );
}

function FileInfo({ project, file }: { project: Project; file: ProjectFile }) {
  const { place } = useExplore();
  const links = project.fileLinks.filter(({ from, to }) => from === file.id || to === file.id);
  const problems = [...new Set(links.flatMap((link) => link.problems))];
  const isInTree = place.kind === 'module' && isFileOf(project, place.id, file);
  const lists = [
    ['Залежить від', 'to', links.filter((link) => link.from === file.id)],
    ['Його використовують', 'from', links.filter((link) => link.to === file.id)],
  ] as const;
  return (
    <>
      {!isInTree && file.module !== null && (
        <button
          className="go"
          onClick={() =>
            file.module !== null && explore.goTo({ kind: 'module', id: file.module }, file.id)
          }
        >
          Показати файл у модулі
        </button>
      )}
      <h2>Стан</h2>
      <dl>
        <dt>Рядків коду</dt>
        <dd>
          <Sizes before={file.before} after={file.after} />
        </dd>
      </dl>
      {problems.length > 0 && (
        <>
          <h2>Порушення</h2>
          <ProblemList project={project} problems={problems} />
        </>
      )}
      {lists.map(([title, end, items]) => (
        <section key={title}>
          <h2>{title}</h2>
          {items.length === 0 && <p className="soft">Немає</p>}
          {items.length > 0 && (
            <div className="box">
              {items.map((link) => (
                <Row
                  key={link.id}
                  icon={
                    <StatusMark
                      status={link.problems.length > 0 ? 'bad' : link.status}
                      otherwise="file"
                    />
                  }
                  extra={
                    link.status === 'removed' ? 'прибрано' : inImports(Math.max(link.after, 1))
                  }
                  onClick={() => openFile(project, link[end])}
                >
                  {project.files.get(link[end])?.short}
                </Row>
              ))}
            </div>
          )}
        </section>
      ))}
    </>
  );
}

export function FileCard({ project, file }: { project: Project; file: ProjectFile }) {
  const chosen = useExplore((state) => state.fileTab);
  const hasDiff = file.status !== null && (file.status !== 'moved' || file.contentChanged);
  const tab = chosen === 'diff' && !hasDiff ? 'code' : chosen;
  return (
    <>
      <h1 className="mono">{file.short}</h1>
      <p className={file.status === null ? 'soft' : `t-${file.status}`}>{describe(file)}</p>
      <Tabs
        label="Розділи файлу"
        className="ft"
        tabs={[
          { id: 'code', title: 'Код' },
          ...(hasDiff ? [{ id: 'diff' as const, title: 'Зміни' }] : []),
          { id: 'info', title: 'Про файл' },
        ]}
        selected={tab}
        onSelect={(id) => useExplore.setState({ fileTab: id })}
      />
      {tab === 'info' ? (
        <FileInfo project={project} file={file} />
      ) : (
        <FileCode key={file.id} project={project} file={file} isDiff={tab === 'diff'} />
      )}
    </>
  );
}
