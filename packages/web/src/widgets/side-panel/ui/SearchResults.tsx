import { explore } from '@/features/explore';
import { STATUS_WORDS, StatusMark, type Project } from '@/entities/review';
import { Row } from '@/shared/ui';
import { openFile, openModule } from '../model/navigate';

const MAX_FILES = 30;

export function SearchResults({ project, query }: { project: Project; query: string }) {
  const text = query.trim().toLowerCase();
  const modules = [...project.modules.values()].filter((module) =>
    module.short.toLowerCase().includes(text),
  );
  const elements = [...project.elements.values()].filter((element) =>
    element.short.toLowerCase().includes(text),
  );
  const files =
    text.length < 2
      ? []
      : [...project.files.values()].filter((file) => file.path.toLowerCase().includes(text));
  if (modules.length + elements.length + files.length === 0) return <h2>Нічого не знайдено</h2>;
  return (
    <>
      {modules.length > 0 && (
        <>
          <h2>Директорії: {modules.length}</h2>
          <div className="box">
            {modules.map(({ id, short, status }) => (
              <Row
                key={id}
                icon={<StatusMark status={status} otherwise="module" />}
                extra={status === null ? '' : STATUS_WORDS[status]}
                onClick={() => openModule(project, id)}
              >
                {short}
              </Row>
            ))}
          </div>
        </>
      )}
      {elements.length > 0 && (
        <>
          <h2>Елементи shared: {elements.length}</h2>
          <div className="box">
            {elements.map(({ id, short, status, kind }) => (
              <Row
                key={id}
                icon={<StatusMark status={status} otherwise={kind === 'file' ? 'file' : 'module'} />}
                extra={status === null ? '' : STATUS_WORDS[status]}
                onClick={() => explore.select(id)}
              >
                {short}
              </Row>
            ))}
          </div>
        </>
      )}
      {files.length > 0 && (
        <>
          <h2>Файли: {files.length}</h2>
          <div className="box">
            {files.slice(0, MAX_FILES).map(({ id, short, status }) => (
              <Row
                key={id}
                icon={<StatusMark status={status} otherwise="file" />}
                extra={status === null ? '' : STATUS_WORDS[status]}
                onClick={() => openFile(project, id)}
              >
                {short}
              </Row>
            ))}
          </div>
          {files.length > MAX_FILES && (
            <p className="note">Показано перші {MAX_FILES}. Уточніть запит, щоб побачити решту.</p>
          )}
        </>
      )}
    </>
  );
}
