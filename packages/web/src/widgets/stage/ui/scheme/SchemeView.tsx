import {
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useViewport,
  type NodeMouseHandler,
} from '@xyflow/react';
import '@xyflow/react/dist/base.css';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from 'react';
import {
  applicationScheme,
  canEnter,
  commitTimeline,
  insideScheme,
  type Project,
} from '@/entities/review';
import { editDraft, useDraft, useTargets } from '@/features/edit-draft';
import { explore, useExplore, type ExploreState } from '@/features/explore';
import { useReview } from '@/features/open-review';
import { classNames } from '@/shared/lib';
import { linearTimeline } from '@/shared/scene';
import {
  arrangeScheme,
  isInRows,
  lookAtScheme,
  pickPerRow,
  weigh,
  placeLabels,
  placeScheme,
  routeLink,
  type Box,
  type Direction,
  type SchemeColumn,
  type SchemeModel,
  type SchemePlaces,
  type Weights,
  type SchemeState,
} from '@/shared/scheme';
import { Icon } from '@/shared/ui';
import { startAdding } from '../../model/startAdding';
import { GoToButton } from '../GoToButton';
import { DirectionContext, nodeTypes, type SchemeNode } from './Items';
import { Cuts, DrawnLine, edgeTypes, Labels, LinesKey, Tails, type LinkEdge } from './Links';
import { canLink, useLook } from './look';
import './scheme.css';

/** Height of the names of columns, which cover the top of the stage. */
const HEAD = 36;
/** Width of the names of layers that are rows. They cover the left side of the stage. */
const SIDE = { usual: 112, narrow: 76 };
const NARROW = 480;
/** Below this only icons and names stay on the cards. */
const FAR = 0.62;
/** A scheme that would be smaller than this opens at one place instead. */
const TINY = 0.34;
const CLOSE_ENOUGH = 0.42;
const MINIMAP_WIDTH = 200;
const ZOOM_STEP = 1.25;
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 2;
/** The next level is offered from here on: closer than this, or this much smaller than the whole. */
const ENTER_ZOOM = 1.1;
const LEAVE_SHARE = 0.8;
/** One long column of files may take more lanes than a layer. */
const INSIDE_LANES = 5;
const ARROWS: Record<string, [x: number, y: number]> = {
  ArrowLeft: [60, 0],
  ArrowRight: [-60, 0],
  ArrowUp: [0, 60],
  ArrowDown: [0, -60],
};
/** What the names of layers cover. */
const coverOf = (inRows: boolean, { width }: Size): { left: number; top: number } => {
  if (!inRows) return { left: 0, top: HEAD };
  return { left: width > 0 && width < NARROW ? SIDE.narrow : SIDE.usual, top: 0 };
};
/** The part of the stage where the scheme is fitted. */
const roomOf = (stage: Size, cover: Cover) => ({
  ...{ left: cover.left, top: cover.top + 7, width: stage.width - cover.left },
  height: stage.height - cover.top - 7 - (stage.width > 680 ? 48 : 12),
});
const WAY_NAMES = {
  right: 'зліва направо',
  left: 'справа наліво',
  down: 'згори вниз',
  up: 'знизу вгору',
};
const isCalm = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;

const labelOf = (project: Project, id: string): string =>
  project.modules.get(id)?.short ??
  project.elements.get(id)?.short ??
  project.files.get(id)?.short ??
  id;

function toState(
  state: ExploreState,
  model: SchemeModel,
  project: Project,
  rest: Pick<SchemeState, 'hovered' | 'timeline'>,
): SchemeState {
  const query = state.query.trim().toLowerCase();
  const ids = model.columns.flatMap(({ items }) =>
    items.flatMap((item) => [item.id, ...(item.rows ?? []).map((row) => row.id)]),
  );
  return {
    selected: query === '' ? state.selected : null,
    ...rest,
    time: state.mode === 'design' ? 1 : state.time,
    found:
      query === ''
        ? null
        : new Set(ids.filter((id) => labelOf(project, id).toLowerCase().includes(query))),
    column: state.place.kind === 'layer' ? state.place.id : null,
    lens: state.lens,
    band: state.band,
    allLinks: state.allLinks,
    plainLinks: state.scheme.plainLinks,
    onlyChanged: state.onlyChanged,
  };
}

function toNodes(
  { boxes, columns }: SchemePlaces,
  canLink: boolean,
  weights: Weights | null,
): SchemeNode[] {
  /** Null while weights are not shown, and 0 for whoever has none. */
  const linesOf = (id: string): number | null => weights && (weights.lines.get(id) ?? 0);
  const common = (id: string) => {
    const { x, y, width, height } = boxes.get(id)!;
    return { id, position: { x, y }, width, height };
  };
  return columns.flatMap(({ column }) =>
    column.items.flatMap((item): SchemeNode[] => [
      { ...common(item.id), type: item.rows === null ? 'card' : 'frame', data: { item, lines: linesOf(item.id), canStart: canLink && item.status !== 'removed' } },
      ...(item.rows ?? []).map((row, index, rows): SchemeNode => ({
        ...common(row.id),
        type: 'row',
        data: { row, lines: linesOf(row.id), isLast: index === rows.length - 1 },
        zIndex: 1,
      })),
    ]),
  );
}

function LayerName({ column }: { column: SchemeColumn }) {
  return (
    <>
      {column.canSelect ? (
        <button
          title={`Показати лише шар ${column.label}`}
          onClick={() => explore.goTo({ kind: 'layer', id: column.id })}
        >
          {column.label}
        </button>
      ) : (
        <span>{column.label}</span>
      )}
      {column.count > 1 && <small>{column.count}</small>}
      {column.canAdd && (
        <button
          className="add"
          title={`Додати блок у шар ${column.label}`}
          aria-label={`Додати блок у шар ${column.label}`}
          onClick={() => startAdding(column.id)}
        >
          +
        </button>
      )}
    </>
  );
}

/** Names of the layers stay at the edge while the scheme moves: at the top, or on the left. */
function Heads({ places, inRows }: { places: SchemePlaces; inRows: boolean }) {
  const { x, y, zoom } = useViewport();
  if (!inRows) {
    return (
      <div className="cols">
        {places.columns.map(({ column, x: left, width }) => (
          <div
            key={column.id}
            style={{ transform: `translateX(${x + left * zoom}px)`, maxWidth: (width + 50) * zoom }}
          >
            <LayerName column={column} />
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className="cols rows">
      {places.columns.map(({ column, y: row, height }) => {
        const top = y + row * zoom;
        // The name is seen as long as a part of its layer is.
        const style = {
          ...{ height: height * zoom, transform: `translateY(${top}px)` },
          '--under': `${-top}px`,
        } as CSSProperties;
        return (
          <div key={column.id} style={style}>
            <span className="name">
              <LayerName column={column} />
            </span>
          </div>
        );
      })}
    </div>
  );
}

function Dots() {
  const { x, y } = useViewport();
  return <div className="dots" style={{ backgroundPosition: `${x}px ${y}px` }} />;
}

interface Size {
  width: number;
  height: number;
}
type Cover = ReturnType<typeof coverOf>;

/** Shown only while a part of the scheme is out of sight. */
function SmallMap({ places, stage, cover }: { places: SchemePlaces; stage: Size; cover: Cover }) {
  const { x, y, zoom } = useViewport();
  const lens = useExplore((state) => state.lens);
  const isWhole =
    x >= cover.left &&
    y >= cover.top &&
    x + places.width * zoom <= stage.width &&
    y + places.height * zoom <= stage.height;
  if (isWhole) return null;
  const height = Math.min(150, Math.max(50, (MINIMAP_WIDTH * places.height) / places.width));
  return (
    <MiniMap
      className="mini"
      width={MINIMAP_WIDTH}
      height={Math.round(height)}
      nodeColor={(node: SchemeNode) => {
        const { status, dead } = node.type === 'row' ? node.data.row : node.data.item;
        if (lens === 'dead' && dead !== null && node.type !== 'frame') return `var(--heat-${dead.level})`;
        if (lens === 'diff' && status !== null && node.type !== 'frame') return `var(--${status})`;
        return node.type === 'frame' ? 'var(--line)' : 'var(--ghost)';
      }}
      nodeBorderRadius={12}
      maskColor="color-mix(in srgb, var(--panel) 65%, transparent)"
      maskStrokeColor="var(--hand)"
      maskStrokeWidth={1.5}
      ariaLabel="Мінімапа"
      pannable
    />
  );
}

/** Follows the size of an element. */
function useSize(): [ref: (element: HTMLElement | null) => (() => void) | undefined, size: Size] {
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
  const ref = useCallback((element: HTMLElement | null) => {
    if (!element) return undefined;
    const observer = new ResizeObserver(() =>
      setSize({ width: element.clientWidth, height: element.clientHeight }),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, size];
}

/** Keeps what the cards and lines show in step with the state of the screen. */
function useSchemeLook(
  project: Project,
  model: SchemeModel,
  places: SchemePlaces,
  timeline: SchemeState['timeline'],
  direction: Direction,
) {
  const hovered = useRef<string | null>(null);
  const routes = useMemo(
    () =>
      new Map(
        model.links.flatMap((link) => {
          const from = places.boxes.get(link.from);
          const to = places.boxes.get(link.to);
          return from && to ? [[link.id, routeLink(from, to, direction)] as const] : [];
        }),
      ),
    [model, places, direction],
  );
  const update = useCallback(() => {
    const state = toState(useExplore.getState(), model, project, {
      ...{ hovered: hovered.current, timeline },
    });
    const look = lookAtScheme(model, state);
    const labels = placeLabels(model.links, look, routes, state, isInRows(direction));
    useLook.setState({ ...look, labels, boxes: places.boxes });
  }, [model, project, places, routes, timeline, direction]);
  useLayoutEffect(update, [update]);
  useEffect(() => useExplore.subscribe(update), [update]);
  const hover = useCallback(
    (id: string | null) => {
      if (hovered.current === id) return;
      hovered.current = id;
      update();
    },
    [update],
  );
  return { routes, hover };
}

/** Tells which cards may be the other end of the link that is being drawn. */
function useLinking(project: Project): string | null {
  const linking = useDraft((state) => state.linking);
  const targets = useTargets(project.modules.get(linking ?? '')?.short ?? '', linking !== null);
  useLayoutEffect(() => {
    if (linking === null) return undefined;
    const ids = new Map(
      [...project.modules.values(), ...project.elements.values()].map(({ id, short }) => [short, id]),
    );
    const allowed = new Map(
      targets.map(({ module, breaks }) => [ids.get(module) ?? '', breaks.length === 0] as const),
    );
    useLook.setState({ linking: { from: linking, targets: targets.length > 0 ? allowed : null } });
    return () => useLook.setState({ linking: null });
  }, [linking, targets, project]);
  return linking;
}

/** Moves the picture under a stage of the given size. */
function useCamera(places: SchemePlaces, stage: Size, project: Project, cover: Cover) {
  const flow = useReactFlow();
  /** The person has moved the picture, so another size of the stage does not reset it. */
  const isMoved = useRef(false);
  /** Zoom at which the whole scheme is in sight. */
  const whole = useRef(1);
  const room = roomOf(stage, cover);

  const centreOn = (box: Box, zoom: number, duration = 0): void => {
    const x = room.left + room.width / 2 - (box.x + box.width / 2) * zoom;
    const y = room.top + room.height / 2 - (box.y + box.height / 2) * zoom;
    void flow.setViewport({ x, y, zoom }, { duration: isCalm() ? 0 : duration });
  };

  const fit = (isAll: boolean): void => {
    isMoved.current = false;
    const zoom = Math.min(
      ...[1, (room.width - 40) / places.width, (room.height - 7) / places.height],
    );
    whole.current = zoom;
    const all = { x: 0, y: 0, width: places.width, height: places.height };
    if (isAll || zoom >= TINY) return centreOn(all, Math.max(zoom, MIN_ZOOM));
    // The whole scheme would be too small to read, so it opens at what matters.
    const { selected, place, lens } = useExplore.getState();
    const deadIds = lens === 'dead' ? project.dead.items.map((item) => item.id) : [];
    const ids = [
      selected,
      place.kind === 'application' ? null : place.id,
      ...deadIds,
      // Inside of a module its own files matter more than its neighbours.
      ...[...project.files.values(), ...project.modules.values()].flatMap(({ id, status }) =>
        status === null ? [] : [id],
      ),
    ];
    const column = places.columns.find((item) => ids.includes(item.column.id));
    const start = ids.map((id) => places.boxes.get(id ?? '')).find(Boolean);
    centreOn(start ?? column ?? all, CLOSE_ENOUGH);
  };

  /** Cards move apart around the one that is nearest to the middle of the screen. */
  const keepPlace = (before: SchemePlaces): void => {
    const { x, y, zoom } = flow.getViewport();
    const centre = {
      x: (room.left + room.width / 2 - x) / zoom,
      y: (room.top + room.height / 2 - y) / zoom,
    };
    let nearest: { from: Box; to: Box; distance: number } | null = null;
    for (const [id, from] of before.boxes) {
      const to = places.boxes.get(id);
      if (!to) continue;
      const distance = Math.hypot(
        from.x + from.width / 2 - centre.x,
        from.y + from.height / 2 - centre.y,
      );
      if (!nearest || distance < nearest.distance) nearest = { from, to, distance };
    }
    if (!nearest) return;
    const { from, to } = nearest;
    void flow.setViewport({
      x: x - (to.x - from.x) * zoom,
      y: y - (to.y - from.y) * zoom,
      zoom,
    });
  };

  /** Brings an item into sight, when it is not there yet. */
  const reveal = (id: string): void => {
    const box = places.boxes.get(id);
    if (!box) return;
    const { x, y, zoom } = flow.getViewport();
    const [left, top] = [x + box.x * zoom, y + box.y * zoom];
    const isSeen =
      left >= cover.left + 8 &&
      top >= cover.top + 4 &&
      left + box.width * zoom <= stage.width - 8 &&
      top + box.height * zoom <= stage.height - 8;
    if (isSeen) return;
    isMoved.current = true;
    centreOn(box, zoom, 200);
  };

  return { flow, isMoved, whole, fit, keepPlace, reveal };
}

function Scheme({ project }: { project: Project }) {
  const scheme = useExplore((state) => state.scheme);
  const { cards, columns, descriptions, direction, weight } = scheme;
  const inRows = isInRows(direction);
  const [stage, size] = useSize();
  const cover = coverOf(inRows, size);
  const fitRequest = useExplore((state) => state.fitRequest);
  const selected = useExplore((state) => state.selected);
  const entering = useExplore((state) => state.entering);
  const isDesign = useExplore((state) => state.mode === 'design');

  const steps = useReview((state) => state.steps);

  const inside = useExplore(({ place }) => {
    const id = place.kind === 'module' ? place.id : '';
    return project.elements.has(id) || project.modules.has(id) ? id : null;
  });
  const level = useMemo(
    () =>
      inside === null
        ? applicationScheme(project, { canAdd: isDesign })
        : insideScheme(project, inside),
    [project, isDesign, inside],
  );
  const model = level.scheme;
  const timeline = useMemo(
    () =>
      isDesign || steps === null || steps.length === 0
        ? linearTimeline
        : commitTimeline(project, level, steps),
    [project, level, steps, isDesign],
  );
  const weights = useMemo(() => (weight ? weigh(model) : null), [model, weight]);
  const room = roomOf(size, cover);
  const perRow = useMemo(() => {
    const free = { width: room.width - 40, height: room.height - 7 };
    return inRows ? pickPerRow(model, free, weights) : null;
  }, [model, inRows, room.width, room.height, weights]);
  const arranged = useMemo(
    () =>
      arrangeScheme(model, {
        ...{ isCalm: isDesign, perRow, weights },
        ...(inside && { maxLanes: INSIDE_LANES }),
      }),
    [model, isDesign, inside, perRow, weights],
  );
  const places = useMemo(
    () => placeScheme(arranged, { cards, columns, descriptions, direction, weights }),
    [arranged, cards, columns, descriptions, direction, weights],
  );
  const { routes, hover } = useSchemeLook(project, model, places, timeline, direction);
  const linking = useLinking(project);
  /** The link is drawn with the pointer held down. */
  const [isDrawing, setDrawing] = useState(false);
  const nodes = useMemo(
    () => toNodes(places, isDesign && inside === null, weights),
    [places, isDesign, inside, weights],
  );
  const edges = useMemo(
    () =>
      model.links.flatMap((link): LinkEdge[] => {
        const route = routes.get(link.id);
        const ends = { id: link.id, source: link.from, target: link.to };
        return route ? [{ ...ends, type: 'link', data: { link, route } }] : [];
      }),
    [model, routes],
  );

  const camera = useCamera(places, size, project, cover);
  const { zoom } = useViewport();

  /** What has been fitted: something else gets a new view, a new distance does not. */
  const scope = `${inside} ${isDesign} ${project.data.base} ${project.data.head} ${descriptions} ${direction} ${weight} ${fitRequest}`;
  const shown = useRef<{ scope: string; places: SchemePlaces; size: Size } | null>(null);
  useLayoutEffect(() => {
    if (size.width === 0 || size.height === 0) return;
    const before = shown.current;
    shown.current = { scope, places, size };
    if (before?.scope !== scope) camera.fit(false);
    else if (before.places !== places) camera.keepPlace(before.places);
    else if (before.size !== size && !camera.isMoved.current) camera.fit(false);
  });
  const isReady = size.width > 0;
  useEffect(() => {
    if (selected !== null && isReady) camera.reveal(selected);
    // Only another choice moves the picture.
  }, [selected, isReady]);
  useEffect(() => {
    if (entering !== null) explore.goTo({ kind: 'module', id: entering });
  }, [entering]);

  /** Opens a module or an element from inside, and the code of a file. */
  const open: NodeMouseHandler<SchemeNode> = (_, node) => {
    const id = level.ghosts.get(node.id) ?? node.id;
    if (useDraft.getState().linking !== null) return;
    if (project.files.has(id)) explore.openFile(id, id, { tab: 'code' });
    else if (canEnter(project, id)) explore.goTo({ kind: 'module', id });
  };
  const pick: NodeMouseHandler<SchemeNode> = (event, node) => {
    // The second click of a double one would take the choice back.
    if (event.detail > 1) return;
    const id = level.ghosts.get(node.id) ?? node.id;
    if (useDraft.getState().linking !== null) {
      if (canLink(id)) void editDraft.finishLinking(id);
      return;
    }
    const state = useExplore.getState();
    explore.select(id === state.selected && state.file === null ? null : id);
  };
  /** What is under the pointer, or in the middle when there is no pointer. */
  const aim = useRef<string | null>(null);
  const suggest = (now: number): void => {
    const { offer, place } = useExplore.getState();
    const id = aim.current === null ? null : (level.ghosts.get(aim.current) ?? aim.current);
    let next: typeof offer = null;
    if (useDraft.getState().linking !== null) next = null;
    else if (now < camera.whole.current * LEAVE_SHARE) {
      if (place.kind !== 'application') next = { kind: 'up' };
    } else if (now > ENTER_ZOOM && id !== null) {
      if (project.files.has(id)) next = { kind: 'open', id };
      else if (id !== inside && canEnter(project, id)) next = { kind: 'enter', id };
    }
    const isSame = JSON.stringify(next) === JSON.stringify(offer);
    if (!isSame) useExplore.setState({ offer: next });
  };
  const centre = { x: (size.width + cover.left) / 2, y: (size.height + cover.top) / 2 };
  const nearest = (): string | null => {
    const { x, y, zoom: now } = camera.flow.getViewport();
    const [cx, cy] = [(centre.x - x) / now, (centre.y - y) / now];
    const isUnder = ({ x: left, y: top, width, height }: Box): boolean =>
      cx >= left && cx <= left + width && cy >= top && cy <= top + height;
    // Rows come after their frame, and they say more.
    return [...places.boxes].filter(([, box]) => isUnder(box)).at(-1)?.[0] ?? null;
  };
  useEffect(() => () => useExplore.setState({ offer: null }), [inside]);
  const zoomBy = (factor: number): void => {
    camera.isMoved.current = true;
    const { x, y, zoom: now } = camera.flow.getViewport();
    const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, now * factor));
    const share = next / now;
    void camera.flow.setViewport({
      x: centre.x - (centre.x - x) * share,
      y: centre.y - (centre.y - y) * share,
      zoom: next,
    });
    if (factor > 1) aim.current = nearest() ?? aim.current;
    suggest(next);
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.target !== event.currentTarget || event.ctrlKey || event.metaKey) return;
    if (event.key === '+' || event.key === '=') return zoomBy(ZOOM_STEP);
    if (event.key === '-') return zoomBy(1 / ZOOM_STEP);
    const move = ARROWS[event.key];
    if (!move) return undefined;
    event.preventDefault();
    camera.isMoved.current = true;
    const viewport = camera.flow.getViewport();
    void camera.flow.setViewport({ ...viewport, x: viewport.x + move[0], y: viewport.y + move[1] });
    return undefined;
  };

  return (
    <div
      ref={stage}
      className={classNames(
        ...['scheme', inRows && 'in-rows', zoom < FAR && 'far', !descriptions && 'nods', weight && 'wts'],
        ...[linking !== null && 'linking', isDrawing && 'drawing'],
      )}
      role="group"
      tabIndex={0}
      aria-label={`Схема архітектури ${WAY_NAMES[direction]}. Стрілки пересувають, плюс і мінус міняють масштаб. Усі модулі є також у панелі`}
      style={{ '--side': `${cover.left}px` } as CSSProperties}
      onKeyDown={onKeyDown}
    >
      <Dots />
      <DirectionContext value={direction}>
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          minZoom={MIN_ZOOM}
          maxZoom={MAX_ZOOM}
          nodesDraggable={false}
          nodesConnectable={isDesign}
          connectOnClick={false}
          connectionLineComponent={DrawnLine}
          isValidConnection={({ target }) => canLink(target)}
          onConnectStart={(_, { nodeId }) => {
            if (nodeId === null) return;
            setDrawing(true);
            editDraft.startLinking(nodeId);
          }}
          onConnect={({ target }) => void editDraft.finishLinking(target)}
          onConnectEnd={() => {
            setDrawing(false);
            editDraft.stopLinking();
          }}
          nodesFocusable={false}
          edgesFocusable={false}
          elementsSelectable={false}
          zoomOnDoubleClick={false}
          disableKeyboardA11y
          deleteKeyCode={null}
          proOptions={{ hideAttribution: true }}
          onMoveStart={(event) => {
            if (event) camera.isMoved.current = true;
          }}
          onMove={(event, viewport) => {
            if (event && 'deltaY' in event) suggest(viewport.zoom);
          }}
          onNodeDoubleClick={open}
          onNodeClick={pick}
          onNodeMouseEnter={(_, { id }) => {
            hover(id);
            aim.current = id;
            if (linking !== null) editDraft.aimAt(id);
          }}
          onNodeMouseLeave={() => {
            hover(null);
            aim.current = null;
            if (linking !== null) editDraft.aimAt(null);
          }}
          onPaneClick={() => {
            if (linking === null) explore.select(null);
          }}
        >
          <Tails edges={edges} />
          <Labels />
          <Cuts boxes={places.boxes} />
          <SmallMap places={places} stage={size} cover={cover} />
        </ReactFlow>
      </DirectionContext>
      <Heads places={places} inRows={inRows} />
      <LinesKey />
      <GoToButton
        project={project}
        onWheel={(event) => {
          event.preventDefault();
          zoomBy(Math.exp(-event.deltaY * 0.0018));
        }}
      />
      <div className="cam" role="group" aria-label="Камера">
        <button title="Наблизити" aria-label="Наблизити" onClick={() => zoomBy(ZOOM_STEP)}>
          <Icon name="plus" />
        </button>
        <button title="Віддалити" aria-label="Віддалити" onClick={() => zoomBy(1 / ZOOM_STEP)}>
          <Icon name="dash" />
        </button>
        <button title="Показати все" aria-label="Показати все" onClick={() => camera.fit(true)}>
          <Icon name="screen-full" />
        </button>
      </div>
    </div>
  );
}

/** Cards in layers. This file and its library are loaded when somebody opens the scheme. */
export default function SchemeView({ project }: { project: Project | null }) {
  return (
    <ReactFlowProvider>{project !== null && <Scheme project={project} />}</ReactFlowProvider>
  );
}
