import { MOUSE, PerspectiveCamera, Plane, Spherical, TOUCH, Vector3, type Raycaster } from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { BLOCK_WIDTH, clamp, ease, mix, type Bounds, type FloorPlace } from './layout';
import type { ViewAngle } from './types';
import type { BlockView } from './views';

const FIELD_OF_VIEW = 26;
const TAN = Math.tan(((FIELD_OF_VIEW / 2) * Math.PI) / 180);
const FLIGHT = 900;
const DIVE = 420;
/** Wheels keep turning for a while, so zoom waits for a pause after a change of level. */
const HOLD = 1300;
const PAUSE = 220;
/** Pixels above and below the tree that are left for names. */
const NAME_ROOM = 34;
/** The same for names of floors at the sides. */
const SIDE_ROOM = 118;
/** Closer than this a small module would look huge. */
const NEAREST = 7 / TAN;

const ANGLES: Record<ViewAngle, [azimuth: number, polar: number]> = {
  flat: [0, 1.36],
  normal: [0.62, 1.27],
  front: [0, 1.5706],
  top: [0, 0.02],
};

interface Flight {
  from: Spherical;
  to: Spherical;
  fromTarget: Vector3;
  toTarget: Vector3;
  fromFlatness: number;
  toFlatness: number;
  start: number;
  duration: number;
  onEnd: (() => void) | null;
}

export interface CameraRigOptions {
  canvas: HTMLCanvasElement;
  size: { width: number; height: number };
  isCalm: () => boolean;
  bounds: () => Bounds;
  /** Points that have to fit into the view. */
  corners: () => Vector3[];
  /** The floor that is opened, if any. */
  focus: () => FloorPlace | null;
  /** Unfolds the tree while the camera flies. */
  onFlatness: (value: number) => void;
  /** The person took over. */
  onHand: () => void;
}

interface FlyOptions {
  instant?: boolean;
  flat?: boolean;
  /** Start close: at this block, or in the middle of the tree when it is null. */
  startAt?: BlockView | null;
}

export function createCameraRig(options: CameraRigOptions) {
  const { canvas, size, isCalm, bounds, corners, focus, onFlatness, onHand } = options;
  const camera = new PerspectiveCamera(FIELD_OF_VIEW, 1, 0.5, 1600);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.maxPolarAngle = 1.5706;
  controls.minDistance = 3;
  controls.maxDistance = 900;
  controls.enableZoom = false;
  controls.touches.TWO = null;
  controls.target.set(0, 11, 0);

  const place = (radius: number, phi: number, theta: number): void => {
    camera.position.setFromSpherical(new Spherical(radius, phi, theta)).add(controls.target);
  };
  place(60, ANGLES.normal[1], ANGLES.normal[0]);

  let flight: Flight | null = null;
  let flatness = 0;
  let isFlat = false;
  let hasMoved = false;
  let hasZoomed = false;
  let heldUntil = 0;
  let lastZoom = 0;

  const spherical = (): Spherical =>
    new Spherical().setFromVector3(camera.position.clone().sub(controls.target));

  const middle = (view: BlockView): Vector3 => view.now.clone().setY(view.now.y + view.top / 2);

  /** Where to look and from how far, so that everything and the names around it fit. */
  const fit = (phi: number, theta: number): { radius: number; height: number } => {
    const eye = new Vector3().setFromSphericalCoords(1, phi, theta);
    const right = new Vector3(Math.cos(theta), 0, -Math.sin(theta));
    const up = eye.clone().cross(right);
    const side = Math.min(SIDE_ROOM, size.width * 0.16);
    const wide = TAN * (size.width / size.height) * (1 - (2 * side) / size.width);
    const tall = TAN * Math.max(0.3, 1 - (2 * NAME_ROOM) / size.height);
    const points = corners().map((point) => ({
      x: Math.abs(point.dot(right)),
      y: point.dot(up),
      depth: point.dot(eye),
    }));

    // How far to stand because of the highest, the lowest and the widest points.
    const measure = (height: number): [above: number, below: number, aside: number] => {
      const result: [number, number, number] = [0, 0, 0];
      for (const point of points) {
        const y = point.y - height * up.y;
        const depth = point.depth - height * eye.y;
        result[0] = Math.max(result[0], y / tall + depth);
        result[1] = Math.max(result[1], -y / tall + depth);
        result[2] = Math.max(result[2], point.x / wide + depth);
      }
      return result;
    };
    const { top } = bounds();
    let height = top * 0.42;
    if (up.y > 0.5) {
      let low = 0;
      let high = top + 10;
      for (let step = 0; step < 24; step += 1) {
        height = (low + high) / 2;
        const [above, below] = measure(height);
        if (above > below) low = height;
        else high = height;
      }
    }
    return { radius: Math.max(NEAREST, ...measure(height)), height };
  };
  /** The usual distance, for limits of zoom. */
  const usualDistance = (): number => fit(ANGLES[isFlat ? 'flat' : 'normal'][1], spherical().theta).radius;

  const setFlatness = (value: number): void => {
    if (value === flatness) return;
    flatness = value;
    onFlatness(value);
  };

  /** Flies to a preset angle; without one keeps the angle and makes everything fit. */
  const go = (
    view: ViewAngle | null,
    { instant = false, flat = isFlat, startAt }: FlyOptions = {},
  ): void => {
    hasMoved = hasZoomed = false;
    isFlat = flat;
    let from = spherical();
    let fromTarget = controls.target.clone();
    const [azimuth, polar] = view ? ANGLES[view] : [from.theta, from.phi];
    const folded = flatness;
    // The goal is measured on the unfolded tree, and only then does the unfolding start.
    setFlatness(flat ? 1 : 0);
    const goal = fit(polar, azimuth);
    const { height } = goal;
    const radius = view ? goal.radius : Math.max(from.radius, goal.radius);
    const toTarget = view ? new Vector3(0, height, 0) : fromTarget.clone().setY(height);
    const isInstant = instant || isCalm();

    const turn = azimuth - from.theta;
    const theta = from.theta + Math.atan2(Math.sin(turn), Math.cos(turn));
    if (startAt !== undefined && !isInstant) {
      fromTarget = startAt ? middle(startAt) : toTarget.clone();
      from = new Spherical(startAt ? 13 : radius * 0.55, polar, theta);
    } else if (!isInstant) setFlatness(folded);

    flight = {
      ...{ from, fromTarget, toTarget },
      to: new Spherical(radius, polar, theta),
      fromFlatness: flatness,
      toFlatness: flat ? 1 : 0,
      start: performance.now(),
      duration: isInstant ? 0 : FLIGHT,
      onEnd: null,
    };
    update(performance.now());
    controls.enableRotate = !flat;
    controls.mouseButtons.LEFT = flat ? MOUSE.PAN : MOUSE.ROTATE;
    controls.touches.ONE = flat ? TOUCH.PAN : TOUCH.ROTATE;
  };

  /** Ignores the wheel until it has rested. */
  const hold = (): void => {
    heldUntil = performance.now() + HOLD;
    lastZoom = performance.now();
  };

  const dive = (view: BlockView, onEnd: () => void): void => {
    if (isCalm() || !view.group.visible) {
      onEnd();
      return;
    }
    hold();
    const from = spherical();
    flight = {
      from,
      to: new Spherical(9, from.phi, from.theta),
      fromTarget: controls.target.clone(),
      toTarget: middle(view),
      fromFlatness: flatness,
      toFlatness: flatness,
      start: performance.now(),
      duration: DIVE,
      onEnd,
    };
  };

  const takeOver = (): void => {
    if (flight) setFlatness(isFlat ? 1 : 0);
    flight = null;
    hasMoved = true;
    onHand();
  };
  controls.addEventListener('start', takeOver);

  /** Share of the height of the scene that a block takes. */
  const share = (view: BlockView): number =>
    BLOCK_WIDTH / (2 * TAN * camera.position.distanceTo(middle(view)));

  /** Zooms to the block under the pointer, or to the point there. Never changes the level. */
  const zoom = (factor: number, aim: BlockView | null, raycaster: Raycaster): void => {
    const now = performance.now();
    if (now < heldUntil) {
      const hasPaused = now - lastZoom > PAUSE && !flight;
      lastZoom = now;
      if (!hasPaused) return;
      heldUntil = 0;
    }
    lastZoom = now;
    takeOver();
    hasZoomed = true;
    const offset = camera.position.clone().sub(controls.target);
    if (factor < 1) {
      let point = aim ? middle(aim) : null;
      if (!point) {
        const plane = new Plane().setFromNormalAndCoplanarPoint(
          offset.clone().normalize(),
          controls.target,
        );
        point = raycaster.ray.intersectPlane(plane, new Vector3()) ?? controls.target.clone();
      }
      const room = Math.max(0, 1 - 9 / offset.length());
      if (!aim && room === 0) return;
      const scale = aim
        ? Math.min(1, Math.max(factor, share(aim) / 0.36))
        : Math.max(factor, 1 - room);
      camera.position.sub(point).multiplyScalar(scale).add(point);
      controls.target.sub(point).multiplyScalar(scale).add(point);
      return;
    }
    const floor = focus();
    const home = new Vector3(0, floor ? floor.y + 0.5 : bounds().top * 0.495, 0);
    controls.target.lerp(home, Math.min(1, (factor - 1) * 1.6));
    const limit = usualDistance() * (floor ? 1.5 : 2);
    camera.position
      .copy(controls.target)
      .add(offset.setLength(Math.min(offset.length() * factor, limit)));
  };

  const pan = (x: number, y: number): void => {
    if (flight || performance.now() < heldUntil) return;
    const unit = (camera.position.distanceTo(controls.target) * 2 * TAN) / size.height;
    const move = new Vector3()
      .setFromMatrixColumn(camera.matrix, 0)
      .multiplyScalar(-x * unit)
      .add(new Vector3().setFromMatrixColumn(camera.matrix, 1).multiplyScalar(y * unit));
    camera.position.add(move);
    controls.target.add(move);
  };

  const turn = (angle: number): void => {
    const { radius, phi, theta } = spherical();
    place(radius, phi, theta + angle);
  };

  function update(now: number): void {
    if (flight) {
      const { from, to, fromTarget, toTarget, fromFlatness, toFlatness, onEnd } = flight;
      const passed = flight.duration === 0 ? 1 : clamp((now - flight.start) / flight.duration);
      const k = ease(passed);
      setFlatness(mix(fromFlatness, toFlatness, passed));
      controls.target.lerpVectors(fromTarget, toTarget, k);
      place(
        mix(from.radius, to.radius, k),
        mix(from.phi, to.phi, k),
        mix(from.theta, to.theta, k),
      );
      if (passed >= 1) {
        flight = null;
        onEnd?.();
      }
    }
    controls.update();
  }

  return {
    ...{ camera, controls, go, dive, hold, zoom, pan, turn, update, share },
    resize(): void {
      camera.aspect = size.width / size.height;
      camera.updateProjectionMatrix();
    },
    /** Zoomed far enough out to offer the level above. */
    isFarOut: () => camera.position.distanceTo(controls.target) > usualDistance() * 1.2,
    hasMoved: () => hasMoved,
    /** Buttons are offered only after the person has zoomed. */
    canOffer: () => hasZoomed && flight === null,
    dispose: () => controls.dispose(),
  };
}
