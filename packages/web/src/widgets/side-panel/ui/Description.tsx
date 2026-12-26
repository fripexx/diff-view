import type { ProjectModule } from '@/entities/review';

const SOURCES = {
  readme: 'З README',
  nested: 'З єдиного README всередині',
  draft: 'З чернетки',
} as const;

/** The text comes from files of the project, so it is only ever shown as text. */
export function Description({
  of: { description, oldDescription },
}: {
  of: Pick<ProjectModule, 'description' | 'oldDescription'>;
}) {
  if (description === undefined) return null;
  return (
    <>
      <h2>Опис</h2>
      {description === null ? (
        <p className="soft">README немає</p>
      ) : (
        <>
          <p>{description.text}</p>
          <p className="soft">
            {SOURCES[description.source]}
            {description.path !== undefined && (
              <>
                {': '}
                <code>{description.path}</code>
              </>
            )}
          </p>
        </>
      )}
      {oldDescription !== undefined && (
        <p className="soft">
          Гілка змінила опис. {oldDescription === null ? 'Раніше його не було.' : `Було: ${oldDescription.text}`}
        </p>
      )}
    </>
  );
}
