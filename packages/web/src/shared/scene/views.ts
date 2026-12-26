import {
  BackSide,
  BoxGeometry,
  BufferGeometry,
  CatmullRomCurve3,
  ConeGeometry,
  CubicBezierCurve3,
  CylinderGeometry,
  EdgesGeometry,
  ExtrudeGeometry,
  Group,
  LineDashedMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Shape,
  SphereGeometry,
  TubeGeometry,
  Vector3,
  type Material,
  type Object3D,
} from 'three';
import {
  BLOCK_WIDTH,
  blockHeight,
  slabHeight,
  type BlockPlace,
  type FloorPlace,
} from './layout';
import type { SceneBlock, SceneLink, SceneSlab } from './types';

export const matte = (transparent = false): MeshStandardMaterial =>
  new MeshStandardMaterial({ roughness: 0.86, metalness: 0, transparent });

/** Frees what was made for one level. Shared geometries and materials are passed in `keep`. */
export function disposeTree(root: Object3D, keep: ReadonlySet<unknown> = new Set()): void {
  root.traverse((item) => {
    const { geometry, material } = item as Partial<Mesh>;
    if (geometry && !keep.has(geometry)) geometry.dispose();
    for (const one of [material ?? []].flat() as Material[]) if (!keep.has(one)) one.dispose();
  });
}

/** A slab with slightly rounded edges, standing on the ground. */
function slabGeometry(height: number): ExtrudeGeometry {
  const bevel = Math.min(0.06, height / 4);
  const half = BLOCK_WIDTH / 2 - bevel;
  const shape = new Shape();
  shape.moveTo(-half, -half);
  shape.lineTo(half, -half);
  shape.lineTo(half, half);
  shape.lineTo(-half, half);
  const geometry = new ExtrudeGeometry(shape, {
    depth: height - 2 * bevel,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 3,
    curveSegments: 1,
  });
  geometry.translate(0, 0, bevel);
  geometry.rotateX(-Math.PI / 2);
  return geometry;
}

export interface SlabView {
  slab: SceneSlab;
  height: number;
  mesh: Mesh<ExtrudeGeometry, MeshStandardMaterial>;
  outline: LineSegments<EdgesGeometry, LineDashedMaterial>;
}

export interface BlockView {
  block: SceneBlock;
  place: BlockPlace;
  group: Group;
  slabs: SlabView[];
  twig: Mesh<BufferGeometry, MeshStandardMaterial> | null;
  pad: Mesh<CylinderGeometry, MeshStandardMaterial> | null;
  label: HTMLSpanElement;
  /** The word after the name. */
  word: HTMLElement;
  /** Only for blocks that nobody uses. */
  cut: Mesh<BufferGeometry, MeshBasicMaterial> | null;
  out: LinkView[];
  in: LinkView[];
  /** Current state, set by the scene. */
  now: Vector3;
  top: number;
  /** How much higher the name stands. */
  lift: number;
  lit: boolean;
  /** How far the change of this block has gone, from 0 to 1. */
  progress: number;
}

export interface LinkView {
  link: SceneLink;
  from: BlockView;
  to: BlockView;
  group: Group;
  tube: Mesh<BufferGeometry, MeshBasicMaterial>;
  /** The same tube, faintly visible through blocks. */
  through: Mesh<BufferGeometry, MeshBasicMaterial>;
  tip: Mesh<ConeGeometry, MeshBasicMaterial>;
  dots: Mesh<SphereGeometry, MeshBasicMaterial>[];
  curve: CubicBezierCurve3 | null;
  isStale: boolean;
  soft: boolean;
}

export const dotGeometry = new SphereGeometry(0.13, 10, 8);
export const tipGeometry = new ConeGeometry(0.24, 0.62, 14);
const dashGeometry = new CylinderGeometry(0.06, 0.06, 0.24, 8);
const barGeometry = new BoxGeometry(1, 0.1, 0.1);
export const sharedGeometries: ReadonlySet<unknown> = new Set([
  ...[dotGeometry, tipGeometry, dashGeometry, barGeometry],
]);
/** How much higher a name stands to leave room for the cut. */
export const CUT_HEIGHT = 1.45;

/** A dashed line up from a block with a bar at its end: nobody uses this code. */
function createCut(): Mesh<BufferGeometry, MeshBasicMaterial> {
  const cut = new Mesh<BufferGeometry, MeshBasicMaterial>(barGeometry, new MeshBasicMaterial());
  for (const y of [0.22, 0.62, 1.02]) {
    const dash = new Mesh(dashGeometry, cut.material);
    dash.position.y = y - 1.3;
    cut.add(dash);
  }
  return cut;
}

export function createBlockView(
  block: SceneBlock,
  { floor, isLowest }: FloorPlace,
  place: BlockPlace,
  scale: number,
  world: Group,
  label: HTMLSpanElement,
): BlockView {
  const shadowed = <T extends Mesh>(mesh: T): T => {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  };
  let twig: BlockView['twig'] = null;
  let pad: BlockView['pad'] = null;
  if (!floor.core && !floor.detached) {
    twig = shadowed(new Mesh(new BufferGeometry(), matte()));
    world.add(twig);
    if (!isLowest) {
      pad = shadowed(new Mesh(new CylinderGeometry(0.98, 0.86, 0.13, 4, 1), twig.material));
      world.add(pad);
    }
  }

  const group = new Group();
  world.add(group);
  const slabs = block.slabs.map((slab): SlabView => {
    const height = slabHeight(Math.max(slab.before, slab.after), scale);
    const mesh = shadowed(new Mesh(slabGeometry(height), matte(true)));
    mesh.userData['block'] = block.id;
    const box = new BoxGeometry(BLOCK_WIDTH, height, BLOCK_WIDTH).translate(0, height / 2, 0);
    const outline = new LineSegments(
      new EdgesGeometry(box),
      new LineDashedMaterial({ dashSize: 0.16, gapSize: 0.1 }),
    );
    box.dispose();
    outline.computeLineDistances();
    mesh.add(outline);
    group.add(mesh);
    return { slab, height, mesh, outline };
  });

  const word = document.createElement('b');
  word.hidden = true;
  label.append(word);
  const cut = block.dead?.isCut === true ? createCut() : null;
  if (cut) group.add(cut);

  return {
    ...{ block, place, group, slabs, twig, pad, label, word, cut },
    ...{ out: [], in: [], now: place.position, top: 0, lift: 0, lit: true, progress: 1 },
  };
}

export function createLinkView(
  link: SceneLink,
  from: BlockView,
  to: BlockView,
  world: Group,
): LinkView {
  const material = new MeshBasicMaterial({ transparent: true });
  const group = new Group();
  const tube = new Mesh(new BufferGeometry(), material);
  const through = new Mesh(
    tube.geometry,
    new MeshBasicMaterial({ transparent: true, depthTest: false, depthWrite: false }),
  );
  through.renderOrder = 5;
  const tip = new Mesh(tipGeometry, material);
  const dots = [0, 0.5].map((offset) => {
    const dot = new Mesh(dotGeometry, material);
    dot.userData['offset'] = offset;
    return dot;
  });
  group.add(tube, through, tip, ...dots);
  world.add(group);
  return {
    ...{ link, from, to, group, tube, through, tip, dots },
    ...{ curve: null, isStale: true, soft: false },
  };
}

/** Puts a block where the layout says, together with its branch. */
export function placeBlock(view: BlockView, floor: FloorPlace, place: BlockPlace): void {
  const { position, direction, turn } = place;
  view.place = place;
  view.now = position;
  view.group.position.copy(position);
  view.group.rotation.y = turn;
  if (view.pad) {
    view.pad.rotation.y = Math.PI / 4 + turn;
    view.pad.position.copy(position);
    view.pad.position.y -= 0.07;
  }
  if (!view.twig) return;
  const reach = Math.hypot(position.x, position.z);
  const point = (distance: number, y: number): Vector3 =>
    direction.clone().multiplyScalar(distance).setY(y);
  const { y, isLowest } = floor;
  const curve = new CatmullRomCurve3(
    isLowest
      ? [point(0.7, 0.5), point(reach * 0.5, 0.12), point(reach, 0.02)]
      : [
          point(0.2, y - 2.5),
          point(reach * 0.35, y - 1.75),
          point(reach * 0.78, y - 1),
          point(reach, y - 0.1),
        ],
  );
  view.twig.geometry.dispose();
  view.twig.geometry = new TubeGeometry(curve, 20, isLowest ? 0.13 : 0.11, 8);
}

/** Rebuilds the arc of a link. Costly, so only when the link is visible. */
export function bendLink(view: LinkView, flat: number, scale: number): void {
  const { link, from, to } = view;
  const end = ({ block, place }: BlockView): Vector3 =>
    place.position
      .clone()
      .setY(place.position.y + Math.max(0.35, blockHeight(block, scale) * 0.4));
  const push = ({ place }: BlockView, distance: number): Vector3 =>
    place.outward.clone().multiplyScalar(distance);
  const a = end(from);
  const b = end(to);
  const reach =
    from.block.floor === to.block.floor
      ? 2.2 + Math.abs(a.x - b.x) * 0.12 * flat
      : 2.6 + Math.abs(a.y - b.y) * 0.14;
  const curve = new CubicBezierCurve3(
    a.clone().add(push(from, BLOCK_WIDTH / 2)),
    a.clone().add(push(from, reach)),
    b.clone().add(push(to, reach)),
    b.clone().add(push(to, BLOCK_WIDTH / 2 + 0.5)),
  );
  const strong = link.bad || link.move;
  const thickness = 0.035 + Math.min(link.imports, 14) * 0.018 + (strong ? 0.04 : 0);
  const geometry = new TubeGeometry(curve, 40, thickness, 8);
  if (link.status === 'removed' || link.move) {
    // Every third ring of the tube is left out: that makes it dashed.
    const index = [...(geometry.index?.array ?? [])];
    geometry.setIndex(index.filter((_, at) => Math.floor(at / 48) % 3 < 2));
  }
  view.tube.geometry.dispose();
  view.tube.geometry = geometry;
  view.through.geometry = geometry;
  view.tip.position.copy(curve.getPoint(1));
  view.tip.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), curve.getTangent(1));
  view.curve = curve;
  view.isStale = false;
}

/** Outline around a block: a slightly bigger box seen from the inside. */
export function createHull(thickness: number) {
  const mesh = new Mesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial({ side: BackSide }));
  mesh.visible = false;
  return {
    mesh,
    wrap(view: BlockView): void {
      mesh.visible = view.group.visible;
      mesh.position.copy(view.now);
      mesh.position.y += view.top / 2;
      mesh.rotation.y = view.group.rotation.y;
      const width = BLOCK_WIDTH + thickness * 2;
      mesh.scale.set(width, view.top + thickness * 2, width);
    },
  };
}
