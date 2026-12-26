import type { CSSProperties, ReactNode } from 'react';
import {
  STATUS_WORDS,
  StatusMark,
  type Project,
  type ProjectFile,
  type ProjectModule,
} from '@/entities/review';
import { explore, useExplore } from '@/features/explore';
import { classNames, signed } from '@/shared/lib';
import type { Status } from '@/shared/scene';
import { Icon } from '@/shared/ui';
import { openFile } from '../model/navigate';

interface LineProps {
  depth: number;
  name: string;
  status: Status | null;
  /** Change of size. */
  delta?: number;
  note?: string;
  isMarked?: boolean;
  /** Undefined for files. */
  isOpen?: boolean;
  action?: ReactNode;
  onClick: () => void;
}

function Line({ depth, name, status, delta = 0, note, isOpen, onClick, ...rest }: LineProps) {
  const isFolder = isOpen !== undefined;
  return (
    <div
      className={classNames('tn', rest.isMarked && 'on')}
      style={{ '--d': depth } as CSSProperties}
    >
      <button className="tr" aria-expanded={isOpen} onClick={onClick}>
        {isFolder ? <Icon name="chevron-right" /> : <span />}
        <Icon
          name={isFolder ? 'file-directory-fill' : 'file'}
          className={isFolder ? 'dir' : 'i-'}
        />
        <code title={name}>{name}</code>
        <em className={classNames(delta > 0 && 't-added')}>
          {note ?? (delta === 0 ? '' : signed(delta))}
        </em>
        <span title={status === null ? undefined : STATUS_WORDS[status]}>
          <StatusMark status={status} />
        </span>
      </button>
      {rest.action}
    </div>
  );
}

/** The state of a folder: the one that all its files share, or just changed. */
function commonStatus(files: ProjectFile[]): Status | null {
  const statuses = new Set(files.map((file) => file.status));
  if (statuses.size === 1) return files[0]?.status ?? null;
  return 'changed';
}

const deltaOf = ({ status, before, after }: ProjectFile | ProjectModule): number =>
  status === null || status === 'moved' ? 0 : after - before;

interface FilesProps {
  project: Project;
  files: ProjectFile[];
  /** Part of `inner` that the parents have shown. */
  folder?: string;
  depth: number;
  /** Folders with the same name in different places open separately. */
  scope: string;
}

/** Folders first, then files, as in a file manager. */
export function FileTree({ project, files, folder = '', depth, scope }: FilesProps) {
  const openFolders = useExplore((state) => state.openFolders);
  const current = useExplore((state) => state.file?.id ?? null);
  const own = files.filter((file) => file.inner.startsWith(folder));
  const rest = (file: ProjectFile): string => file.inner.slice(folder.length);
  const folders = [
    ...new Set(own.filter((file) => rest(file).includes('/')).map((file) => rest(file).split('/')[0])),
  ].sort();
  return (
    <>
      {folders.map((name) => {
        const path = `${folder}${name}/`;
        const key = `${scope}:${path}`;
        const isOpen = openFolders.has(key);
        return (
          <div key={path}>
            <Line
              depth={depth}
              name={name ?? ''}
              status={commonStatus(own.filter((file) => file.inner.startsWith(path)))}
              isOpen={isOpen}
              onClick={() => explore.toggleFolder(key, null)}
            />
            {isOpen && <FileTree {...{ project, files, scope }} folder={path} depth={depth + 1} />}
          </div>
        );
      })}
      {own
        .filter((file) => !rest(file).includes('/'))
        .sort((a, b) => (a.name < b.name ? -1 : 1))
        .map((file) => (
          <Line
            key={file.id}
            depth={depth}
            name={file.name}
            status={file.status}
            delta={deltaOf(file)}
            isMarked={file.id === current}
            onClick={() => openFile(project, file.id, file.status === null ? { tab: 'code' } : {})}
          />
        ))}
    </>
  );
}

export function Directories({ project }: { project: Project }) {
  const { openFolders, selected, isPeeking, file } = useExplore();

  const renderModule = (module: ProjectModule, depth: number): ReactNode => {
    const isOpen = openFolders.has(module.id);
    return (
      <div key={module.id}>
        <Line
          depth={depth}
          name={module.name}
          status={module.status}
          delta={deltaOf(module)}
          isOpen={isOpen}
          isMarked={file === null && isPeeking && selected === module.id}
          onClick={() => explore.toggleFolder(module.id, module.id)}
          action={
            isOpen && (
              <button
                className="btn"
                aria-label={`Деталі ${module.name}`}
                onClick={() => explore.select(module.id)}
              >
                Деталі
              </button>
            )
          }
        />
        {isOpen && (
          <FileTree
            project={project}
            files={[...project.files.values()].filter((item) => item.module === module.id)}
            depth={depth + 1}
            scope={module.id}
          />
        )}
      </div>
    );
  };

  return (
    <div className="dirs">
      {project.layers.map((layer) => {
        const [only] = layer.modules;
        if (only?.id === layer.id && layer.modules.length === 1) return renderModule(only, 0);
        const changed = layer.modules.filter((module) => module.status !== null).length;
        const isOpen = openFolders.has(layer.id);
        return (
          <div key={layer.id}>
            <Line
              depth={0}
              name={layer.name}
              status={null}
              note={changed > 0 && !isOpen ? `${changed} зі змінами` : ''}
              isOpen={isOpen}
              onClick={() => explore.toggleFolder(layer.id, null)}
              action={
                isOpen && (
                  <button
                    className="btn"
                    aria-label={`Показати в дереві лише шар ${layer.name}`}
                    onClick={() => explore.goTo({ kind: 'layer', id: layer.id })}
                  >
                    Лише цей шар
                  </button>
                )
              }
            />
            {isOpen && layer.modules.map((module) => renderModule(module, 1))}
          </div>
        );
      })}
      {project.outside.length > 0 && (
        <>
          <Line
            depth={0}
            name="Поза шарами"
            status={null}
            isOpen={openFolders.has('outside')}
            onClick={() => explore.toggleFolder('outside', null)}
          />
          {openFolders.has('outside') && (
            <FileTree project={project} files={project.outside} depth={1} scope="outside" />
          )}
        </>
      )}
    </div>
  );
}
