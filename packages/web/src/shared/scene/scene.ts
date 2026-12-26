import {
  BufferGeometry,
  CircleGeometry,
  DirectionalLight,
  Group,
  HemisphereLight,
  LatheGeometry,
  Line,
  LineBasicMaterial,
  Mesh,
  PCFShadowMap,
  Scene,
  ShadowMaterial,
  Vector2,
  Vector3,
  WebGLRenderer,
  type MeshStandardMaterial,
} from 'three';
import { createCameraRig } from './camera';
import { createLabelPlacer, type FloorLabel } from './labels';
import { arrange, cornersOf, ease, scaleOf, slabHeight, type Arrangement, type FloorPlace } from './layout';
import { createPalette, heatOf } from './palette';
import { listenPointer } from './pointer';
import { linearTimeline } from './timeline';
import type { Offer, SceneEvents, SceneModel, SceneState, Timeline, ViewAngle } from './types';
import {
  bendLink,
  CUT_HEIGHT,
  createBlockView,
  createHull,
  createLinkView,
  disposeTree,
  matte,
  placeBlock,
  sharedGeometries,
  type BlockView,
  type LinkView,
} from './views';

const EMPTY: SceneModel = {
  floors: [],
  blocks: [],
  links: [],
  showAllLinks: false,
  linesPerUnit: 170,
};
/** Share of the height of the scene from which a block offers to go inside. */
const OFFER_SHARE = 0.2;
const TRUNK_HEIGHT = 21.55;
const TRUNK: [radius: number, y: number][] = [
  [1.5, 0],
  [0.95, 0.35],
  [0.62, 1.3],
  [0.5, 3],
  [0.42, 9],
  [0.32, 16],
  [0.26, TRUNK_HEIGHT],
];
const GROUND_RINGS = [1.5, 3.9, 6.5];
/** Older versions of three.js multiplied light by this; the mockup was made with one. */
const LIGHT = Math.PI;

export interface SceneOptions {
  stage: HTMLElement;
  /** Layer over the canvas for names. */
  labels: HTMLElement;
  state: SceneState;
  events: SceneEvents;
}

/** Throws when the browser has no WebGL. */
export function createScene({ stage, labels, state: initial, events }: SceneOptions) {
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const renderer = new WebGLRenderer({ antialias: true, alpha: true });
  const canvas = renderer.domElement;
  canvas.tabIndex = 0;
  canvas.setAttribute(
    'aria-label',
    '3D-дерево: обертайте мишею або пальцем, усі модулі є також у панелі',
  );
  stage.prepend(canvas);
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;

  const palette = createPalette(stage);
  const { colors } = palette;
  const scene = new Scene();
  const sun = new DirectionalLight(0xffffff, 0.52 * LIGHT);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.radius = 5;
  sun.shadow.normalBias = 0.06;
  sun.shadow.camera.near = 5;
  scene.add(new HemisphereLight(0xffffff, 0xb9bcbe, 0.64 * LIGHT), sun, sun.target);

  const frame = matte();
  const ringMaterial = new LineBasicMaterial({ transparent: true, opacity: 0.75 });
  const shade = new ShadowMaterial({ opacity: 0.13, depthWrite: false });
  const circle = new BufferGeometry().setFromPoints(
    Array.from({ length: 97 }, (_, index) => {
      const angle = (index / 48) * Math.PI;
      return new Vector3(Math.cos(angle), 0, Math.sin(angle));
    }),
  );
  const discGeometry = new CircleGeometry(1, 64);
  const kept = new Set<unknown>([...sharedGeometries, circle, discGeometry, ringMaterial, shade]);
  const createDisc = (): Mesh => {
    const disc = new Mesh(discGeometry, shade);
    disc.receiveShadow = true;
    disc.rotation.x = -Math.PI / 2;
    return disc;
  };

  // The trunk is the application itself. It spreads into roots at the ground.
  const trunk = new Mesh(
    new LatheGeometry(TRUNK.map(([x, y]) => new Vector2(x, y)), 28),
    frame,
  );
  trunk.castShadow = trunk.receiveShadow = true;
  const earth = createDisc();
  earth.scale.setScalar(200);
  const groundRings = GROUND_RINGS.map((extra) => ({
    line: new Line(circle, ringMaterial),
    extra,
  }));
  const selectedHull = createHull(0.16);
  const hoveredHull = createHull(0.08);
  scene.add(trunk, earth, selectedHull.mesh, hoveredHull.mesh);
  for (const { line } of groundRings) scene.add(line);

  let model = EMPTY;
  let timeline: Timeline = linearTimeline;
  let state = initial;
  let scale = 1;
  let flatness = 0;
  let world = new Group();
  scene.add(world);
  let place: Arrangement = arrange(model, { flatness, spread: 1, rise: 1 }, scale);
  let blocks = new Map<string, BlockView>();
  let links: LinkView[] = [];
  let floorViews: (FloorLabel & { ring: Line | null; disc: Mesh | null })[] = [];
  let hovered: BlockView | null = null;
  /** The block the person zooms to. */
  let aim: BlockView | null = null;
  let pulsing: MeshStandardMaterial[] = [];
  let offered = 'null';
  let angle: ViewAngle | null = 'normal';

  const focused = (): FloorPlace | null =>
    place.floors.find(({ floor }) => floor.id === state.floor) ?? null;

  const size = { width: 1, height: 1 };
  const rig = createCameraRig({
    ...{ canvas, size },
    isCalm: () => calm.matches,
    bounds: () => place.bounds,
    corners: () => cornersOf(place, focused()),
    focus: () => focused(),
    onFlatness: (value) => {
      flatness = value;
      layout();
      look();
    },
    onHand: () => {
      if (state.flat) return;
      angle = null;
      events.onTurn();
    },
  });
  const { camera, controls } = rig;
  const placeLabels = createLabelPlacer(camera, controls, size);

  const createLabel = (name: string, text: string): HTMLSpanElement => {
    const element = document.createElement('span');
    element.className = name;
    element.textContent = text;
    labels.append(element);
    return element;
  };

  const createFloorLabel = ({ floor }: Arrangement['floors'][number]): HTMLSpanElement => {
    const element = createLabel(floor.canEnter ? 'lay in' : 'lay', floor.label);
    if (floor.canAdd) {
      const button = document.createElement('button');
      button.className = 'plus';
      button.textContent = '+';
      button.title = `Додати блок у шар ${floor.label}`;
      button.tabIndex = -1;
      button.addEventListener('click', (event) => {
        event.stopPropagation();
        events.onAdd(floor.id);
      });
      element.append(button);
    }
    const note = document.createElement('small');
    note.textContent = floor.note;
    element.append(note);
    if (floor.canEnter) {
      element.title = `Зайти в шар ${floor.label}`;
      element.addEventListener('click', () => events.onFloor(floor.id));
    }
    return element;
  };

  const measure = (): Arrangement =>
    arrange(model, { flatness, spread: state.spread, rise: state.rise }, scale);

  function build(): void {
    scene.remove(world);
    disposeTree(world, kept);
    world = new Group();
    scene.add(world);
    labels.replaceChildren();
    hovered = aim = null;
    scale = scaleOf(model);
    place = measure();

    floorViews = place.floors.map((floorPlace) => {
      const { floor, isLowest } = floorPlace;
      const ring = floor.core ? null : new Line(circle, ringMaterial);
      const disc = floor.core || isLowest ? null : createDisc();
      if (ring) world.add(ring);
      if (disc) world.add(disc);
      return { element: createFloorLabel(floorPlace), place: floorPlace, ring, disc };
    });

    const floorOf = new Map(place.floors.map((item) => [item.floor.id, item]));
    blocks = new Map();
    for (const block of model.blocks) {
      const floorPlace = floorOf.get(block.floor);
      const blockPlace = place.blocks.get(block.id);
      if (!floorPlace || !blockPlace) continue;
      const label = createLabel('lab', block.label);
      // Takes clicks only while linking: names of hidden blocks are visible then.
      label.addEventListener('click', () => events.onPick(block.id));
      blocks.set(block.id, createBlockView(block, floorPlace, blockPlace, scale, world, label));
    }
    links = [];
    for (const link of model.links) {
      const from = blocks.get(link.from);
      const to = blocks.get(link.to);
      if (!from || !to) continue;
      const view = createLinkView(link, from, to, world);
      from.out.push(view);
      to.in.push(view);
      links.push(view);
    }
  }

  function layout(): void {
    place = measure();
    const flat = ease(flatness);
    const deep = 1 - flat + 0.001;
    const top =
      place.floors.find(({ floor }) => floor.core) ??
      place.floors.find(({ floor }) => !floor.detached);
    const slim = place.floors.some(({ floor }) => floor.detached) ? 0.75 : 1;
    trunk.scale.set(slim, Math.max(0.05, (top?.y ?? 0) / TRUNK_HEIGHT), slim);

    for (const [index, view] of floorViews.entries()) {
      const next = place.floors[index];
      if (!next) continue;
      view.place = next;
      const radius = next.radius + 1.5;
      view.ring?.position.setY(next.y);
      view.ring?.scale.set(radius, 1, radius * deep);
      if (!view.disc) continue;
      view.disc.visible = flat < 0.98;
      view.disc.position.y = next.y - 0.12;
      view.disc.scale.set(radius, radius * deep, 1);
    }
    const floorOf = new Map(place.floors.map((item) => [item.floor.id, item]));
    for (const view of blocks.values()) {
      const floorPlace = floorOf.get(view.block.floor);
      const blockPlace = place.blocks.get(view.block.id);
      if (floorPlace && blockPlace) placeBlock(view, floorPlace, blockPlace);
    }
    for (const { line, extra } of groundRings) {
      const radius = place.bounds.bottomRadius + extra;
      line.visible = flat < 0.98;
      line.position.y = 0.01;
      line.scale.set(radius, 1, radius * deep);
    }

    const { radius, top: height } = place.bounds;
    const reach = Math.max(radius + 5, height * 0.6 + 6);
    const lens = sun.shadow.camera;
    lens.left = lens.bottom = -reach;
    lens.right = lens.top = reach;
    lens.far = reach * 5;
    lens.updateProjectionMatrix();
    sun.target.position.set(0, height * 0.42, 0);
    sun.position.set(-16, 40, 22).multiplyScalar(reach / 20).add(sun.target.position);
    for (const link of links) link.isStale = true;
  }

  /** The selected block with everything it is linked to. */
  const neighbours = (view: BlockView): Set<BlockView> =>
    new Set([view, ...view.out.map((link) => link.to), ...view.in.map((link) => link.from)]);

  /** Changed blocks and their neighbours; null when everything is shown. */
  const changedOnly = (): Set<BlockView> | null => {
    if (!state.onlyChanged) return null;
    const result = new Set([...blocks.values()].filter(({ block }) => block.status !== null));
    for (const { from, to } of links) {
      if (from.block.status !== null && !from.block.ghost) result.add(to);
      if (to.block.status !== null && !to.block.ghost) result.add(from);
    }
    return result;
  };

  const isInBand = (levels: readonly number[] | undefined): boolean =>
    levels !== undefined && (state.band === null || levels.includes(state.band));

  const isLit = (view: BlockView, near: Set<BlockView> | null, isPale: boolean): boolean => {
    if (near) return near.has(view);
    if (state.found) return state.found.has(view.block.id);
    const isHere = state.floor === null || view.block.floor === state.floor;
    if (state.lens === 'dead' && state.band !== null) {
      return isHere && isInBand(view.block.dead?.levels);
    }
    if (state.floor !== null) return isHere;
    if (state.lens === 'dead') return !isPale || view.block.dead !== null;
    return state.lens !== 'rules' || [...view.out, ...view.in].some(({ link }) => link.bad);
  };

  const lookAtBlock = (view: BlockView, isKept: boolean): void => {
    const { block, twig, pad } = view;
    const { time, lens } = state;
    const progress = timeline.block(block, time);
    const gone = block.ghost ? 1 : block.status === 'removed' ? progress : 0;
    const present = block.status === 'added' ? progress : 1;
    view.progress = progress;

    view.now = view.place.position;
    const old = blocks.get(block.movedFrom ?? '');
    if (old) {
      view.now = old.place.position
        .clone()
        .lerp(view.place.position, progress)
        .addScaledVector(view.place.outward, Math.sin(progress * Math.PI) * 4);
      view.group.position.copy(view.now);
    }
    const isVisible = present > 0.01 && isKept && !(block.ghost && progress < 0.05);
    const hasArrived = block.movedFrom === null || progress >= 0.9;
    view.group.visible = isVisible;
    if (twig) {
      twig.visible = isVisible && !state.allLinks && hasArrived;
      twig.material.color.copy(colors.frame);
      if (!view.lit || gone > 0.5) twig.material.color.lerp(colors.ground, 0.72);
    }
    if (pad) pad.visible = isVisible && hasArrived;

    let y = 0;
    for (const { slab, height, mesh, outline } of view.slabs) {
      const { lines, change } =
        gone > 0 ? { lines: slab.before, change: 1 } : timeline.slab(slab, block, time);
      const stretch = (slabHeight(lines, scale) / height) * Math.max(0.01, present);
      mesh.scale.y = stretch;
      mesh.position.y = y;
      y += height * stretch + 0.05;

      const { material } = mesh;
      material.color.copy(colors.block);
      if (lens === 'diff') {
        if (block.movedFrom !== null) material.color.lerp(colors.moved, progress);
        else if (slab.status === 'added') material.color.lerp(colors.added, change);
        if (slab.status === 'changed') material.color.lerp(colors.changed, change);
      } else if (lens === 'dead' && slab.dead !== undefined) {
        material.color.copy(colors[heatOf(slab.dead)]);
      }
      // What is gone stays as a dark dashed outline with an almost empty body.
      const faded = Math.max(gone, slab.status === 'removed' ? change : 0);
      const past = block.ghost ? colors.moved : colors.removed;
      let opacity = 1 - 0.9 * faded;
      material.color.lerp(past, faded);
      outline.visible = faded > 0.05;
      outline.material.color.copy(past);
      if (!view.lit) {
        material.color.lerp(colors.ground, 0.55);
        outline.material.color.lerp(colors.ground, 0.6);
        opacity *= 0.32;
      }
      material.opacity = opacity;
      material.depthWrite = opacity > 0.5;
      mesh.castShadow = opacity > 0.5;
      material.emissive.setRGB(0, 0, 0);
      if (lens === 'diff' && slab.status === 'changed' && view.lit) pulsing.push(material);
    }
    view.top = y;
    view.lift = 0;
    const dead = lens === 'dead' ? block.dead : null;
    view.word.textContent = dead?.word ?? '';
    view.word.hidden = dead === null;
    if (!view.cut) return;
    view.cut.visible = dead !== null && view.lit && gone === 0;
    view.cut.position.y = y + 1.3;
    view.cut.material.color.copy(colors['heat-3']);
    if (view.cut.visible) view.lift = CUT_HEIGHT;
  };

  const lookAtLink = (view: LinkView, selected: BlockView | null): void => {
    const { link, from, to } = view;
    const { lens, found, floor } = state;
    const isMine = selected !== null && (from === selected || to === selected);
    const isHot = hovered !== null && (from === hovered || to === hovered);
    const isBad = link.bad && lens !== 'dead';
    const isDead = lens === 'dead' && link.dead !== null;
    const isKey = isBad || link.status === 'added';
    const isWide = state.allLinks || model.showAllLinks;

    let isShown: boolean;
    if (isWide) isShown = found === null || from.lit || to.lit;
    else if (selected) isShown = isMine;
    else if (found) isShown = false;
    else if (floor !== null) isShown = from.block.floor === floor || to.block.floor === floor;
    else if (isDead) isShown = link.dead?.isWhole === true && isInBand(link.dead.levels);
    else isShown = isBad || (lens === 'diff' && (isKey || link.move));

    // Among many links the important ones come forward.
    const hasFocus = selected !== null || hovered !== null;
    const isMain = hasFocus ? isMine || isHot : isBad || isDead || (isKey && lens === 'diff');
    const soft = (isWide || floor !== null) && !isMain;
    const progress = timeline.link(link, state.time);
    const presence =
      link.status === 'removed'
        ? 1 - progress * 0.3
        : link.status === 'added' || link.move
          ? progress
          : 1;

    view.soft = soft;
    view.group.visible = isShown && presence > 0.02 && from.group.visible && to.group.visible;
    if (!view.group.visible) return;
    if (view.isStale) bendLink(view, ease(flatness), scale);

    const isBack = hasFocus && soft;
    const isStrong = isBad || isDead || isMine || isHot;
    const color = isDead
      ? colors['heat-2']
      : isBad
        ? colors.violation
        : link.move
          ? colors.moved
          : colors[(lens === 'dead' && link.status === 'added' ? null : link.status) ?? 'ink'];
    const { material } = view.tube;
    material.color.copy(color);
    material.opacity = presence * (isBack ? 0.13 : soft ? 0.62 : isStrong ? 1 : 0.8);
    material.depthWrite = !soft;
    const faint = isBack ? 0 : soft ? 0.05 : isBad ? 0.35 : isStrong ? 0.18 : 0.08;
    view.through.material.color.copy(color);
    view.through.material.opacity = presence * faint;
    view.tip.scale.setScalar(soft ? 0.6 : 1);
    for (const dot of view.dots) dot.scale.setScalar(soft ? 0.65 : 1);
  };

  /** Applies the state to everything that is already built. */
  function look(): void {
    const selected = state.linking ? null : (blocks.get(state.selected ?? '') ?? null);
    const near = selected && neighbours(selected);
    const shown = changedOnly();
    pulsing = [];
    frame.color.copy(colors.frame);
    ringMaterial.color.copy(colors.ghost);
    shade.opacity = palette.isDark() ? 0.26 : 0.1;
    labels.classList.toggle('linking', state.linking);
    trunk.visible = !state.allLinks && blocks.size > 0;
    const isPale =
      state.lens === 'dead' &&
      !model.showAllLinks &&
      model.blocks.some((block) => block.dead !== null);
    for (const view of blocks.values()) {
      view.lit = isLit(view, near, isPale);
      lookAtBlock(view, shown === null || shown.has(view));
    }
    for (const link of links) lookAtLink(link, selected);

    selectedHull.mesh.visible = hoveredHull.mesh.visible = false;
    selectedHull.mesh.material.color.copy(colors.hand);
    hoveredHull.mesh.material.color.copy(colors.hand);
    const outlined = blocks.get(state.selected ?? '') ?? null;
    if (outlined) selectedHull.wrap(outlined);
    if (hovered && hovered !== outlined) hoveredHull.wrap(hovered);
    renderer.shadowMap.needsUpdate = true;
  }

  const pointer = listenPointer({
    ...{ canvas, camera },
    blocks: () => blocks,
    onHover: (view) => {
      hovered = view;
      look();
    },
    onPick: (view) => {
      const id = view?.block.id ?? null;
      events.onPick(id === state.selected ? null : id);
    },
    onEnter: (view) => {
      if (view.block.action === 'enter') events.onEnter(view.block.id);
    },
    onZoom: (factor, target, raycaster) => {
      if (factor < 1) aim = target;
      rig.zoom(factor, target, raycaster);
    },
    onPan: rig.pan,
    onTurn: (by) => {
      if (!state.flat) rig.turn(by);
    },
  });

  /** A block that became big offers to go inside, a small tree offers the level above. */
  function suggest(): void {
    let offer: Offer | null = null;
    if (rig.canOffer() && !state.linking) {
      if (rig.isFarOut()) offer = { kind: 'up' };
      else {
        let least = Infinity;
        for (const view of blocks.values()) {
          const { action, id } = view.block;
          if (action === null || !view.lit || !view.group.visible) continue;
          if ((action === 'open' && id === state.selected) || rig.share(view) < OFFER_SHARE) {
            continue;
          }
          const at = pointer.project(view);
          const away = view === aim ? 0 : Math.hypot(at.x, at.y);
          if (at.z < 1 && Math.abs(at.x) < 1 && Math.abs(at.y) < 1 && away < least) {
            least = away;
            offer = { kind: action, id };
          }
        }
      }
    }
    const key = JSON.stringify(offer);
    if (key === offered) return;
    offered = key;
    events.onOffer(offer);
  }

  const observer = new ResizeObserver(() => {
    if (stage.clientWidth === 0 || stage.clientHeight === 0) return;
    size.width = stage.clientWidth;
    size.height = stage.clientHeight;
    renderer.setSize(size.width, size.height);
    rig.resize();
    if (!rig.hasMoved()) rig.go(angle, { instant: true });
  });
  observer.observe(stage);

  const repaint = (): void => {
    palette.read();
    look();
  };
  const themes = new MutationObserver(repaint);
  themes.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  const dark = matchMedia('(prefers-color-scheme: dark)');
  dark.addEventListener('change', repaint);

  renderer.setAnimationLoop(() => {
    const now = performance.now();
    rig.update(now);
    const isStill = calm.matches;
    const glow = isStill ? 0 : (Math.sin(now / 520) + 1) / 2;
    for (const material of pulsing) {
      material.emissive.copy(colors.changed).multiplyScalar(0.22 * glow);
    }
    const hasFocus = state.selected !== null || hovered !== null;
    for (const { group, curve, dots, soft } of links) {
      if (!group.visible || !curve) continue;
      for (const dot of dots) {
        dot.visible = !isStill && !(soft && hasFocus);
        if (dot.visible) {
          curve.getPoint((now / 2600 + Number(dot.userData['offset'])) % 1, dot.position);
        }
      }
    }
    renderer.render(scene, camera);
    placeLabels({
      floors: floorViews,
      blocks: [...blocks.values()],
      ...{ state, hovered },
      showAll: model.showAllLinks,
    });
    suggest();
  });

  return {
    /** Shows another level. The camera starts at `from` and moves away to the whole. */
    setModel(next: SceneModel, { from = null as string | null, keepCamera = false } = {}): void {
      model = next;
      build();
      layout();
      look();
      if (keepCamera) return;
      angle = state.flat ? 'flat' : (angle ?? 'normal');
      rig.go(angle, { flat: state.flat, startAt: blocks.get(from ?? '') ?? null });
      rig.hold();
    },
    setTimeline(next: Timeline): void {
      timeline = next;
      look();
    },
    setState(next: SceneState): void {
      const isStretched = next.spread !== state.spread || next.rise !== state.rise;
      state = next;
      if (isStretched) layout();
      look();
    },
    /** Null keeps the angle and only makes everything fit. */
    go(next: ViewAngle | null): void {
      angle = next;
      rig.go(next, { flat: state.flat });
    },
    zoom: pointer.zoomCenter,
    /** For things that lie over the canvas, so that the wheel works there too. */
    wheel: pointer.onWheel,
    hold: rig.hold,
    dive(id: string, onEnd: () => void): void {
      const target = blocks.get(id);
      if (target) rig.dive(target, onEnd);
      else onEnd();
    },
    dispose(): void {
      renderer.setAnimationLoop(null);
      pointer.dispose();
      observer.disconnect();
      themes.disconnect();
      dark.removeEventListener('change', repaint);
      rig.dispose();
      disposeTree(scene, sharedGeometries);
      palette.dispose();
      renderer.dispose();
      canvas.remove();
      labels.replaceChildren();
    },
  };
}
export type SceneHandle = ReturnType<typeof createScene>;
