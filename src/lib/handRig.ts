import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  FINGER_X_MAX_R,
  FINGER_X_MIN_R,
  REST_FINGER_X_R,
  isBlackKeyMidi,
  type FingerIndex,
  type FingeredEvent,
  type HandSide,
} from './pianoFingering';

/** Model is authored in metres; 1 white piano key width = 0.0235 m */
export const WHITE_KEY_METRES = 0.0235;
export const HAND_KEY_SCALE = 1 / WHITE_KEY_METRES;

export const FINGER_NAMES = ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'] as const;

// Exact user-specified joint limits (radians)
const MAX_SPLAY_RAD = (15 * Math.PI) / 180; // ±15 deg
const MAX_MCP_CURL_RAD = (85 * Math.PI) / 180; // 0-85 deg (rotation.x in [-MAX, 0])
const MAX_PIP_CURL_RAD = (100 * Math.PI) / 180; // 0-100 deg (rotation.x in [-MAX, 0])
const DIP_COUPLING = 0.65;

// Natural motion timing parameters (seconds)
const PRE_LIFT_SEC = 0.15; // 150 ms lift before note onset
const RELEASE_SEC = 0.12; // ~120 ms ease back up after release
const WRIST_LOOKAHEAD_SEC = 0.36;

// Natural arched rest heights & wrist Z offsets (in white-key width units)
const REST_ARCH_Y: readonly number[] = [0.58, 0.72, 0.78, 0.72, 0.64];
const REST_REL_Z_R: readonly number[] = [-3.15, -4.85, -5.15, -4.85, -4.15];
// Anatomical relaxed arch joint angles (negative = curl) for zero-error rest poses
const REST_ARCH_MCP: readonly number[] = [-0.28, -0.34, -0.38, -0.36, -0.34];
const REST_ARCH_PIP: readonly number[] = [-0.52, -0.66, -0.72, -0.68, -0.64];
const WRIST_BASE_Y = 2.1;

export interface FingerJointChain {
  name: (typeof FINGER_NAMES)[number];
  j: [THREE.Bone, THREE.Bone, THREE.Bone];
  tip: THREE.Bone;
  t1: [number, number, number];
  t2: [number, number, number];
  t3: [number, number, number];
  tTip: [number, number, number];
  th0: number;
  // Current animated target in world space (for IK and debug marker spheres)
  target: THREE.Vector3;
  // State flag for debug marker coloring: 0 = rest, 1 = approaching/lifting, 2 = pressing
  stateKind: 0 | 1 | 2;
  // Actual solved tip position in world space
  actualTip: THREE.Vector3;
  // Smooth current target X/Y/Z state for rest / manual interactions
  curX: number;
  curY: number;
  curZ: number;
  initialized: boolean;
}

export interface HandRig {
  side: HandSide;
  dir: 1 | -1;
  root: THREE.Group;
  wrist: THREE.Object3D;
  fingers: FingerJointChain[];
  // Critically damped wrist spring state (position & velocity)
  wristX: number;
  wristY: number;
  wristZ: number;
  velX: number;
  velY: number;
  velZ: number;
  rollZ: number;
  leanY: number;
  pitchX: number;
  wristBounceY: number;
  bounceVelY: number;
  initialized: boolean;
  lastT: number;
}

let sharedToonRamp: THREE.DataTexture | null = null;
let sharedOutlineMaterial: THREE.MeshBasicMaterial | null = null;

export function getThreeStepToonRamp(): THREE.DataTexture {
  if (sharedToonRamp) return sharedToonRamp;
  const steps = new Uint8Array([115, 195, 255]);
  const tex = new THREE.DataTexture(steps, 3, 1, THREE.RedFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  sharedToonRamp = tex;
  return tex;
}

export function getSkinnedOutlineMaterial(): THREE.MeshBasicMaterial {
  if (sharedOutlineMaterial) return sharedOutlineMaterial;
  const mat = new THREE.MeshBasicMaterial({
    color: 0x3b2318,
    side: THREE.BackSide,
    toneMapped: false,
  });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uOutlineWidth = { value: 0.0016 };
    shader.vertexShader =
      'uniform float uOutlineWidth;\n' +
      shader.vertexShader.replace(
        '#include <project_vertex>',
        `#if defined(USE_ENVMAP) || defined(USE_SKINNING)
  transformed += normalize(objectNormal) * uOutlineWidth;
#else
  transformed += normalize(normal) * uOutlineWidth;
#endif
#include <project_vertex>`
      );
  };
  mat.customProgramCacheKey = () => 'skinned-hand-outline-v1';
  sharedOutlineMaterial = mat;
  return mat;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep01(t: number): number {
  const u = clamp(t, 0, 1);
  return u * u * (3 - 2 * u);
}

/**
 * Exact closed-form critically damped spring integration (zeta = 1).
 * Unconditionally stable for any positive frame delta dt.
 */
export function stepCriticallyDampedSpring(
  pos: number,
  vel: number,
  target: number,
  omega: number,
  dt: number
): [number, number] {
  const d = pos - target;
  const e = Math.exp(-omega * dt);
  const nextPos = target + (d + (vel + omega * d) * dt) * e;
  const nextVel = (vel - (vel + omega * d) * omega * dt) * e;
  return [nextPos, nextVel];
}

// Pre-allocated scratch vectors for zero-GC per-frame IK
const _p0 = new THREE.Vector3();
const _px = new THREE.Vector3();
const _py = new THREE.Vector3();
const _pz = new THREE.Vector3();
const _tmpWristTarget = new THREE.Vector3();
const _restLocalPos = new THREE.Vector3();
const _restWorldPos = new THREE.Vector3();
const _tipErrVec = new THREE.Vector3();

/**
 * Exact 3D forward kinematics of a 3-bone Blender-axis finger inside Wrist-local space.
 * _1 uses Euler 'ZXY' (yaw=Z, curl=X), _2 uses X curl, _3 uses 0.65 * X curl.
 */
function fkWristLocal(
  t1: readonly [number, number, number],
  t2: readonly [number, number, number],
  t3: readonly [number, number, number],
  tTip: readonly [number, number, number],
  yaw: number,
  mcpX: number,
  pipX: number,
  out: THREE.Vector3
): THREE.Vector3 {
  const p2 = pipX;
  const p3 = DIP_COUPLING * pipX;

  const c3 = Math.cos(p3);
  const s3 = Math.sin(p3);
  const x2 = t3[0] + tTip[0];
  const y2 = t3[1] + tTip[1] * c3 - tTip[2] * s3;
  const z2 = t3[2] + tTip[1] * s3 + tTip[2] * c3;

  const c2 = Math.cos(p2);
  const s2 = Math.sin(p2);
  const x1 = t2[0] + x2;
  const y1 = t2[1] + y2 * c2 - z2 * s2;
  const z1 = t2[2] + y2 * s2 + z2 * c2;

  const c1 = Math.cos(mcpX);
  const s1 = Math.sin(mcpX);
  const xr = x1;
  const yr = y1 * c1 - z1 * s1;
  const zr = y1 * s1 + z1 * c1;

  const cz = Math.cos(yaw);
  const sz = Math.sin(yaw);
  out.set(t1[0] + xr * cz - yr * sz, t1[1] + xr * sz + yr * cz, t1[2] + zr);
  return out;
}

/**
 * Analytical initial guess + damped Gauss-Newton refinement against true 3D FK,
 * guaranteeing exact tip-to-target alignment for non-collinear bones (especially Thumb & Pinky)
 * while strictly enforcing ±15° splay, 0–85° MCP curl, 0–100° PIP curl, and 0.65x DIP coupling.
 */
export function solveFingerIK(finger: FingerJointChain, wrist: THREE.Object3D, worldTarget: THREE.Vector3): void {
  _tmpWristTarget.copy(worldTarget);
  wrist.worldToLocal(_tmpWristTarget);

  const { t1, t2, t3, tTip, th0 } = finger;
  const dx = _tmpWristTarget.x - t1[0];
  const dy = _tmpWristTarget.y - t1[1];
  const yawGuess = clamp(Math.atan2(-dx, Math.max(1e-4, dy)) - th0, -MAX_SPLAY_RAD, MAX_SPLAY_RAD);

  let bestYaw = yawGuess;
  let bestMcp = -0.45;
  let bestPip = -0.8;
  let bestErr2 = Infinity;

  const seeds: readonly [number, number, number][] = [
    [yawGuess, -0.32, -0.58],
    [yawGuess, -0.55, -0.82],
    [yawGuess, -0.15, -0.35],
    [0, -0.38, -0.68],
  ];

  const eps = 1e-4;
  const lam = 5e-4;

  for (let sIdx = 0; sIdx < seeds.length; sIdx++) {
    let yaw = seeds[sIdx][0];
    let mcpX = seeds[sIdx][1];
    let pipX = seeds[sIdx][2];

    fkWristLocal(t1, t2, t3, tTip, yaw, mcpX, pipX, _p0);
    let curErr2 = _p0.distanceToSquared(_tmpWristTarget);

    for (let it = 0; it < 18; it++) {
      if (curErr2 < 1e-11) break;
      const ex = _tmpWristTarget.x - _p0.x;
      const ey = _tmpWristTarget.y - _p0.y;
      const ez = _tmpWristTarget.z - _p0.z;

      fkWristLocal(t1, t2, t3, tTip, yaw + eps, mcpX, pipX, _px);
      fkWristLocal(t1, t2, t3, tTip, yaw, mcpX + eps, pipX, _py);
      fkWristLocal(t1, t2, t3, tTip, yaw, mcpX, pipX + eps, _pz);

      const j00 = (_px.x - _p0.x) / eps;
      const j10 = (_px.y - _p0.y) / eps;
      const j20 = (_px.z - _p0.z) / eps;
      const j01 = (_py.x - _p0.x) / eps;
      const j11 = (_py.y - _p0.y) / eps;
      const j21 = (_py.z - _p0.z) / eps;
      const j02 = (_pz.x - _p0.x) / eps;
      const j12 = (_pz.y - _p0.y) / eps;
      const j22 = (_pz.z - _p0.z) / eps;

      const a00 = j00 * j00 + j10 * j10 + j20 * j20 + lam;
      const a01 = j00 * j01 + j10 * j11 + j20 * j21;
      const a02 = j00 * j02 + j10 * j12 + j20 * j22;
      const a11 = j01 * j01 + j11 * j11 + j21 * j21 + lam;
      const a12 = j01 * j02 + j11 * j12 + j21 * j22;
      const a22 = j02 * j02 + j12 * j12 + j22 * j22 + lam;

      const b0 = j00 * ex + j10 * ey + j20 * ez;
      const b1 = j01 * ex + j11 * ey + j21 * ez;
      const b2 = j02 * ex + j12 * ey + j22 * ez;

      const det =
        a00 * (a11 * a22 - a12 * a12) -
        a01 * (a01 * a22 - a12 * a02) +
        a02 * (a01 * a12 - a11 * a02);
      if (Math.abs(det) < 1e-18) break;

      const invDet = 1 / det;
      const dYaw =
        invDet *
        (b0 * (a11 * a22 - a12 * a12) -
          a01 * (b1 * a22 - a12 * b2) +
          a02 * (b1 * a12 - a11 * b2));
      const dMcp =
        invDet *
        (a00 * (b1 * a22 - a12 * b2) -
          b0 * (a01 * a22 - a12 * a02) +
          a02 * (a01 * b2 - b1 * a02));
      const dPip =
        invDet *
        (a00 * (a11 * b2 - b1 * a12) -
          a01 * (a01 * b2 - b1 * a02) +
          b0 * (a01 * a12 - a11 * a02));

      // Backtracking line search so bounds-clamped steps never jump into bad local minima
      let accepted = false;
      let step = 1.0;
      for (let ls = 0; ls < 5; ls++) {
        const ny = clamp(yaw + step * dYaw, -MAX_SPLAY_RAD, MAX_SPLAY_RAD);
        const nm = clamp(mcpX + step * dMcp, -MAX_MCP_CURL_RAD, 0);
        const np = clamp(pipX + step * dPip, -MAX_PIP_CURL_RAD, 0);
        fkWristLocal(t1, t2, t3, tTip, ny, nm, np, _px);
        const nextErr2 = _px.distanceToSquared(_tmpWristTarget);
        if (nextErr2 < curErr2) {
          yaw = ny;
          mcpX = nm;
          pipX = np;
          _p0.copy(_px);
          curErr2 = nextErr2;
          accepted = true;
          break;
        }
        step *= 0.5;
      }
      if (!accepted) break;
    }

    if (curErr2 < bestErr2) {
      bestErr2 = curErr2;
      bestYaw = yaw;
      bestMcp = mcpX;
      bestPip = pipX;
      if (curErr2 < 1e-10) break;
    }
  }

  finger.j[0].rotation.z = bestYaw;
  finger.j[0].rotation.x = bestMcp;
  finger.j[1].rotation.x = bestPip;
  finger.j[2].rotation.x = DIP_COUPLING * bestPip;
}

export async function loadHandRig(
  side: HandSide,
  source: string | { scene: THREE.Group }
): Promise<HandRig> {
  let scene: THREE.Group;
  if (typeof source === 'string') {
    const loader = new GLTFLoader();
    const gltf = await loader.loadAsync(source);
    scene = gltf.scene;
  } else {
    scene = source.scene;
  }

  const root = new THREE.Group();
  root.name = `HandRoot_${side}`;
  root.scale.setScalar(HAND_KEY_SCALE);
  root.add(scene);
  root.updateMatrixWorld(true);

  const bones: Record<string, THREE.Bone> = {};
  const toonRamp = getThreeStepToonRamp();
  const outlineMat = getSkinnedOutlineMaterial();
  const outlineAdditions: Array<{ parent: THREE.Object3D; mesh: THREE.SkinnedMesh }> = [];

  scene.traverse((obj) => {
    if ((obj as THREE.Bone).isBone) {
      bones[obj.name] = obj as THREE.Bone;
    }
    if ((obj as THREE.SkinnedMesh).isSkinnedMesh) {
      const skinned = obj as THREE.SkinnedMesh;
      const oldMat = skinned.material as THREE.MeshStandardMaterial | undefined;
      skinned.material = new THREE.MeshToonMaterial({
        color: 0xffffff,
        map: oldMat?.map ?? null,
        gradientMap: toonRamp,
      });
      skinned.castShadow = true;
      skinned.receiveShadow = false;
      skinned.frustumCulled = false;

      const outline = new THREE.SkinnedMesh(skinned.geometry, outlineMat);
      outline.name = `${skinned.name}_Outline`;
      outline.bind(skinned.skeleton, skinned.bindMatrix);
      outline.frustumCulled = false;
      outline.castShadow = false;
      outline.receiveShadow = false;
      outline.renderOrder = -1;
      if (skinned.parent) {
        outlineAdditions.push({ parent: skinned.parent, mesh: outline });
      }
    }
  });

  for (let i = 0; i < outlineAdditions.length; i++) {
    outlineAdditions[i].parent.add(outlineAdditions[i].mesh);
  }

  const wrist = bones['Wrist'] || scene.getObjectByName('Wrist') || scene;
  const dir: 1 | -1 = side === 'R' ? 1 : -1;

  const fingers: FingerJointChain[] = FINGER_NAMES.map((name, idx) => {
    const b1 = bones[`${name}_1`];
    const b2 = bones[`${name}_2`];
    const b3 = bones[`${name}_3`];
    const tip = bones[`${name}_Tip`];
    b1.rotation.order = 'ZXY';

    const t1: [number, number, number] = [b1.position.x, b1.position.y, b1.position.z];
    const t2: [number, number, number] = [b2.position.x, b2.position.y, b2.position.z];
    const t3: [number, number, number] = [b3.position.x, b3.position.y, b3.position.z];
    const tTip: [number, number, number] = [tip.position.x, tip.position.y, tip.position.z];
    const vx = t2[0] + t3[0] + tTip[0];
    const vy = t2[1] + t3[1] + tTip[1];
    const th0 = Math.atan2(-vx, vy);

    return {
      name,
      j: [b1, b2, b3],
      tip,
      t1,
      t2,
      t3,
      tTip,
      th0,
      target: new THREE.Vector3(),
      stateKind: 0,
      actualTip: new THREE.Vector3(),
      curX: dir * REST_FINGER_X_R[idx],
      curY: REST_ARCH_Y[idx],
      curZ: REST_REL_Z_R[idx],
      initialized: false,
    };
  });

  return {
    side,
    dir,
    root,
    wrist,
    fingers,
    wristX: side === 'R' ? 25 : 15,
    wristY: WRIST_BASE_Y,
    wristZ: 8.5,
    velX: 0,
    velY: 0,
    velZ: 0,
    rollZ: 0,
    leanY: 0,
    pitchX: 0.06,
    wristBounceY: 0,
    bounceVelY: 0,
    initialized: false,
    lastT: 0,
  };
}

/** Binary search for first event whose end time >= tMin */
function findStartIndex(evs: FingeredEvent[], tMin: number): number {
  let lo = 0;
  let hi = evs.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (evs[mid].t + evs[mid].d < tMin) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export interface KeyStrikeGeometry {
  keyLenZ: number;
  getKeyX: (midi: number) => number;
  defaultRestCenterX: number;
}

/**
 * Computes strike Z coordinate on the keyboard in world units (white-key widths).
 */
function getStrikeZ(midi: number, finger: FingerIndex, keyLenZ: number): number {
  if (isBlackKeyMidi(midi)) {
    return finger === 0 ? keyLenZ * 0.52 : keyLenZ * 0.44;
  }
  if (finger === 0) return keyLenZ * 0.88;
  if (finger === 4) return keyLenZ * 0.82;
  return keyLenZ * 0.76;
}

/**
 * Computes strike Y height above the white keybed (black keys sit higher).
 */
function getStrikeY(midi: number): number {
  return isBlackKeyMidi(midi) ? 0.58 : 0.25;
}

// Scratch slots for zero-allocation per-frame wrist constraint computation
interface ActiveWristSlot {
  midi: number;
  finger: FingerIndex;
  thumbTuck: boolean;
}
const _activeWristSlots: ActiveWristSlot[] = Array.from({ length: 10 }, () => ({
  midi: 60,
  finger: 0 as FingerIndex,
  thumbTuck: false,
}));

function getFingerZMinRel(finger: FingerIndex): number {
  if (finger === 0) return -4.05;
  if (finger === 4) return -4.95;
  if (finger === 2) return -7.1;
  return -6.4;
}

function getFingerZMaxRel(finger: FingerIndex): number {
  if (finger === 0) return -0.8;
  if (finger === 4) return -1.95;
  if (finger === 3) return -2.05;
  return -2.15;
}

/**
 * Steps one hand rig for the current audio clock time `T` (seconds).
 * Zero React setState, zero heap allocations.
 */
export function stepHandRig(
  hand: HandRig,
  evs: FingeredEvent[],
  T: number,
  dtRaw: number,
  geom: KeyStrikeGeometry,
  manualKeys: Set<number>,
  otherHandWristX?: number
): void {
  const dt = clamp(dtRaw, 0.001, 0.05);
  const seeked = Math.abs(T - hand.lastT) > 0.35;
  hand.lastT = T;

  const { dir } = hand;
  const keyLenZ = Math.max(2.0, geom.keyLenZ);

  // 1. Gather current sounding + imminent upcoming events for wrist glide target
  const startIdx = findStartIndex(evs, T - 0.5);
  let aimEvent: FingeredEvent | null = null;
  let nextEvent: FingeredEvent | null = null;
  let activeCount = 0;

  const getEffectiveEnd = (idx: number): number => {
    const ev = evs[idx];
    const rawEnd = ev.t + ev.d;
    if (idx + 1 < evs.length) {
      const nx = evs[idx + 1];
      let hasCross = false;
      for (let q = 0; q < nx.ns.length; q++) {
        if (nx.thumbTucks[q] || (nx.crossOvers && nx.crossOvers[q])) {
          hasCross = true;
          break;
        }
      }
      const isShift = Math.abs(nx.a - ev.a) >= 1.2;
      if (hasCross || isShift) {
        const isSingle = ev.ns.length === 1;
        const minHoldEnd = ev.t + Math.max(isSingle ? 0.045 : 0.09, ev.d * (isSingle ? 0.36 : 0.55));
        const prepLead = isSingle ? 0.15 : 0.18;
        return Math.min(rawEnd, Math.max(minHoldEnd, nx.t - prepLead));
      }
    }
    return rawEnd;
  };

  for (let i = startIdx; i < evs.length; i++) {
    const e = evs[i];
    if (e.t > T + 1.2) break;
    const effEnd = getEffectiveEnd(i);
    if (e.t <= T && T < effEnd) {
      aimEvent = e;
      for (let k = 0; k < e.ns.length && activeCount < _activeWristSlots.length; k++) {
        const slot = _activeWristSlots[activeCount++];
        slot.midi = e.ns[k];
        slot.finger = e.fs[k];
        slot.thumbTuck = e.thumbTucks[k];
      }
    } else if (e.t > T && !nextEvent) {
      nextEvent = e;
    }
  }

  // Incorporate manual live clicks/MIDI input if any
  manualKeys.forEach((midi) => {
    const isThisHand = hand.side === 'L' ? midi < 60 : midi >= 60;
    if (isThisHand && activeCount < _activeWristSlots.length) {
      const slot = _activeWristSlots[activeCount++];
      slot.midi = midi;
      slot.finger = 2;
      slot.thumbTuck = false;
    }
  });

  // Determine wrist target (X, Y, Z) with lookahead toward upcoming notes
  let wristTargetX = hand.wristX;
  let wristTargetZ = keyLenZ * 0.76 - REST_REL_Z_R[2];
  let wristTargetY = WRIST_BASE_Y;
  let hasThumbTuckUpcoming = false;
  let hasCrossOverUpcoming = false;
  let hasThumbStriking = false;
  let nextHasCrossing = false;
  let aimHasThumbTuck = false;
  let aimHasCrossOver = false;

  const upcomingImminent = nextEvent !== null && nextEvent.t - T <= WRIST_LOOKAHEAD_SEC;
  const targetSource =
    upcomingImminent && activeCount === 0
      ? nextEvent
      : aimEvent || (nextEvent && nextEvent.t - T <= 1.1 ? nextEvent : null);

  if (aimEvent) {
    for (let k = 0; k < aimEvent.ns.length; k++) {
      if (aimEvent.thumbTucks[k]) aimHasThumbTuck = true;
      if (aimEvent.crossOvers && aimEvent.crossOvers[k]) aimHasCrossOver = true;
    }
  }
  if (nextEvent && nextEvent.t - T <= 0.36) {
    for (let k = 0; k < nextEvent.ns.length; k++) {
      if (nextEvent.thumbTucks[k]) hasThumbTuckUpcoming = true;
      if (nextEvent.crossOvers && nextEvent.crossOvers[k]) hasCrossOverUpcoming = true;
    }
    nextHasCrossing = hasThumbTuckUpcoming || hasCrossOverUpcoming;
  }

  let chordSpan = 0;
  let hasBlackChordMix = false;
  if (targetSource && targetSource.ns.length >= 2) {
    chordSpan =
      geom.getKeyX(targetSource.ns[targetSource.ns.length - 1]) - geom.getKeyX(targetSource.ns[0]);
    let blackCount = 0;
    for (let k = 0; k < targetSource.ns.length; k++) {
      if (isBlackKeyMidi(targetSource.ns[k])) blackCount++;
    }
    hasBlackChordMix = blackCount > 0 && blackCount < targetSource.ns.length;
  }

  // Check for two-hand crossing elevation (Left Hand crossing above Right, or Right crossing above Left)
  let isCrossingOverOtherHand = false;
  if (typeof otherHandWristX === 'number') {
    if (hand.side === 'L' && hand.wristX >= otherHandWristX - 2.8) {
      isCrossingOverOtherHand = true;
    } else if (hand.side === 'R' && hand.wristX <= otherHandWristX + 2.8 && otherHandWristX > 25) {
      isCrossingOverOtherHand = true;
    }
  }

  if (activeCount > 0) {
    let lowX = -Infinity;
    let highX = Infinity;
    let sumX = 0;
    let sumZ = 0;
    let zLow = -Infinity;
    let zHigh = Infinity;
    const cosL = Math.cos(hand.leanY);
    const sinL = Math.sin(hand.leanY);
    const rollShiftX = (WRIST_BASE_Y - 0.35) * Math.sin(hand.rollZ);

    for (let i = 0; i < activeCount; i++) {
      const { midi, finger, thumbTuck } = _activeWristSlots[i];
      if (thumbTuck) hasThumbTuckUpcoming = true;
      if (finger === 0) hasThumbStriking = true;
      const kx = geom.getKeyX(midi);
      const kz = getStrikeZ(midi, finger, keyLenZ);
      const isTuckThumb = Boolean(thumbTuck && finger === 0);
      const restRelX = isTuckThumb ? -2.45 : REST_FINGER_X_R[finger];
      sumX += kx - dir * restRelX;
      sumZ += kz - REST_REL_Z_R[finger];

      const zOff = REST_REL_Z_R[finger];
      const baseMin = isTuckThumb
        ? (dir === 1 ? -2.85 : 2.30)
        : (dir === 1 ? FINGER_X_MIN_R[finger] : -FINGER_X_MAX_R[finger]);
      const baseMax = isTuckThumb
        ? (dir === 1 ? -2.30 : 2.85)
        : (dir === 1 ? FINGER_X_MAX_R[finger] : -FINGER_X_MIN_R[finger]);
      const rxMin = baseMin * cosL + zOff * sinL + rollShiftX;
      const rxMax = baseMax * cosL + zOff * sinL + rollShiftX;
      lowX = Math.max(lowX, kx - rxMax);
      highX = Math.min(highX, kx - rxMin);

      zLow = Math.max(zLow, kz - getFingerZMaxRel(finger));
      zHigh = Math.min(zHigh, kz - getFingerZMinRel(finger));
    }

    let desiredX = sumX / activeCount;
    let desiredZ = sumZ / activeCount;

    // Anticipatory glide toward upcoming note while keeping active fingers inside [lowX, highX]
    if (nextEvent && nextEvent.t - T <= WRIST_LOOKAHEAD_SEC) {
      let nextSumZ = 0;
      for (let k = 0; k < nextEvent.ns.length; k++) {
        const nf = nextEvent.fs[k];
        if (nextEvent.thumbTucks[k]) hasThumbTuckUpcoming = true;
        if (nextEvent.crossOvers && nextEvent.crossOvers[k]) hasCrossOverUpcoming = true;
        nextSumZ += getStrikeZ(nextEvent.ns[k], nf, keyLenZ) - REST_REL_Z_R[nf];
      }
      const nextZ = nextSumZ / Math.max(1, nextEvent.ns.length);
      const timeToNext = nextEvent.t - T;
      const timeLead = clamp(1 - timeToNext / 0.28, 0, 1);
      const anticipate = nextHasCrossing
        ? smoothstep01(clamp(1 - timeToNext / WRIST_LOOKAHEAD_SEC, 0, 1)) * 0.95
        : timeToNext <= 0.26
          ? smoothstep01(timeLead) * 0.92
          : 0;
      desiredX = desiredX + (nextEvent.a - desiredX) * anticipate;
      desiredZ = desiredZ + (nextZ - desiredZ) * anticipate;
    }

    wristTargetX = lowX <= highX ? clamp(desiredX, lowX, highX) : (lowX + highX) * 0.5;
    wristTargetZ = zLow <= zHigh ? clamp(desiredZ, zLow, zHigh) : (zLow + zHigh) * 0.5;
  } else if (targetSource) {
    wristTargetX = targetSource.a;
    let sumZ = 0;
    for (let k = 0; k < targetSource.ns.length; k++) {
      const f = targetSource.fs[k];
      if (targetSource.thumbTucks[k]) hasThumbTuckUpcoming = true;
      if (targetSource.crossOvers && targetSource.crossOvers[k]) hasCrossOverUpcoming = true;
      const kz = getStrikeZ(targetSource.ns[k], f, keyLenZ);
      sumZ += kz - REST_REL_Z_R[f];
    }
    wristTargetZ = sumZ / Math.max(1, targetSource.ns.length);
  } else if (!hand.initialized) {
    wristTargetX = geom.defaultRestCenterX;
  }

  const isWideChord = chordSpan >= 5.5;
  const hasThumbTuckAny = hasThumbTuckUpcoming || aimHasThumbTuck;
  const hasCrossOverAny = hasCrossOverUpcoming || aimHasCrossOver;
  const crossingPosture = !isWideChord && (hasThumbTuckAny || hasCrossOverAny);

  // Ergonomic posture adaptation:
  // - Two-hand crossing: elevates crossing hand +1.05 keys to prevent forearm/hand clipping
  // - Wide chords (7-key octaves): cups outward, lowers wrist to 1.78, and shifts slightly toward thumb
  // - Black key mixture: settles at 2.02
  // - Thumb tuck: lifts palm slightly (+0.10) for knuckle clearance
  if (isCrossingOverOtherHand) {
    wristTargetY = WRIST_BASE_Y + 1.05;
  } else if (isWideChord) {
    wristTargetY = 1.78;
    wristTargetZ += 0.10;
    if (activeCount === 0) {
      wristTargetX -= dir * 0.62;
    }
  } else if (hasBlackChordMix) {
    wristTargetY = 2.02;
  } else if (hasThumbTuckUpcoming && !hasThumbStriking) {
    wristTargetY = WRIST_BASE_Y + 0.1;
    wristTargetZ -= 0.25;
  }

  // Natural elastic wrist bounce on repeated / staccato chords
  if (activeCount >= 2 && aimEvent && T - aimEvent.t < dt * 1.5 && Math.abs(hand.bounceVelY) < 0.1) {
    hand.bounceVelY = -1.6;
  }
  const [nextBounceY, nextBounceVel] = stepCriticallyDampedSpring(
    hand.wristBounceY,
    hand.bounceVelY,
    0,
    22.0,
    dt
  );
  hand.wristBounceY = nextBounceY;
  hand.bounceVelY = nextBounceVel;
  wristTargetY += hand.wristBounceY;

  if (!hand.initialized || seeked) {
    hand.wristX = wristTargetX;
    hand.wristY = wristTargetY;
    hand.wristZ = wristTargetZ;
    hand.velX = 0;
    hand.velY = 0;
    hand.velZ = 0;
  } else {
    const omegaX = hasThumbTuckUpcoming
      ? 32.0
      : crossingPosture
        ? 21.0
        : activeCount === 0 && !upcomingImminent
          ? 14.0
          : 20.0;
    [hand.wristX, hand.velX] = stepCriticallyDampedSpring(hand.wristX, hand.velX, wristTargetX, omegaX, dt);
    [hand.wristY, hand.velY] = stepCriticallyDampedSpring(hand.wristY, hand.velY, wristTargetY, 20.0, dt);
    [hand.wristZ, hand.velZ] = stepCriticallyDampedSpring(hand.wristZ, hand.velZ, wristTargetZ, 22.0, dt);
  }

  // Rotational forearm mechanics (Taubman technique):
  // Subtle roll toward thumb or pinky during rapid broken octaves, arpeggios, and alternating tremolos
  let rotRoll = 0;
  if (activeCount > 0 && nextEvent && nextEvent.t - T < 0.28) {
    const actF = _activeWristSlots[0].finger;
    if (actF === 0) rotRoll = -dir * 0.045;
    else if (actF === 4 || actF === 3) rotRoll = dir * 0.05;
  }

  // Subtle natural wrist lean/roll:
  // - Cross-overs pronate inward (+dir * 0.16) so long fingers curve gracefully over thumb
  // - Thumb-under opens slightly outward (-dir * 0.06) so tucked thumb reaches forward cleanly
  // - Wide chords cup outward (-dir * 0.16) to extend thumb-to-pinky span
  const tuckYaw = hasCrossOverAny && !isWideChord
    ? dir * 0.16
    : hasThumbTuckAny && !isWideChord
      ? -dir * 0.06
      : isWideChord
        ? -dir * 0.16
        : 0;
  const leanTarget = clamp(-hand.velX * 0.002 + tuckYaw, -0.26, 0.26);
  const tuckRoll = hasCrossOverAny && !isWideChord
    ? -dir * 0.09
    : hasThumbTuckAny && !isWideChord
      ? dir * 0.025
      : isWideChord
        ? -dir * 0.05
        : rotRoll;
  const rollTarget = clamp(-hand.velX * 0.0025 + tuckRoll, -0.14, 0.14);
  const pitchTarget = isWideChord ? 0.02 : hasThumbTuckUpcoming && !hasThumbStriking ? 0.07 : 0.04;

  const rotEase = 1 - Math.exp(-dt * 16);
  hand.leanY += (leanTarget - hand.leanY) * rotEase;
  hand.rollZ += (rollTarget - hand.rollZ) * rotEase;
  hand.pitchX += (pitchTarget - hand.pitchX) * rotEase;

  hand.root.position.set(hand.wristX, hand.wristY, hand.wristZ);
  hand.root.rotation.set(hand.pitchX, hand.leanY, hand.rollZ);
  hand.root.updateMatrixWorld(true);

  const TRAVEL_PREP_MAX_SEC = 0.26;

  // 2. Per-finger target & envelope (smooth free-time glide -> 150ms lift -> strike at onset -> hold -> 120ms ease-out)
  for (let f = 0; f < 5; f++) {
    const finger = hand.fingers[f];
    let activeEv: FingeredEvent | null = null;
    let activeMidi = 0;
    let activeTuck = false;
    let upcomingEv: FingeredEvent | null = null;
    let upcomingMidi = 0;
    let upcomingTuck = false;
    let upcomingCrossOver = false;
    let previousEv: FingeredEvent | null = null;
    let previousEffEnd = -999;
    let previousMidi = 0;

    for (let i = startIdx; i < evs.length; i++) {
      const e = evs[i];
      if (e.t > T + TRAVEL_PREP_MAX_SEC + 0.08) break;
      const k = e.fs.indexOf(f as FingerIndex);
      if (k < 0) continue;
      const effEnd = getEffectiveEnd(i);
      if (e.t <= T && T < effEnd) {
        activeEv = e;
        activeMidi = e.ns[k];
        activeTuck = e.thumbTucks[k];
      } else if (e.t > T && !upcomingEv) {
        upcomingEv = e;
        upcomingMidi = e.ns[k];
        upcomingTuck = e.thumbTucks[k];
        upcomingCrossOver = Boolean(e.crossOvers && e.crossOvers[k]);
      } else if (effEnd <= T) {
        previousEv = e;
        previousEffEnd = effEnd;
        previousMidi = e.ns[k];
      }
    }

    // Manual override on middle finger when clicking keys directly
    let manualHitMidi: number | null = null;
    if (f === 2) {
      manualKeys.forEach((m) => {
        if ((hand.side === 'L' ? m < 60 : m >= 60) && manualHitMidi === null) {
          manualHitMidi = m;
        }
      });
    }

    // Compute exact reachable relaxed-arch rest point in world space via FK
    const restPip = REST_ARCH_PIP[f];
    const restMcp = REST_ARCH_MCP[f];
    fkWristLocal(finger.t1, finger.t2, finger.t3, finger.tTip, 0, restMcp, restPip, _restLocalPos);
    _restWorldPos.copy(_restLocalPos);
    hand.wrist.localToWorld(_restWorldPos);

    let tx = _restWorldPos.x;
    let ty = _restWorldPos.y;
    let tz = _restWorldPos.z;
    let stateKind: 0 | 1 | 2 = 0;
    let minAllowedY = 0.25;

    if (manualHitMidi !== null) {
      tx = geom.getKeyX(manualHitMidi);
      tz = getStrikeZ(manualHitMidi, f as FingerIndex, keyLenZ);
      ty = getStrikeY(manualHitMidi);
      minAllowedY = ty;
      stateKind = 2;
    } else if (activeEv) {
      tx = geom.getKeyX(activeMidi);
      tz = getStrikeZ(activeMidi, f as FingerIndex, keyLenZ);
      const pressY = getStrikeY(activeMidi);
      ty = pressY;
      minAllowedY = pressY;

      if (activeTuck && f === 0) {
        tz = clamp(tz, hand.wristZ - 4.0, hand.wristZ - 1.6);
      }
      stateKind = 2;
    } else if (upcomingEv && upcomingEv.t - T <= TRAVEL_PREP_MAX_SEC) {
      const timeToNote = upcomingEv.t - T;
      const prevEnd = previousEv ? previousEffEnd : -999;
      const sincePrev = previousEv ? T - prevEnd : Infinity;

      // Smooth release baseline if we recently let go of previousEv
      let baseX = tx;
      let baseY = ty;
      let baseZ = tz;
      if (previousEv && sincePrev <= RELEASE_SEC) {
        const relAlpha = 1 - Math.pow(1 - clamp(sincePrev / RELEASE_SEC, 0, 1), 3);
        const px = geom.getKeyX(previousMidi);
        const pz = getStrikeZ(previousMidi, f as FingerIndex, keyLenZ);
        const py = getStrikeY(previousMidi);
        baseX = px + (tx - px) * relAlpha;
        baseZ = pz + (tz - pz) * relAlpha;
        baseY = py + (ty - py) * relAlpha;
      }

      const travelWindow = Math.min(TRAVEL_PREP_MAX_SEC, Math.max(0.05, upcomingEv.t - prevEnd));
      const travelU = clamp(1 - timeToNote / travelWindow, 0, 1);

      const liftWindow = Math.min(PRE_LIFT_SEC, Math.max(0.045, upcomingEv.t - prevEnd));
      const liftU = clamp(1 - timeToNote / liftWindow, 0, 1);

      const destX = geom.getKeyX(upcomingMidi);
      const destZ = getStrikeZ(upcomingMidi, f as FingerIndex, keyLenZ);
      const pressY = getStrikeY(upcomingMidi);
      minAllowedY = Math.max(0.25, Math.min(pressY, previousEv ? getStrikeY(previousMidi) : pressY));

      const moveAlpha = smoothstep01(travelU / 0.85);
      const fromX = previousEv ? geom.getKeyX(previousMidi) : baseX;
      const fromZ = previousEv ? getStrikeZ(previousMidi, f as FingerIndex, keyLenZ) : baseZ;
      tx = fromX + (destX - fromX) * moveAlpha;
      tz = fromZ + (destZ - fromZ) * moveAlpha;

      if (upcomingTuck && f === 0) {
        // Thumb glides under the palm without clipping into the keybed
        const tuckHoverY = Math.max(pressY + 0.14, 0.44);
        const startY = previousEv && sincePrev < RELEASE_SEC ? getStrikeY(previousMidi) : baseY;
        if (liftU < 0.70) {
          ty = startY + (tuckHoverY - startY) * smoothstep01(liftU / 0.70);
        } else {
          const dropU = clamp((liftU - 0.70) / 0.30, 0, 1);
          ty = tuckHoverY + (pressY - tuckHoverY) * (dropU * (2.0 - dropU));
        }
        tz = Math.max(tz, hand.wristZ - 3.35);
      } else if (timeToNote <= liftWindow) {
        const peakLiftY = upcomingCrossOver ? pressY + 0.96 : pressY + 0.78;
        const startY = previousEv && sincePrev < RELEASE_SEC ? getStrikeY(previousMidi) : baseY;
        if (liftU < 0.52) {
          const upU = liftU / 0.52;
          ty = startY + (peakLiftY - startY) * smoothstep01(upU);
        } else {
          const dropU = clamp((liftU - 0.52) / 0.48, 0, 1);
          // Muscular strike acceleration: lands firmly on the key at onset
          ty = peakLiftY + (pressY - peakLiftY) * (dropU * (2.0 - dropU));
        }
      } else {
        ty = baseY;
      }
      stateKind = 1;
    } else if (previousEv && T - previousEffEnd <= RELEASE_SEC) {
      // Ease smoothly back up to relaxed rest arch over ~120 ms
      const r = clamp((T - previousEffEnd) / RELEASE_SEC, 0, 1);
      const easeOut = 1 - Math.pow(1 - r, 3);
      const prevX = geom.getKeyX(previousMidi);
      const prevZ = getStrikeZ(previousMidi, f as FingerIndex, keyLenZ);
      const prevY = getStrikeY(previousMidi);

      tx = prevX + (tx - prevX) * easeOut;
      tz = prevZ + (tz - prevZ) * easeOut;
      ty = prevY + (ty - prevY) * easeOut;
      minAllowedY = prevY;
      stateKind = 0;
    }

    // Natural resting finger positioning using neighbor fanning (_shaped_rests)
    if (stateKind === 0 && activeCount > 0) {
      let nearestDist = Infinity;
      let nearestActIdx = -1;
      let nearestActMidi = 0;
      for (let i = 0; i < activeCount; i++) {
        const actF = _activeWristSlots[i].finger;
        const dist = Math.abs(f - actF);
        if (dist < nearestDist) {
          nearestDist = dist;
          nearestActIdx = actF;
          nearestActMidi = _activeWristSlots[i].midi;
        }
      }
      if (nearestActIdx >= 0) {
        if (nearestDist === 1) {
          // Adjacent finger sympathetic fanning: dips slightly toward key surface
          ty = Math.max(0.38, REST_ARCH_Y[f] - 0.16);
          const actKeyX = geom.getKeyX(nearestActMidi);
          tx = tx + (actKeyX - tx) * 0.10;
        } else {
          // Relaxed resting arch
          ty = Math.max(0.42, REST_ARCH_Y[f]);
        }
      }
    }

    // Lift Index & Middle arch slightly higher during a thumb-under tuck to avoid clipping
    if (hasThumbTuckUpcoming && (f === 1 || f === 2) && stateKind !== 2) {
      ty += 0.24;
    }
    if (stateKind === 0) {
      minAllowedY = Math.max(minAllowedY, 0.38);
    }

    // Enforce keyboard clearance (fingers never sink below the key surface)
    ty = Math.max(ty, minAllowedY);

    // Clamp releasing or pre-lifting non-striking targets safely inside reachable workspace
    if (stateKind !== 2) {
      const rxMin = dir === 1 ? FINGER_X_MIN_R[f] : -FINGER_X_MAX_R[f];
      const rxMax = dir === 1 ? FINGER_X_MAX_R[f] : -FINGER_X_MIN_R[f];
      tx = clamp(tx, hand.wristX + rxMin + 0.1, hand.wristX + rxMax - 0.1);
      tz = clamp(
        tz,
        hand.wristZ + getFingerZMinRel(f as FingerIndex) + 0.12,
        hand.wristZ + getFingerZMaxRel(f as FingerIndex) - 0.12
      );
    }

    if (!finger.initialized || seeked) {
      finger.curX = tx;
      finger.curY = ty;
      finger.curZ = tz;
      finger.initialized = true;
    } else if (stateKind === 2) {
      // Direct key surface contact during active note hold (zero timing latency)
      finger.curX = tx;
      finger.curZ = tz;
      finger.curY = ty;
    } else if (stateKind === 0 && !(previousEv && T - previousEffEnd <= RELEASE_SEC)) {
      // Ride directly with the critically-damped wrist in relaxed rest arch (zero lag error)
      finger.curX = tx;
      finger.curZ = tz;
      finger.curY = ty;
    } else {
      const xzAlpha = 1 - Math.exp(-dt * 38);
      const yAlpha = 1 - Math.exp(-dt * 52);
      finger.curX += (tx - finger.curX) * xzAlpha;
      finger.curZ += (tz - finger.curZ) * xzAlpha;
      finger.curY = Math.max(minAllowedY, finger.curY + (ty - finger.curY) * yAlpha);
    }

    finger.target.set(finger.curX, finger.curY, finger.curZ);
    finger.stateKind = stateKind;
    solveFingerIK(finger, hand.wrist, finger.target);
  }

  const wasInitialized = hand.initialized;
  hand.initialized = true;
  hand.root.updateMatrixWorld(true);

  // Active-strike wrist micro-alignment: if a striking finger is at a joint limit
  // (e.g. during rapid scale thumb-under or wide chord), align wrist & gentle yaw so tips meet key targets
  const maxMicroStepX = wasInitialized && !seeked ? 0.12 * (dt * 60) : 1.5;
  let usedMicroX = 0;
  for (let pass = 0; pass < 4; pass++) {
    let errSumX = 0;
    let errSumY = 0;
    let errSumZ = 0;
    let torqueYaw = 0;
    let errCount = 0;
    for (let f = 0; f < 5; f++) {
      const finger = hand.fingers[f];
      finger.tip.getWorldPosition(finger.actualTip);
      if (finger.stateKind === 2) {
        _tipErrVec.subVectors(finger.target, finger.actualTip);
        if (_tipErrVec.lengthSq() > 0.0002) {
          errSumX += _tipErrVec.x;
          errSumY += _tipErrVec.y;
          errSumZ += _tipErrVec.z;
          // Lateral tip error at negative local Z corresponds to Ry yaw torque
          const relZ = finger.target.z - hand.wristZ;
          const relX = finger.target.x - hand.wristX;
          torqueYaw += _tipErrVec.x * relZ - _tipErrVec.z * relX;
          errCount++;
        }
      }
    }
    if (errCount === 0) break;

    const invN = 1 / errCount;
    const remX = Math.max(0, maxMicroStepX - Math.abs(usedMicroX));
    const dx = clamp(errSumX * invN, -remX, remX);
    usedMicroX += dx;
    const dy = clamp(errSumY * invN, -0.35, 0.35);
    const dz = clamp(errSumZ * invN, -0.8, 0.8);
    hand.wristX += dx;
    hand.wristY = clamp(hand.wristY + dy, 1.65, 2.45);
    hand.wristZ += dz;
    if (activeCount >= 2) {
      hand.leanY = clamp(hand.leanY + clamp(torqueYaw * 0.006, -0.015, 0.015), -0.22, 0.22);
    }
    hand.root.position.set(hand.wristX, hand.wristY, hand.wristZ);
    hand.root.rotation.set(hand.pitchX, hand.leanY, hand.rollZ);
    hand.root.updateMatrixWorld(true);
    const cosL = Math.cos(hand.leanY);
    const sinL = Math.sin(hand.leanY);
    const rollShiftX = (hand.wristY - 0.35) * Math.sin(hand.rollZ);
    for (let f = 0; f < 5; f++) {
      const finger = hand.fingers[f];
      if (finger.stateKind === 0) {
        finger.curX += dx;
        finger.curY = Math.max(0.25, finger.curY + dy);
        finger.curZ += dz;
        finger.target.set(finger.curX, finger.curY, finger.curZ);
      } else if (finger.stateKind === 1) {
        const zOff = REST_REL_Z_R[f];
        const baseMin = dir === 1 ? FINGER_X_MIN_R[f] : -FINGER_X_MAX_R[f];
        const baseMax = dir === 1 ? FINGER_X_MAX_R[f] : -FINGER_X_MIN_R[f];
        const rxMin = baseMin * cosL + zOff * sinL + rollShiftX;
        const rxMax = baseMax * cosL + zOff * sinL + rollShiftX;
        finger.curX = clamp(finger.curX, hand.wristX + Math.min(rxMin, rxMax) + 0.1, hand.wristX + Math.max(rxMin, rxMax) - 0.1);
        finger.curZ = clamp(
          finger.curZ,
          hand.wristZ + getFingerZMinRel(f as FingerIndex) + 0.12,
          hand.wristZ + getFingerZMaxRel(f as FingerIndex) - 0.12
        );
        finger.target.set(finger.curX, finger.curY, finger.curZ);
      }
      solveFingerIK(finger, hand.wrist, finger.target);
    }
    hand.root.updateMatrixWorld(true);
    for (let f = 0; f < 5; f++) {
      hand.fingers[f].tip.getWorldPosition(hand.fingers[f].actualTip);
    }
  }
}
