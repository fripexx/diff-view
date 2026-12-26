import { editDraft, UndoButtons, useDraft } from '@/features/edit-draft';
import { explore, useExplore, type View } from '@/features/explore';
import { classNames } from '@/shared/lib';
import type { SceneState, ViewAngle } from '@/shared/scene';
import { Icon, Popover, Segmented } from '@/shared/ui';
import { Legend } from './Legend';

interface Lens {
  id: SceneState['lens'] | null;
  title: string;
  about: string;
}

/** Lenses without an id wait for data that nothing collects yet. */
const LENSES: Lens[] = [
  { id: 'diff', title: 'Зміни', about: 'Що гілка додала, змінила і прибрала' },
  { id: 'rules', title: 'Порушення', about: 'Лише звʼязки, які порушують правила' },
  { id: null, title: 'Ризик', about: 'Ще немає даних: потрібні історія й покриття' },
  { id: null, title: 'Тести', about: 'Ще немає даних про покриття' },
  { id: null, title: 'Частота змін', about: 'Ще немає даних з історії git' },
  { id: null, title: 'Власники', about: 'Ще немає даних: потрібен CODEOWNERS' },
];

const ANGLES: { id: ViewAngle; title: string }[] = [
  { id: 'normal', title: 'Звичайний' },
  { id: 'front', title: 'Фасад' },
  { id: 'top', title: 'Згори' },
];

const VIEWS: { id: View; title: string }[] = [
  { id: 'tree', title: '3D' },
  { id: 'floors', title: 'Поверхи' },
];

function LensMenu() {
  const lens = useExplore((state) => state.lens);
  return (
    <Popover
      label="Підсвітка"
      trigger={(props) => (
        <button {...props} className="b keep">
          <Icon name="paintbrush" />
          <span>
            <span className="soft tx">Підсвітка: </span>
            {LENSES.find((item) => item.id === lens)?.title}
          </span>
          <Icon name="triangle-down" />
        </button>
      )}
    >
      {(close) => (
        <div className="menu">
          {LENSES.map(({ id, title, about }) => (
            <button
              key={title}
              role="menuitemradio"
              aria-checked={id === lens}
              disabled={id === null}
              onClick={() => {
                close();
                if (id !== null) explore.setLens(id);
              }}
            >
              <Icon name="check" />
              <span>{title}</span>
              <small>{about}</small>
            </button>
          ))}
        </div>
      )}
    </Popover>
  );
}

function Gap({ id, title, min }: { id: 'spread' | 'rise'; title: string; min: number }) {
  const value = useExplore((state) => state[id]);
  const percent = Math.round(value * 100);
  const settle = (): void => {
    const { angle } = useExplore.getState();
    // The camera adapts only when the slider is let go.
    useExplore.setState({ angle: null });
    useExplore.setState({ angle: angle ?? 'normal' });
  };
  return (
    <>
      <label htmlFor={id}>
        {title}
        <output>{percent}%</output>
      </label>
      <input
        id={id}
        type="range"
        min={min}
        max={250}
        step={5}
        value={percent}
        onChange={(event) => explore.setGaps({ [id]: Number(event.target.value) / 100 })}
        onPointerUp={settle}
        onKeyUp={settle}
      />
    </>
  );
}

function ViewMenu() {
  const { angle, view, allLinks, spread, rise } = useExplore();
  return (
    <Popover
      label="Налаштування вигляду"
      trigger={(props) => (
        <button {...props} className="b" title="Налаштування вигляду" aria-label="Вигляд">
          <Icon name="gear" />
          <span className="tx">Вигляд</span>
        </button>
      )}
    >
      {() => (
        <>
          <h3>Ракурс 3D</h3>
          <div className="pad">
            <Segmented
              label="Ракурс"
              options={ANGLES}
              selected={view === 'floors' ? null : angle}
              onSelect={explore.setAngle}
            />
          </div>
          <hr />
          <button
            className="sw"
            role="switch"
            aria-checked={allLinks}
            onClick={() => useExplore.setState({ allLinks: !allLinks })}
          >
            Усі звʼязки
            <i />
          </button>
          <hr />
          <Gap id="spread" title="Відстань від центру" min={70} />
          <Gap id="rise" title="Відстань між шарами" min={90} />
          <button
            className="btn"
            disabled={spread === 1 && rise === 1}
            onClick={explore.resetGaps}
          >
            Скинути відстані
          </button>
        </>
      )}
    </Popover>
  );
}

/** Everything here changes only the tree, never the panel. */
function AddButton() {
  const project = useDraft((state) => state.project);
  const { place } = useExplore();
  const add = (): void => {
    const layers = project?.layers.filter((layer) => !layer.isCore) ?? [];
    const here = layers.find((layer) => place.kind === 'layer' && layer.id === place.id);
    const usual = layers.find((layer) => layer.name === 'features') ?? layers[0];
    const layer = here ?? usual;
    if (!layer) return;
    explore.goTo({ kind: 'application' });
    useExplore.setState({ tab: 'summary', isPanelOpen: true });
    editDraft.startAdding(layer.name);
  };
  return (
    <button className="b pri" aria-label="Додати блок" onClick={add}>
      <Icon name="plus" />
      <span className="tx">Додати блок</span>
    </button>
  );
}

export function Toolbar() {
  const { view, onlyChanged, isPanelOpen, mode } = useExplore();
  const panelTitle = isPanelOpen ? 'Сховати панель' : 'Показати панель';
  return (
    <div className={classNames('tools', mode === 'design' && 'many')}>
      {mode === 'design' && (
        <>
          <AddButton />
          <UndoButtons />
        </>
      )}
      <LensMenu />
      <button
        className="b extra"
        aria-pressed={onlyChanged}
        title="Сховати модулі, яких гілка не торкається ні прямо, ні через сусідів"
        aria-label="Лише змінене й сусіди"
        onClick={() => useExplore.setState({ onlyChanged: !onlyChanged })}
      >
        <Icon name="filter" />
        <span className="tx">Лише змінене</span>
      </button>
      <span className="sp" />
      <Segmented
        label="Вигляд"
        options={VIEWS}
        selected={view}
        onSelect={explore.setView}
      />
      <ViewMenu />
      <Popover
        label="Легенда"
        trigger={(props) => (
          <button
            {...props}
            className="b sq"
            title="Що означають блоки й кольори"
            aria-label="Легенда"
          >
            <Icon name="question" />
          </button>
        )}
      >
        {() => <Legend />}
      </Popover>
      <button
        className="b sq"
        title={panelTitle}
        aria-label={panelTitle}
        aria-expanded={isPanelOpen}
        onClick={() => useExplore.setState({ isPanelOpen: !isPanelOpen })}
      >
        <Icon name={isPanelOpen ? 'sidebar-collapse' : 'sidebar-expand'} />
      </button>
    </div>
  );
}
