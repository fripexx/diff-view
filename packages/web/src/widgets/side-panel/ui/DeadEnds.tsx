import type { CSSProperties } from 'react';
import {
  DEAD_TITLES,
  type DeadEnd,
  type DeadLevel,
  type Project,
  type ProjectLayer,
} from '@/entities/review';
import { explore, useExplore } from '@/features/explore';
import { classNames } from '@/shared/lib';
import { Icon, Row } from '@/shared/ui';

const LEVELS: readonly DeadLevel[] = [3, 2, 1];

function Swatch({ level, isMaybe = false }: { level: DeadLevel; isMaybe?: boolean }) {
  const style = { '--k': `var(--heat-${level})` } as CSSProperties;
  return <span className={classNames('k heat', isMaybe && 'maybe')} style={style} />;
}

function DeadList({ items }: { items: readonly DeadEnd[] }) {
  return (
    <div className="box">
      {items.map(({ id, short, level, isMaybe, tag, reasons, origin }) => (
        <Row
          key={id}
          icon={<Swatch level={level} isMaybe={isMaybe} />}
          extra={tag && <span className="chip">{tag.title}</span>}
          note={[...reasons, origin].filter(Boolean).join(' ')}
          onClick={() => explore.select(id)}
        >
          {short}
        </Row>
      ))}
    </div>
  );
}

const SOURCES = {
  layer: 'верхній шар',
  'expo-router': 'маршрути Expo Router',
  'package.json': 'з package.json',
  'index.html': 'з index.html',
  entries: 'з architecture.yaml',
} as const;

/** Nothing is highlighted then: a guess would call the whole application dead. */
function NoEntry({ project }: { project: Project }) {
  const root = project.data.review.diff.head.project.sourceRoot;
  const prefix = root === null || root === '.' ? '' : `${root}/`;
  const top = project.data.layers[0] ?? 'app';
  return (
    <>
      <h1>Не знайдено точку входу</h1>
      <p>
        Без неї не можна сказати, до якого коду доходить застосунок, тому на схемі нічого не
        підсвічено.
      </p>
      <h2>Де шукали</h2>
      <div className="dn">
        <p>
          <code>{prefix + top}</code>, верхній шар
        </p>
        <p>
          <code>src/app</code> або <code>app</code>, маршрути Expo Router
        </p>
        <p>
          <code>main</code>, <code>exports</code> і <code>bin</code> у <code>package.json</code>
        </p>
        <p>
          скрипти в <code>index.html</code>
        </p>
      </div>
      <h2>Як виправити</h2>
      <p>
        Вкажіть файли або папки, з яких стартує застосунок, у <code>architecture.yaml</code>:
      </p>
      <pre className="ent">{`entries:\n  - ${prefix}start.tsx`}</pre>
    </>
  );
}

function Untraced({ project }: { project: Project }) {
  const { untraced } = project.dead;
  if (untraced.length === 0) return null;
  return (
    <>
      <h2>Не вдалося простежити: {untraced.length}</h2>
      <p className="soft">
        Ці імпорти ведуть невідомо куди: файл не знайдено, або його імʼя відоме лише під час
        роботи. Він може бути серед тупиків.
      </p>
      <div className="dn">
        {untraced.map(({ path, line, text }) => (
          <p key={`${path}:${line}`} className="mono">
            {path}:{line} {text}
          </p>
        ))}
      </div>
    </>
  );
}

/** Code that the application never reaches: only told, nothing here removes it. */
export function DeadEndsTab({ project, layer }: { project: Project; layer: ProjectLayer | null }) {
  const band = useExplore((state) => state.band);
  const { dead, modules, elements } = project;
  if (dead.entries.length === 0) return <NoEntry project={project} />;

  const isHere = (module: string | undefined): boolean =>
    layer === null || modules.get(module ?? '')?.layer === layer.id;
  const items = dead.items.filter((item) => isHere(item.module));
  const shown = items.filter((item) => band === null || item.level === band);
  const added = shown.filter((item) => item.isNew);
  const old = shown.filter((item) => !item.isNew);
  const typesOnly = [...dead.typesOnly].flatMap((id) => {
    const place = elements.get(id) ?? modules.get(id);
    const module = elements.get(id)?.module ?? id;
    return place && isHere(module) ? [place] : [];
  });
  const starts = dead.entries.map(({ source, path }) => `${path} (${SOURCES[source]})`);
  return (
    <>
      {items.length === 0 ? (
        <>
          <h1>Тупиків немає</h1>
          <p>
            <Icon name="check-circle-fill" className="i-added" /> Весь код{' '}
            {layer ? `шару ${layer.name}` : 'застосунку'} доходить до app.
          </p>
        </>
      ) : (
        <>
          <h1>Тупики</h1>
          <p className="soft">
            Код, до якого не можна дійти від app. Користувач його не бачить.
          </p>
          <div className="box">
            {LEVELS.map((level) => {
              const count = items.filter((item) => item.level === level).length;
              return (
                <button
                  key={level}
                  className="row lv"
                  aria-pressed={band === level}
                  disabled={count === 0 && band !== level}
                  onClick={() => explore.setBand(level)}
                >
                  <Swatch level={level} />
                  <span>{DEAD_TITLES[level]}</span>
                  <em />
                  <em>{count}</em>
                </button>
              );
            })}
          </div>
          {dead.untraced.length > 0 && (
            <p className="note">
              Частину імпортів не вдалося простежити, тому список може бути неточним. Вони нижче.
            </p>
          )}
          <h2>Додала ця гілка: {added.length}</h2>
          {added.length > 0 ? (
            <DeadList items={added} />
          ) : (
            <p className="soft">Нових тупиків немає.</p>
          )}
          <h2>Були раніше: {old.length}</h2>
          {old.length > 0 ? <DeadList items={old} /> : <p className="soft">Немає</p>}
        </>
      )}
      {layer === null && dead.resolved.length > 0 && (
        <>
          <h2>Прибрала ця гілка: {dead.resolved.length}</h2>
          <p className="soft">Це були тупики. Тепер цей код використовують або його видалено.</p>
          <div className="dn">
            {dead.resolved.map((name) => (
              <p key={name} className="mono">
                {name}
              </p>
            ))}
          </div>
        </>
      )}
      {typesOnly.length > 0 && (
        <>
          <h2>Лише типи: {typesOnly.length}</h2>
          <p className="soft">
            Не тупики, але звідти беруть тільки типи: після збірки від цього нічого не лишається.
          </p>
          <div className="box">
            {typesOnly.map(({ id, short }) => (
              <Row
                key={id}
                icon={<span className="k" />}
                extra={<span className="chip">Лише типи</span>}
                onClick={() => explore.select(id)}
              >
                {short}
              </Row>
            ))}
          </div>
        </>
      )}
      <Untraced project={project} />
      <p className="note">Шлях починається тут: {starts.join(', ')}.</p>
    </>
  );
}

/** On the card of a module or an element: why it is a dead end, or that it is not one. */
export function DeadNote({ project, id }: { project: Project; id: string }) {
  const isOn = useExplore((state) => state.lens === 'dead');
  const { dead } = project;
  const status = (project.elements.get(id) ?? project.modules.get(id))?.status;
  if (!isOn || dead.entries.length === 0 || status === 'removed') return null;
  const items = dead.of(id);
  if (items.length === 0) {
    const isTypes = dead.typesOnly.has(id);
    return (
      <div className="dn">
        <b>{isTypes ? 'Доходить до app, але лише типами' : 'Доходить до app'}</b>
        <p>
          {isTypes
            ? 'Звідси беруть тільки типи: після збірки від цього нічого не лишається.'
            : 'Користувач може побачити цей код.'}
        </p>
      </div>
    );
  }
  return (
    <div className="dn">
      {items.map((item) => {
        const { level, isMaybe, tag, short, users, reasons, origin } = item;
        const title = tag?.title ?? DEAD_TITLES[level];
        return (
          <div key={item.id}>
            <b>
              <Swatch level={level} isMaybe={isMaybe} />
              {item.id === id ? title : `${short}: ${title.toLowerCase()}`}
            </b>
            <p>{[...reasons, origin].filter(Boolean).join(' ')}</p>
            {level < 3 && (
              <p className="chain">
                app <i /> {level === 1 && `${users[0]} → `}
                {short}
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
}
