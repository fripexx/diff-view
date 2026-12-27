import { editDraft, UndoButtons, useDraft } from '@/features/edit-draft';
import { explore, SCHEME_GAPS, useExplore, type View } from '@/features/explore';
import { classNames } from '@/shared/lib';
import type { SceneState, ViewAngle } from '@/shared/scene';
import { DIRECTIONS, type Direction } from '@/shared/scheme';
import { Icon, Popover, Segmented } from '@/shared/ui';
import { Legend } from './Legend';

interface Lens {
  id: SceneState['lens'] | null;
  title: string;
  about: string;
  /** Tells about running code, and a draft has none. */
  onlyReview?: boolean;
}

/** Lenses without an id wait for data that nothing collects yet. */
const LENSES: Lens[] = [
  { id: 'diff', title: 'Зміни', about: 'Що гілка додала, змінила і прибрала' },
  { id: 'rules', title: 'Порушення', about: 'Лише звʼязки, які порушують правила' },
  { id: 'dead', title: 'Тупики', about: 'Код, до якого не доходить app', onlyReview: true },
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
  { id: 'scheme', title: 'Схема' },
];

function LensMenu() {
  const lens = useExplore((state) => state.lens);
  const isDesign = useExplore((state) => state.mode === 'design');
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
          {LENSES.filter((item) => !(isDesign && item.onlyReview)).map(({ id, title, about }) => (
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

interface GapProps {
  id: string;
  title: string;
  /** 1 is the normal distance. */
  value: number;
  min: number;
  max?: number;
  onChange: (value: number) => void;
  /** The slider is let go. */
  onSettle?: () => void;
}

function Gap({ id, title, value, min, max = 2.5, onChange, onSettle }: GapProps) {
  const percent = Math.round(value * 100);
  return (
    <>
      <label htmlFor={id}>
        {title}
        <output>{percent}%</output>
      </label>
      <input
        id={id}
        type="range"
        min={Math.round(min * 100)}
        max={Math.round(max * 100)}
        step={5}
        value={percent}
        onChange={(event) => onChange(Number(event.target.value) / 100)}
        onPointerUp={onSettle}
        onKeyUp={onSettle}
      />
    </>
  );
}

function Switch({ title, isOn, onChange }: { title: string; isOn: boolean; onChange: (isOn: boolean) => void }) {
  return (
    <button className="sw" role="switch" aria-checked={isOn} onClick={() => onChange(!isOn)}>
      {title}
      <i />
    </button>
  );
}

const setAllLinks = (allLinks: boolean): void => useExplore.setState({ allLinks });

function TreeSettings() {
  const { angle, view, allLinks, spread, rise } = useExplore();
  const settle = (): void => {
    // The camera adapts only when the slider is let go.
    useExplore.setState({ angle: null });
    useExplore.setState({ angle: angle ?? 'normal' });
  };
  return (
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
      <Switch title="Усі звʼязки" isOn={allLinks} onChange={setAllLinks} />
      <hr />
      <Gap
        id="spread"
        title="Відстань від центру"
        value={spread}
        min={0.7}
        onChange={(value) => explore.setGaps({ spread: value })}
        onSettle={settle}
      />
      <Gap
        id="rise"
        title="Відстань між шарами"
        value={rise}
        min={0.9}
        onChange={(value) => explore.setGaps({ rise: value })}
        onSettle={settle}
      />
      <button className="btn" disabled={spread === 1 && rise === 1} onClick={explore.resetGaps}>
        Скинути відстані
      </button>
    </>
  );
}

/** How far the arrow to the left has to be turned. */
const WAYS: Record<Direction, { title: string; angle: number }> = {
  right: { title: 'Зліва направо', angle: 180 },
  left: { title: 'Справа наліво', angle: 0 },
  down: { title: 'Згори вниз', angle: 270 },
  up: { title: 'Знизу вгору', angle: 90 },
};

function Ways({ selected }: { selected: Direction }) {
  return (
    <>
      <div className="named">
        <span id="direction">Напрямок</span>
        <span>{WAYS[selected].title}</span>
      </div>
      <div className="pad">
        <div className="seg ways" role="group" aria-labelledby="direction">
          {DIRECTIONS.map((direction) => {
            const { title, angle } = WAYS[direction];
            return (
              <button
                key={direction}
                aria-pressed={direction === selected}
                title={title}
                aria-label={title}
                onClick={() => explore.setScheme({ direction })}
              >
                <span style={{ rotate: `${angle}deg` }}>
                  <Icon name="arrow-left" />
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </>
  );
}

function SchemeSettings() {
  const { scheme, allLinks } = useExplore();
  const { cards, columns, descriptions, plainLinks, direction, weight } = scheme;
  return (
    <>
      <Switch
        title="Описи з README"
        isOn={descriptions}
        onChange={(isOn) => explore.setScheme({ descriptions: isOn })}
      />
      <Switch
        title="Звичайні звʼязки"
        isOn={plainLinks}
        onChange={(isOn) => explore.setScheme({ plainLinks: isOn })}
      />
      <Switch
        title="Вага вузла"
        isOn={weight}
        onChange={(isOn) => explore.setScheme({ weight: isOn })}
      />
      <Switch title="Усі звʼязки" isOn={allLinks} onChange={setAllLinks} />
      <hr />
      <Ways selected={direction} />
      <Gap
        id="cards"
        title="Відстань між картками"
        value={cards}
        {...SCHEME_GAPS.cards}
        onChange={(value) => explore.setScheme({ cards: value })}
      />
      <Gap
        id="columns"
        title="Відстань між шарами"
        value={columns}
        {...SCHEME_GAPS.columns}
        onChange={(value) => explore.setScheme({ columns: value })}
      />
      <button
        className="btn"
        disabled={cards === 1 && columns === 1}
        onClick={explore.resetSchemeGaps}
      >
        Скинути відстані
      </button>
    </>
  );
}

function ViewMenu() {
  const isScheme = useExplore((state) => state.view === 'scheme');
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
      {() => (isScheme ? <SchemeSettings /> : <TreeSettings />)}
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
