import { Raycaster, Vector2, Vector3, type PerspectiveCamera } from 'three';
import { clamp } from './layout';
import type { BlockView } from './views';

/** A block this close to the pointer, in pixels, is taken as the aim of a zoom. */
const MAGNET = 44;
/** A pointer that moved less than this, in pixels, was a click. */
const CLICK = 6;

export interface PointerOptions {
  canvas: HTMLCanvasElement;
  camera: PerspectiveCamera;
  blocks: () => ReadonlyMap<string, BlockView>;
  onHover: (view: BlockView | null) => void;
  onPick: (view: BlockView | null) => void;
  onEnter: (view: BlockView) => void;
  onZoom: (factor: number, target: BlockView | null, raycaster: Raycaster) => void;
  onPan: (x: number, y: number) => void;
  onTurn: (angle: number) => void;
}

interface Pinch {
  x: number;
  y: number;
  distance: number;
}

function readPinch({ touches }: TouchEvent): Pinch | null {
  const [a, b] = touches;
  if (!a || !b || touches.length !== 2) return null;
  return {
    x: (a.clientX + b.clientX) / 2,
    y: (a.clientY + b.clientY) / 2,
    distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
  };
}

/** Mouse, touch and keys on the canvas. Turning the tree is left to the camera controls. */
export function listenPointer(options: PointerOptions) {
  const { canvas, camera, blocks, onHover, onPick, onEnter, onZoom, onPan, onTurn } = options;
  const raycaster = new Raycaster();
  const pointer = new Vector2();
  const point = new Vector3();
  const abort = new AbortController();
  let hovered: BlockView | null = null;
  let pressed: [x: number, y: number] | null = null;
  let pinch: Pinch | null = null;

  const isActive = (view: BlockView): boolean => view.group.visible && view.lit;

  /** Middle of a block in the coordinates of the screen, from -1 to 1. Reused by every call. */
  const project = (view: BlockView): Vector3 =>
    point.copy(view.now).setY(view.now.y + view.top / 2).project(camera);

  const blockAt = (x: number, y: number): BlockView | null => {
    camera.updateMatrixWorld();
    const box = canvas.getBoundingClientRect();
    pointer.set(((x - box.left) / box.width) * 2 - 1, 1 - ((y - box.top) / box.height) * 2);
    raycaster.setFromCamera(pointer, camera);
    const targets = [...blocks().values()]
      .filter(isActive)
      .flatMap((view) => view.slabs.map((slab) => slab.mesh));
    const [hit] = raycaster.intersectObjects(targets, false);
    return blocks().get(String(hit?.object.userData['block'])) ?? null;
  };

  const nearestBlock = (x: number, y: number): BlockView | null => {
    const box = canvas.getBoundingClientRect();
    let best: BlockView | null = null;
    let least = MAGNET;
    for (const view of blocks().values()) {
      if (!isActive(view)) continue;
      const at = project(view);
      const away = Math.hypot(
        box.left + ((at.x + 1) / 2) * box.width - x,
        box.top + ((1 - at.y) / 2) * box.height - y,
      );
      if (at.z >= 1 || away >= least) continue;
      least = away;
      best = view;
    }
    return best;
  };

  const zoomAt = (x: number, y: number, factor: number): void =>
    onZoom(factor, blockAt(x, y) ?? (factor < 1 ? nearestBlock(x, y) : null), raycaster);
  const zoomCenter = (factor: number): void => {
    const box = canvas.getBoundingClientRect();
    zoomAt(box.left + box.width / 2, box.top + box.height / 2, factor);
  };

  const hover = (view: BlockView | null): void => {
    if (view === hovered) return;
    hovered = view;
    canvas.style.cursor = view ? 'pointer' : '';
    onHover(view);
  };

  const listen = <K extends keyof HTMLElementEventMap>(
    type: K,
    handler: (event: HTMLElementEventMap[K]) => void,
  ): void => canvas.addEventListener(type, handler, { signal: abort.signal, passive: false });

  listen('pointermove', (event) => {
    if (event.buttons === 0 && event.pointerType !== 'touch') {
      hover(blockAt(event.clientX, event.clientY));
    }
  });
  listen('pointerleave', () => hover(null));
  listen('pointerdown', (event) => {
    pressed = [event.clientX, event.clientY];
  });
  listen('pointerup', (event) => {
    const [x, y] = pressed ?? [Infinity, Infinity];
    pressed = null;
    if (Math.hypot(event.clientX - x, event.clientY - y) < CLICK) {
      onPick(blockAt(event.clientX, event.clientY));
    }
  });
  listen('dblclick', (event) => {
    const view = blockAt(event.clientX, event.clientY);
    if (view) onEnter(view);
  });
  listen('keydown', (event) => {
    if (event.key === '+' || event.key === '=') zoomCenter(0.8);
    else if (event.key === '-') zoomCenter(1.25);
    else if (event.key === 'ArrowLeft') onTurn(-0.15);
    else if (event.key === 'ArrowRight') onTurn(0.15);
    else return;
    event.preventDefault();
  });

  const onWheel = (event: WheelEvent): void => {
    event.preventDefault();
    const unit = event.deltaMode === 1 ? 33 : event.deltaMode === 2 ? 400 : 1;
    // Browsers report a pinch on a touchpad as a wheel with Ctrl.
    const speed = event.ctrlKey ? 0.009 : 0.0018;
    zoomAt(event.clientX, event.clientY, Math.exp(clamp(event.deltaY * unit, -160, 160) * speed));
  };
  listen('wheel', onWheel);

  listen('touchstart', (event) => {
    pinch = readPinch(event);
  });
  listen('touchmove', (event) => {
    const next = readPinch(event);
    if (!pinch || !next) return;
    event.preventDefault();
    onPan(next.x - pinch.x, next.y - pinch.y);
    zoomAt(next.x, next.y, pinch.distance / next.distance);
    pinch = next;
  });
  listen('touchend', () => {
    pinch = null;
  });

  return { project, zoomCenter, onWheel, dispose: () => abort.abort() };
}
