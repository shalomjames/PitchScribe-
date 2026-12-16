import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import type { MIDINote } from '../data/sampleSongs';
import type { PianoKeyInfo } from '../App';
import { synchronizedPlayer } from '../utils/synchronizedPlayer';
import {
  buildHandFingeringSchedule,
  isBlackKeyMidi,
  type HandFingeringSchedule,
  type InputNoteWithOptionalFingering,
} from '../lib/pianoFingering';
import {
  loadHandRig as loadLegacyHandRig,
  stepHandRig as stepLegacyHandRig,
  type HandRig as LegacyHandRig,
  type KeyStrikeGeometry,
} from '../lib/handRig';
import {
  loadHands as loadEtudeHands,
  applySize as applyMhrSize,
  type Finger,
  type HandRig as MhrHandRig,
  type Side,
} from '../hands/etude/rig';
import { HAND_SPECS as ETUDE_HAND_SPECS } from '../hands/etude/spec';
import { measureProfile, type HandProfile } from '../hands/etude/profile';
import { DEFAULT_PROFILE } from '../hands/etude/profileDefault';
import { BLACK_FRONT, KEYS, keyCenter } from '../hands/etude/keyboard';
import { midiToEtudeScore } from '../hands/etude/midiScore';
import {
  DEFAULT_PARAMS,
  planHand,
  planPerformance,
  sampleHand,
  type HandFrame,
  type HandTrack,
  type PerformancePlan,
} from '../hands/etude/motion';
import { poseHand } from '../hands/etude/pose';
import { BAKE_CHUNK, BAKE_STEP, BakeStore, poseSize, rigData } from '../hands/etude/bake';
import { bakePool, type FromPool } from '../hands/etude/bakePool';
import { summarizeMusicalFigures, type FingeringEngineMode, type MusicalFigureSummary } from '../hands/handthesiaAdapter';
import { buildEtudeFingeringSchedule } from '../hands/etudeFingering';
import type { HandSize } from '../hands/spec';
import { contactPoint } from '../hands/etude/ik';
import { bodyClearance } from '../hands/etude/clearance';

export type HandsEngineMode = 'mhr-etude' | 'legacy' | 'side-by-side';

export interface HandsLabMetrics {
  engineMode: HandsEngineMode;
  fingeringEngine: FingeringEngineMode;
  handSize: HandSize;
  fps: number;
  bakeDone: number;
  bakeTotal: number;
  bakeWhole: boolean;
  bufferMemoryKb: number;
  maxTipMissMm: number;
  maxPenetrationMm: number;
  summary: MusicalFigureSummary;
}

const OVERLAY_HEIGHT_FACTOR = 2.4;

// --- Hand placement tuning (position/scale only; movement & fingering unchanged) ---
// Fractions are measured from the keyboard front (bottom) edge: 0 = front edge, 1 = back of the keys.
const HAND_SCALE_PER_KEY = 1.0; // hand size relative to true mm-per-key (1 = exact; >1 = bigger hands vs keys)
const FINGERTIP_Y_WHITE = 0.5; // fingertip landing height on white keys (fraction up the key)
const FINGERTIP_Y_BLACK = 0.66; // fingertip landing height on black keys (further back than white)
const WHITE_CONTACT_Z_MM = -40; // Étude white-key contact depth (profile.whiteDepth, fingers 2-4)
const BLACK_CONTACT_Z_MM = -61; // Étude black-key contact (BLACK_FRONT -55 minus 6mm blackContact)
const BLACK_CONTACT_Y_MM = 12.7; // KEYS.blackHeight
const HAND_Z_SQUASH_MIN = 0.25;
const HAND_Z_SQUASH_MAX = 4.5; // raised for narrow 5-octave keys (large keyLenZ needs deeper stretch to hit both fingertip targets)
const MIN_HAND_GAP_MM = 90; // minimum wrist-centre separation so the two hands never overlap
const MAX_HAND_SHIFT_MM = 60; // max placement-only shift applied to either hand by the gap guard
const CLIP_FADE_BELOW_KEYBOARD = 0.02; // canvas fraction below the keyboard bottom edge over which arms fade out

const CAM_ELEVATION_RAD = 0.34; // ~19.5 deg elevation toward pianist for clear 3D wrist arch & strike depth
const COS_ALPHA = Math.cos(CAM_ELEVATION_RAD);
const SIN_ALPHA = Math.sin(CAM_ELEVATION_RAD);
const CAM_DIST = 50;

const COLOR_REST = new THREE.Color(0x94a3b8);
const COLOR_REACH = new THREE.Color(0xfbbf24);
const COLOR_PRESS = new THREE.Color(0x34d399);

const MHR_FINGERS: readonly Finger[] = [1, 2, 3, 4, 5];
const C4_KEY_CENTER_MM = keyCenter(60);

export interface PianoHandsOverlayProps {
  activeNotes: MIDINote[];
  keysLayoutMap: Map<number, PianoKeyInfo>;
  numWhiteKeys: number;
  cameraViewportRef: React.MutableRefObject<{ startCol: number; spanCols: number }>;
  currentTimeMsRef: React.MutableRefObject<number>;
  isPlaying: boolean;
  showTargetMarkers?: boolean;
  subscribeToActiveKeys?: (cb: (keys: Set<number>) => void) => () => void;
  engineMode?: HandsEngineMode;
  fingeringEngine?: FingeringEngineMode;
  handSize?: HandSize;
  tempoScale?: number;
  onMetricsUpdate?: (metrics: HandsLabMetrics) => void;
}

interface HandsSceneProps {
  activeNotes: MIDINote[];
  legacyScheduleRef: React.MutableRefObject<HandFingeringSchedule>;
  getKeyXRef: React.MutableRefObject<(midi: number) => number>;
  c4ColRef: React.MutableRefObject<number>;
  defaultCentersRef: React.MutableRefObject<{ L: number; R: number }>;
  cameraViewportRef: React.MutableRefObject<{ startCol: number; spanCols: number }>;
  currentTimeMsRef: React.MutableRefObject<number>;
  manualActiveKeysRef: React.MutableRefObject<Set<number>>;
  showTargetMarkers: boolean;
  engineMode: HandsEngineMode;
  fingeringEngine: FingeringEngineMode;
  handSize: HandSize;
  tempoScale: number;
  onMetricsUpdate?: (metrics: HandsLabMetrics) => void;
  onContextLostChange?: (lost: boolean) => void;
}

function disposeLegacyRigResources(rig: LegacyHandRig): void {
  const disposedGeoms = new Set<THREE.BufferGeometry>();
  rig.root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (mesh.geometry && !disposedGeoms.has(mesh.geometry)) {
      disposedGeoms.add(mesh.geometry);
      mesh.geometry.dispose();
    }
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (let i = 0; i < mats.length; i++) {
      const m = mats[i];
      if (!m || m.userData?.sharedOutline) continue;
      const toon = m as THREE.MeshToonMaterial;
      if (toon.isMeshToonMaterial) {
        toon.map?.dispose();
        toon.dispose();
      }
    }
  });
}

function disposeEtudeRig(rig: MhrHandRig): void {
  const geoms = new Set<THREE.BufferGeometry>();
  const textures = new Set<THREE.Texture>();
  rig.root.traverse((obj) => {
    const mesh = obj as THREE.SkinnedMesh;
    if (!mesh.isMesh) return;
    if (mesh.geometry && !geoms.has(mesh.geometry)) { geoms.add(mesh.geometry); mesh.geometry.dispose(); }
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      if (!m) continue;
      // Material.dispose() does not free GPU textures; toggling hands off/on would otherwise
      // leak the 2048px maps and re-upload them on top (low-memory tab crashes).
      const std = m as THREE.MeshStandardMaterial;
      for (const tex of [std.map, std.normalMap, std.roughnessMap, std.metalnessMap, std.aoMap, std.emissiveMap]) {
        if (tex && !textures.has(tex)) { textures.add(tex); tex.dispose(); }
      }
      m.dispose();
    }
  });
}

function setLegacyGhostStyle(rig: LegacyHandRig | null, ghost: boolean): void {
  if (!rig) return;
  rig.root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      if (!m) continue;
      if (m.userData?.sharedOutline) {
        mesh.visible = !ghost;
      } else {
        m.transparent = ghost;
        m.opacity = ghost ? 0.32 : 1.0;
        m.needsUpdate = true;
      }
    }
  });
}

function buildIdleTrack(side: Side, profile: HandProfile, tempo: number): HandTrack {
  const dummyPitch = side === 'left' ? 48 : 64;
  return planHand(
    side,
    [side === 'right' ? 0 : 1],
    [{ id: `idle-${side}`, pitch: dummyPitch, onMs: 1e9, offMs: 1e9 + 200, grace: false }],
    new Map([[`idle-${side}`, 2]]),
    { tempo, profile, params: DEFAULT_PARAMS }
  );
}

const MARKER_INDICES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

const HandsScene: React.FC<HandsSceneProps> = ({
  activeNotes,
  legacyScheduleRef,
  getKeyXRef,
  c4ColRef,
  defaultCentersRef,
  cameraViewportRef,
  currentTimeMsRef,
  manualActiveKeysRef,
  showTargetMarkers,
  engineMode,
  fingeringEngine,
  handSize,
  tempoScale,
  onMetricsUpdate,
  onContextLostChange,
}) => {
  const { camera, size, gl } = useThree();

  // MHR Rigs
  const [mhrRigs, setMhrRigs] = useState<{ left: MhrHandRig | null; right: MhrHandRig | null }>({
    left: null,
    right: null,
  });
  const mhrRigsRef = useRef<{ left: MhrHandRig | null; right: MhrHandRig | null }>({
    left: null,
    right: null,
  });
  const mhrProfileRef = useRef<HandProfile>(DEFAULT_PROFILE);
  const mhrWorldGroupRef = useRef<THREE.Group | null>(null);

  // Legacy Rigs (retained as fallback & side-by-side comparison)
  const [legacyRigs, setLegacyRigs] = useState<{ L: LegacyHandRig | null; R: LegacyHandRig | null }>({
    L: null,
    R: null,
  });
  const legacyRigsRef = useRef<{ L: LegacyHandRig | null; R: LegacyHandRig | null }>({
    L: null,
    R: null,
  });

  // Etude Performance Plan + BakeStore
  const planRef = useRef<PerformancePlan | null>(null);
  const idleTracksRef = useRef<{ left: HandTrack | null; right: HandTrack | null }>({
    left: null,
    right: null,
  });
  const bakeStoreRef = useRef<BakeStore | null>(null);
  const planKeyRef = useRef<string>('');
  const bakeProgressRef = useRef({ done: 0, total: 0, whole: true });
  const bakedBytesRef = useRef(0);
  const lastPoseMsRef = useRef(-1);
  const lastManualKeysRef = useRef<Set<number>>(new Set());
  const lastDiagMsRef = useRef(0);
  const wristInfoRef = useRef<Record<Side, { x: number; active: boolean }>>({
    left: { x: 0, active: false },
    right: { x: 0, active: false },
  });
  const frameScratchRef = useRef<{ left?: HandFrame; right?: HandFrame }>({});
  const summaryRef = useRef<MusicalFigureSummary>({
    trills: 0,
    leftNotes: 0,
    rightNotes: 0,
    totalNotes: 0,
    leftChords: 0,
    rightChords: 0,
    handSize,
    engine: fingeringEngine,
  });

  // Debug markers & pre-allocated math scratch
  const markerMeshesRef = useRef<Array<THREE.Mesh | null>>(new Array(10).fill(null));
  const markerMatsRef = useRef<Array<THREE.MeshBasicMaterial | null>>(new Array(10).fill(null));
  const camCacheRef = useRef({ startCol: -1, spanCols: -1, w: -1, h: -1 });
  const tipWorldScratchRef = useRef(new THREE.Vector3());
  const tipTargetScratchRef = useRef(new THREE.Vector3());
  const downMapScratchRef = useRef<Map<number, number>>(new Map());
  const pressingScratchRef = useRef<Partial<Record<Finger, number>>>({});
  const geomScratchRef = useRef<KeyStrikeGeometry>({
    keyLenZ: 3.2,
    getKeyX: (m) => getKeyXRef.current(m),
    defaultRestCenterX: 25,
  });

  // FPS & throttled metrics state (zero setState inside hot frame)
  const metricsAccRef = useRef({
    frames: 0,
    elapsed: 0,
    lastReportMs: 0,
    maxTipMissMm: 0,
    maxPenetrationMm: 0,
    lastWantSentMs: -Infinity,
  });

  const [mhrFailed, setMhrFailed] = useState(false);
  const needsMhr = !mhrFailed && (engineMode === 'mhr-etude' || engineMode === 'side-by-side');
  const needsLegacy = engineMode === 'legacy' || engineMode === 'side-by-side';

  // WebGL context loss resilience & software GL DPR adjustment
  useEffect(() => {
    const canvas = gl.domElement;
    try {
      const ctx = gl.getContext();
      const dbg = ctx.getExtension('WEBGL_debug_renderer_info');
      const renderer = dbg ? String(ctx.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : '';
      if (/swiftshader|llvmpipe|software/i.test(renderer)) {
        gl.setPixelRatio(1);
      }
    } catch {
      // Ignore WebGL debug query restrictions
    }

    const handleLost = (e: Event) => {
      e.preventDefault();
      onContextLostChange?.(true);
    };
    const handleRestored = () => {
      onContextLostChange?.(false);
    };
    canvas.addEventListener('webglcontextlost', handleLost);
    canvas.addEventListener('webglcontextrestored', handleRestored);
    return () => {
      canvas.removeEventListener('webglcontextlost', handleLost);
      canvas.removeEventListener('webglcontextrestored', handleRestored);
    };
  }, [gl, onContextLostChange]);

  // Load MHR GLB hands once when MHR mode is active
  useEffect(() => {
    if (!needsMhr) return;
    if (mhrRigsRef.current.left && mhrRigsRef.current.right) return;
    let cancelled = false;
    let loadedL: MhrHandRig | null = null;
    let loadedR: MhrHandRig | null = null;

    // Small/coarse-pointer devices get the 1024px-texture variant (same geometry/skeleton,
    // ~22MB GPU instead of ~85MB); large screens keep the full 2048px asset.
    const smallDevice =
      typeof window !== 'undefined' &&
      (window.matchMedia?.('(pointer: coarse)').matches || window.innerWidth < 820);
    loadEtudeHands(smallDevice ? '/models/etude-hand-1024.glb' : '/models/etude-hand.glb', ETUDE_HAND_SPECS[handSize])
      .then((hands) => {
        if (cancelled) {
          disposeEtudeRig(hands.left);
          disposeEtudeRig(hands.right);
          return;
        }
        loadedL = hands.left;
        loadedR = hands.right;
        console.info('[PianoHandsOverlay] Etude MHR hands loaded', {
          leftBones: hands.left.bones.size,
          rightBones: hands.right.bones.size,
          leftVerts: hands.left.mesh.geometry.getAttribute('position')?.count,
          rightVerts: hands.right.mesh.geometry.getAttribute('position')?.count,
        });
        mhrRigsRef.current = { left: hands.left, right: hands.right };
        setMhrRigs({ left: hands.left, right: hands.right });
        (window as unknown as { __etudeHands?: unknown }).__etudeHands = {
          left: hands.left, right: hands.right, group: () => mhrWorldGroupRef.current,
          profile: () => mhrProfileRef.current,
          probe: (side: Side, tMs: number) => {
            const track = planRef.current?.hands[side];
            const rig = side === 'left' ? hands.left : hands.right;
            if (!track) return 'no track';
            const parent = rig.root.parent;
            parent?.remove(rig.root);
            const frame = sampleHand(track, tMs);
            const misses = poseHand(rig, track, tMs, frame, undefined, true);
            if (parent) parent.add(rig.root);
            return { wrist: frame.wrist, tips: frame.tips, phase: frame.phase, misses, contacts: track.contacts.filter(c=>Math.abs(c.on-tMs)<400).map(c=>({pitch:c.pitch,finger:c.finger,on:c.on,off:c.off})) };
          },
        };
      })
      .catch((err) => {
        console.error('[PianoHandsOverlay] Failed to load MHR GLBs; falling back to legacy hands:', err);
        setMhrFailed(true);
      });

    return () => {
      cancelled = true;
      mhrRigsRef.current = { left: null, right: null };
      if (loadedL) disposeEtudeRig(loadedL);
      if (loadedR) disposeEtudeRig(loadedR);
    };
  }, [needsMhr]);

  // Load Legacy GLB hands only when needed
  useEffect(() => {
    if (!needsLegacy) {
      setLegacyGhostStyle(legacyRigsRef.current.L, false);
      setLegacyGhostStyle(legacyRigsRef.current.R, false);
      return;
    }
    if (legacyRigsRef.current.L && legacyRigsRef.current.R) {
      setLegacyGhostStyle(legacyRigsRef.current.L, engineMode === 'side-by-side');
      setLegacyGhostStyle(legacyRigsRef.current.R, engineMode === 'side-by-side');
      return;
    }

    let cancelled = false;
    let loadedL: LegacyHandRig | null = null;
    let loadedR: LegacyHandRig | null = null;

    Promise.all([loadLegacyHandRig('L', '/models/hand_L.glb'), loadLegacyHandRig('R', '/models/hand_R.glb')])
      .then(([left, right]) => {
        if (cancelled) {
          disposeLegacyRigResources(left);
          disposeLegacyRigResources(right);
          return;
        }
        loadedL = left;
        loadedR = right;
        setLegacyGhostStyle(left, engineMode === 'side-by-side');
        setLegacyGhostStyle(right, engineMode === 'side-by-side');
        legacyRigsRef.current = { L: left, R: right };
        setLegacyRigs({ L: left, R: right });
      })
      .catch((err) => {
        console.error('[PianoHandsOverlay] Failed to load legacy GLBs:', err);
      });

    return () => {
      cancelled = true;
      legacyRigsRef.current = { L: null, R: null };
      if (loadedL) disposeLegacyRigResources(loadedL);
      if (loadedR) disposeLegacyRigResources(loadedR);
    };
  }, [needsLegacy, engineMode]);

  // Apply MHR handSize, recompute HandProfile, rebuild idle tracks & upload rigData to Worker Pool
  useEffect(() => {
    const { left, right } = mhrRigs;
    if (!left || !right) return;
    // Upstream applySize/measureProfile assume a parentless rig (their stretch and profile maths run in
    // rig space). Our rigs sit under the scaled overlay group, so detach them for the resize + profile
    // measurement and re-attach afterwards; the next frame's poseHand re-places them.
    const parents = new Map([ [left, left.root.parent], [right, right.root.parent] ]);
    for (const rig of [left, right]) rig.root.parent?.remove(rig.root);
    let profile: HandProfile;
    try {
      applyMhrSize(left, ETUDE_HAND_SPECS[handSize]);
      applyMhrSize(right, ETUDE_HAND_SPECS[handSize]);
      profile = measureProfile(right);
    } finally {
      for (const rig of [left, right]) parents.get(rig)?.add(rig.root);
    }
    mhrProfileRef.current = profile;
    idleTracksRef.current = {
      left: buildIdleTrack('left', profile, tempoScale > 0 ? 1 / tempoScale : 1),
      right: buildIdleTrack('right', profile, tempoScale > 0 ? 1 / tempoScale : 1),
    };

    const pool = bakePool();
    if (pool) {
      pool.postMessage({
        type: 'rigs',
        size: handSize,
        rigs: { left: rigData(left), right: rigData(right) },
      });
    }
  }, [mhrRigs, handSize, tempoScale]);

  // Plan Hand-thesia + Etude motion & subscribe to progressive Worker Pool baking
  useEffect(() => {
    if (!needsMhr) return;
    const { left, right } = mhrRigs;
    if (!left || !right) return;

    const adapted = midiToEtudeScore(activeNotes as InputNoteWithOptionalFingering[], { fingeringEngine });
    summaryRef.current = summarizeMusicalFigures(activeNotes, { handSize, fingeringEngine });

    const profile = mhrProfileRef.current;
    // Étude's tempo factor scales its real-ms motion constants into score ms: faster playback
    // (tempoScale > 1) means less score time per real motion, i.e. tempo = 1 / tempoScale.
    const etudeTempo = tempoScale > 0 ? 1 / tempoScale : 1;
    const planKey = `${fingeringEngine}|${handSize}|${tempoScale}|${activeNotes.length}|${activeNotes[0]?.note ?? 0}|${activeNotes[0]?.time ?? 0}|${activeNotes[activeNotes.length - 1]?.note ?? 0}|${activeNotes[activeNotes.length - 1]?.time ?? 0}|${activeNotes[activeNotes.length - 1]?.duration ?? 0}`;
    planKeyRef.current = planKey;
    metricsAccRef.current.maxTipMissMm = 0;
    metricsAccRef.current.maxPenetrationMm = 0;
    bakeProgressRef.current = { done: 0, total: 0, whole: true };
    bakedBytesRef.current = 0;

    // Immediate local plan so play/scrub responds before workers finish baking
    const quickPlan = planPerformance(adapted.score, 0, {
      tempo: etudeTempo,
      hand: handSize,
      pins: adapted.pins,
      profile,
      params: DEFAULT_PARAMS,
    });
    planRef.current = quickPlan;
    summaryRef.current.totalNotes = adapted.score.notes.length;

    bakeStoreRef.current = null;
    const initialSize = { left: poseSize(left), right: poseSize(right) };
    bakeStoreRef.current = new BakeStore(planKey, initialSize);

    const pool = bakePool();
    if (!pool) return;

    const handlePoolMessage = (e: { data: FromPool }) => {
      const msg = e.data;
      if (msg.key !== planKeyRef.current) return;
      if (msg.type === 'planned') {
        planRef.current = msg.plan;
        bakeStoreRef.current = new BakeStore(msg.key, msg.size);
      } else if (msg.type === 'chunk') {
        bakeStoreRef.current?.add(msg.side, msg.chunk, msg.data);
        bakedBytesRef.current += msg.data.byteLength;
      } else if (msg.type === 'progress') {
        bakeProgressRef.current = { done: msg.done, total: msg.total, whole: msg.whole };
      }
    };

    pool.addEventListener('message', handlePoolMessage);
    const playheadMs = synchronizedPlayer.isPlaying
      ? synchronizedPlayer.getCurrentTimelineSec() * 1000
      : currentTimeMsRef.current;

    pool.postMessage({
      type: 'plan',
      key: planKey,
      score: adapted.score,
      part: 0,
      tempo: etudeTempo,
      hand: handSize,
      pins: adapted.pins,
      profile,
      from: playheadMs,
    });

    return () => {
      pool.removeEventListener('message', handlePoolMessage);
      bakeStoreRef.current = null;
    };
  }, [activeNotes, mhrRigs, needsMhr, fingeringEngine, handSize, tempoScale, currentTimeMsRef]);

  useFrame((_, delta) => {
    const cssW = size.width;
    const cssH = size.height;
    if (cssW < 4 || cssH < 4) return;

    const { startCol, spanCols } = cameraViewportRef.current;
    const effSpan = Math.max(1, spanCols);
    const whiteKeyWidth = cssW / effSpan;
    const keyHeight = cssH / OVERLAY_HEIGHT_FACTOR;
    const keyLenZ = keyHeight / Math.max(1, whiteKeyWidth);

    const ortho = camera as THREE.OrthographicCamera;
    if (ortho.isOrthographicCamera) {
      const c = camCacheRef.current;
      if (c.startCol !== startCol || c.spanCols !== effSpan || c.w !== cssW || c.h !== cssH) {
        c.startCol = startCol;
        c.spanCols = effSpan;
        c.w = cssW;
        c.h = cssH;

        const cx = startCol + effSpan * 0.5;
        const cz = OVERLAY_HEIGHT_FACTOR * 0.5 * keyLenZ;
        const halfV = OVERLAY_HEIGHT_FACTOR * 0.5 * keyLenZ * COS_ALPHA;

        ortho.left = -effSpan * 0.5;
        ortho.right = effSpan * 0.5;
        ortho.top = halfV;
        ortho.bottom = -halfV;
        ortho.near = 0.1;
        ortho.far = 200;
        ortho.position.set(cx, CAM_DIST * COS_ALPHA, cz + CAM_DIST * SIN_ALPHA);
        ortho.lookAt(cx, 0, cz);
        ortho.updateProjectionMatrix();
      }
    }

    const audioTimeSec = synchronizedPlayer.isPlaying
      ? synchronizedPlayer.getCurrentTimelineSec()
      : currentTimeMsRef.current / 1000;
    const audioTimeMs = audioTimeSec * 1000;

    let frameMaxTipMissMm = 0;
    let frameMaxPenMm = 0;

    // 1. Update MHR + Etude hands
    const mhrLeft = mhrRigsRef.current.left;
    const mhrRight = mhrRigsRef.current.right;
    if (needsMhr && mhrLeft && mhrRight && mhrWorldGroupRef.current) {
      const unitScale = 1 / KEYS.whitePitch;
      // Placement derivation (position/scale only): solve the overlay group's Z offset and depth
      // squash from the current key geometry so Étude's white/black fingertip contacts land at
      // FINGERTIP_Y_WHITE / FINGERTIP_Y_BLACK (fractions from the keys' front edge) in EVERY view.
      // Camera: screenY(y,z) = y*sinA - (z-cz)*cosA, cz = OVERLAY_HEIGHT_FACTOR*keyLenZ/2,
      // halfV = OVERLAY_HEIGHT_FACTOR*keyLenZ/2*COS_ALPHA; keyboard band spans screenY
      // [halfV*(1-2/H), +halfV] on this top-anchored canvas.
      const S = HAND_SCALE_PER_KEY;
      const czCam = (OVERLAY_HEIGHT_FACTOR * keyLenZ) / 2;
      const halfV = czCam * COS_ALPHA;
      const bandBottom = halfV * (1 - 2 / OVERLAY_HEIGHT_FACTOR);
      const bandScreen = (2 * halfV) / OVERLAY_HEIGHT_FACTOR;
      const targetW = bandBottom + FINGERTIP_Y_WHITE * bandScreen;
      const targetB = bandBottom + FINGERTIP_Y_BLACK * bandScreen;
      let squash =
        (targetB - targetW - BLACK_CONTACT_Y_MM * unitScale * S * SIN_ALPHA) /
        ((WHITE_CONTACT_Z_MM - BLACK_CONTACT_Z_MM) * unitScale * S * COS_ALPHA);
      squash = Math.max(HAND_Z_SQUASH_MIN, Math.min(HAND_Z_SQUASH_MAX, squash));
      // screenY(0, WHITE_Z) = -(posZ + WHITE_Z*u*sq*S - czCam)*cosA = targetW  ->  solve posZ
      const posZ = -targetW / COS_ALPHA - WHITE_CONTACT_Z_MM * unitScale * squash * S + czCam;
      mhrWorldGroupRef.current.position.set(
        c4ColRef.current - C4_KEY_CENTER_MM * unitScale * S,
        0,
        posZ
      );
      mhrWorldGroupRef.current.scale.set(unitScale * S, unitScale * S, unitScale * squash * S);

      // Focus worker baking around playhead when seeking/jumping
      const pool = bakePool();
      if (
        pool &&
        planKeyRef.current &&
        Math.abs(audioTimeMs - metricsAccRef.current.lastWantSentMs) > (BAKE_STEP * BAKE_CHUNK) * 0.5
      ) {
        metricsAccRef.current.lastWantSentMs = audioTimeMs;
        pool.postMessage({ type: 'want', key: planKeyRef.current, t: audioTimeMs });
      }

      const plan = planRef.current;
      const store = bakeStoreRef.current;
      const sides = [
        ['left', mhrLeft],
        ['right', mhrRight],
      ] as const;

      const poseFrozen =
        audioTimeMs === lastPoseMsRef.current && manualActiveKeysRef.current === lastManualKeysRef.current;
      if (!poseFrozen) {
        lastPoseMsRef.current = audioTimeMs;
        lastManualKeysRef.current = manualActiveKeysRef.current;
      const runDiag = performance.now() - lastDiagMsRef.current >= 250;
      if (runDiag) lastDiagMsRef.current = performance.now();

      // Étude's IK (solveFinger/solveHand) works in scene-root millimetres: its target transform reads
      // the rig's parent chain. Parenting the rigs under the scaled overlay group would corrupt every
      // solve (targets land metres away), so pose parentless in mm space and re-attach for rendering.
      const worldGroup = mhrWorldGroupRef.current;
      for (const rig of [mhrLeft, mhrRight]) worldGroup.remove(rig.root);

      for (let hi = 0; hi < 2; hi++) {
        const [side, rig] = sides[hi];
        const track = plan?.hands[side] ?? idleTracksRef.current[side];
        if (!track) continue;

        const frame = (frameScratchRef.current[side] = sampleHand(track, audioTimeMs, frameScratchRef.current[side]));
        wristInfoRef.current[side].x = frame.wrist.x;
        wristInfoRef.current[side].active = MHR_FINGERS.some((f) => frame.phase[f] !== 'idle');
        const hasBaked = store && plan?.hands[side] ? store.has(side, audioTimeMs) : false;
        if (!hasBaked || !store!.pose(rig, side, audioTimeMs)) {
          poseHand(rig, track, audioTimeMs, frame, undefined, true);
        }

        // Compute contact miss & unplayed-key penetration (throttled diagnostics, ~4Hz)
        for (let fi = 0; fi < 5; fi++) {
          const f = MHR_FINGERS[fi];
          if (runDiag && frame.phase[f] === 'key') {
            // Parentless during posing, so contactPoint is already in Étude millimetres.
            contactPoint(rig, f, tipWorldScratchRef.current);
            const tPos = frame.tips[f];
            const miss = Math.hypot(
              tipWorldScratchRef.current.x - tPos.x,
              tipWorldScratchRef.current.y - tPos.y,
              tipWorldScratchRef.current.z - tPos.z
            );
            if (miss > frameMaxTipMissMm) frameMaxTipMissMm = miss;
          }

          // Update target markers in MHR local millimeter group space
          if (showTargetMarkers) {
            const idx = hi * 5 + fi;
            const mesh = markerMeshesRef.current[idx];
            const mat = markerMatsRef.current[idx];
            if (mesh && mat) {
              const pt = frame.tips[f];
              mesh.visible = true;
              mesh.position.set(pt.x, pt.y, pt.z);
              const phase = frame.phase[f];
              if (phase === 'key') {
                mesh.scale.setScalar(1.2);
                mat.color.copy(COLOR_PRESS);
                mat.opacity = 0.95;
              } else if (phase === 'reach' || phase === 'release') {
                mesh.scale.setScalar(0.95);
                mat.color.copy(COLOR_REACH);
                mat.opacity = 0.85;
              } else {
                mesh.scale.setScalar(0.65);
                mat.color.copy(COLOR_REST);
                mat.opacity = 0.42;
              }
            }
          }
        }

        const downMap = downMapScratchRef.current;
        const pressing = pressingScratchRef.current;
        downMap.clear();
        for (let di = 0; di < frame.down.length; di++) {
          downMap.set(frame.down[di].pitch, frame.down[di].depth);
        }
        for (let fi = 0; fi < 5; fi++) {
          const f = MHR_FINGERS[fi];
          delete pressing[f];
          if (frame.phase[f] === 'key') {
            const c = track.byFinger[f].find((item) => item.start <= audioTimeMs && audioTimeMs <= item.up);
            if (c) pressing[f] = c.pitch;
          }
        }
        const keyState = { down: downMap, own: pressing };
        if (runDiag) {
          for (let fi = 0; fi < 5; fi++) {
            const p = bodyClearance(rig, MHR_FINGERS[fi], keyState);
            if (p > frameMaxPenMm) frameMaxPenMm = p;
          }
        }
      }
    }

    // Minimum-gap guard (placement only): if both wrists are active and closer than
    // MIN_HAND_GAP_MM in Étude mm, shift each hand rigidly away from the other along X.
    // Runs parentless, so root.matrix translation X is the wrist position in mm.
    if (needsMhr && mhrLeft && mhrRight && mhrWorldGroupRef.current) {
      const gap = wristInfoRef.current.right.x - wristInfoRef.current.left.x;
      if (wristInfoRef.current.left.active && wristInfoRef.current.right.active && gap < MIN_HAND_GAP_MM) {
        const shift = Math.min((MIN_HAND_GAP_MM - gap) / 2, MAX_HAND_SHIFT_MM);
        mhrLeft.root.matrix.elements[12] -= shift;
        mhrRight.root.matrix.elements[12] += shift;
      }
    }

    // Re-attach MHR rigs under the overlay group for this frame's render.
    if (needsMhr && mhrLeft && mhrRight && mhrWorldGroupRef.current) {
      for (const rig of [mhrLeft, mhrRight]) {
        if (rig.root.parent !== mhrWorldGroupRef.current) mhrWorldGroupRef.current.add(rig.root);
      }
    }

      } // end if (!poseFrozen)

    // 2. Update Legacy GLB hands (when in legacy or side-by-side comparison mode)
    const { L: legacyL, R: legacyR } = legacyRigsRef.current;
    if (needsLegacy && legacyL && legacyR) {
      const geom = geomScratchRef.current;
      geom.keyLenZ = keyLenZ;
      geom.getKeyX = getKeyXRef.current;

      geom.defaultRestCenterX = defaultCentersRef.current.L;
      stepLegacyHandRig(
        legacyL,
        legacyScheduleRef.current.L,
        audioTimeSec,
        delta,
        geom,
        manualActiveKeysRef.current,
        legacyR.wristX
      );

      geom.defaultRestCenterX = defaultCentersRef.current.R;
      stepLegacyHandRig(
        legacyR,
        legacyScheduleRef.current.R,
        audioTimeSec,
        delta,
        geom,
        manualActiveKeysRef.current,
        legacyL.wristX
      );

      if (!needsMhr && showTargetMarkers) {
        for (let h = 0; h < 2; h++) {
          const rig = h === 0 ? legacyL : legacyR;
          for (let f = 0; f < 5; f++) {
            const idx = h * 5 + f;
            const mesh = markerMeshesRef.current[idx];
            const mat = markerMatsRef.current[idx];
            if (!mesh || !mat) continue;
            mesh.visible = true;
            mesh.position.copy(rig.fingers[f].target);
            if (rig.fingers[f].stateKind === 2) {
              mesh.scale.setScalar(1.15);
              mat.color.copy(COLOR_PRESS);
              mat.opacity = 0.95;
            } else if (rig.fingers[f].stateKind === 1) {
              mesh.scale.setScalar(0.95);
              mat.color.copy(COLOR_REACH);
              mat.opacity = 0.85;
            } else {
              mesh.scale.setScalar(0.65);
              mat.color.copy(COLOR_REST);
              mat.opacity = 0.42;
            }
          }
        }
      }
    }

    // Hide markers when toggled off
    if (!showTargetMarkers) {
      for (let i = 0; i < 10; i++) {
        const mesh = markerMeshesRef.current[i];
        if (mesh) mesh.visible = false;
      }
    }

    // Throttled Hands Lab diagnostics report (~4 Hz, never every frame)
    const acc = metricsAccRef.current;
    acc.frames += 1;
    acc.elapsed += Math.min(0.25, delta);
    if (frameMaxTipMissMm > acc.maxTipMissMm) acc.maxTipMissMm = frameMaxTipMissMm;
    if (frameMaxPenMm > acc.maxPenetrationMm) acc.maxPenetrationMm = frameMaxPenMm;

    const nowMs = performance.now();
    if (onMetricsUpdate && nowMs - acc.lastReportMs >= 260) {
      const fps = acc.elapsed > 0 ? Math.round(acc.frames / acc.elapsed) : 60;
      acc.frames = 0;
      acc.elapsed = 0;
      acc.lastReportMs = nowMs;

      const prog = bakeProgressRef.current;
      const bytes = bakedBytesRef.current;
      onMetricsUpdate({
        engineMode,
        fingeringEngine,
        handSize,
        fps,
        bakeDone: prog.done,
        bakeTotal: prog.total,
        bakeWhole: prog.whole,
        bufferMemoryKb: Math.round(bytes / 1024),
        maxTipMissMm: Math.round(acc.maxTipMissMm * 100) / 100,
        maxPenetrationMm: Math.round(acc.maxPenetrationMm * 100) / 100,
        summary: summaryRef.current,
      });
    }
  });

  // Render target markers inside MHR world group when MHR is active (millimetre scale) or overlay world when legacy-only
  const markerRadius = needsMhr ? 3.2 : 0.14;
  const markerElements = MARKER_INDICES.map((idx) => (
    <mesh
      key={idx}
      ref={(el) => {
        markerMeshesRef.current[idx] = el;
      }}
      visible={showTargetMarkers}
      renderOrder={20}
    >
      <sphereGeometry args={[markerRadius, 12, 10]} />
      <meshBasicMaterial
        ref={(el) => {
          markerMatsRef.current[idx] = el;
        }}
        color={0x34d399}
        transparent
        opacity={0.85}
        depthTest={false}
        toneMapped={false}
      />
    </mesh>
  ));

  return (
    <>
      <ambientLight intensity={0.62} />
      <hemisphereLight args={[0xfff7ed, 0x222634, 0.6]} />
      <directionalLight position={[28, 36, 18]} intensity={1.38} color={0xfff4e6} />
      <directionalLight position={[10, 14, -22]} intensity={0.45} color={0xc7d2fe} />

      {needsMhr && (
        <group ref={mhrWorldGroupRef}>
          {mhrRigs.left && <primitive object={mhrRigs.left.root} />}
          {mhrRigs.right && <primitive object={mhrRigs.right.root} />}
          {markerElements}
        </group>
      )}

      {needsLegacy && (
        <>
          {legacyRigs.L && <primitive object={legacyRigs.L.root} />}
          {legacyRigs.R && <primitive object={legacyRigs.R.root} />}
          {!needsMhr && markerElements}
        </>
      )}
    </>
  );
};

export const PianoHandsOverlay: React.FC<PianoHandsOverlayProps> = ({
  activeNotes,
  keysLayoutMap,
  numWhiteKeys,
  cameraViewportRef,
  currentTimeMsRef,
  showTargetMarkers = false,
  subscribeToActiveKeys,
  engineMode = 'mhr-etude',
  fingeringEngine = 'handthesia',
  handSize = 'medium',
  tempoScale = 1.0,
  onMetricsUpdate,
}) => {
  const manualActiveKeysRef = useRef<Set<number>>(new Set());
  const [contextLost, setContextLost] = useState(false);

  useEffect(() => {
    if (!subscribeToActiveKeys) return;
    return subscribeToActiveKeys((keys) => {
      manualActiveKeysRef.current = keys;
    });
  }, [subscribeToActiveKeys]);

  const getKeyX = useMemo(() => {
    // Absolute white-key index (A0 = 0), matching the layout's whiteIndex numbering.
    const absWhite = (midi: number): number => {
      const m = isBlackKeyMidi(midi) ? midi - 1 : midi;
      const pc = ((m % 12) + 12) % 12;
      const whitesBefore = [0, 1, 1, 2, 2, 3, 4, 4, 5, 5, 6, 6][pc];
      return Math.floor(m / 12) * 7 + whitesBefore - 12;
    };
    const layoutMinMidi = keysLayoutMap.keys().next().value as number | undefined;
    const layoutMinWhite = layoutMinMidi !== undefined ? absWhite(layoutMinMidi) : 0;
    return (midi: number): number => {
      const info = keysLayoutMap.get(midi);
      if (info) {
        return info.isBlack ? info.whiteIndex + 1.0 : info.whiteIndex + 0.5;
      }
      // Pitch outside the current layout: place it by absolute white distance from the layout's
      // first key (correct even when C4 itself is not in the layout).
      const rel = absWhite(midi) - layoutMinWhite;
      return isBlackKeyMidi(midi) ? rel + 1.0 : rel + 0.5;
    };
  }, [keysLayoutMap]);

  const getKeyXRef = useRef(getKeyX);
  getKeyXRef.current = getKeyX;

  const c4Col = useMemo(() => getKeyX(60), [getKeyX]);
  const c4ColRef = useRef(c4Col);
  c4ColRef.current = c4Col;

  const legacySchedule = useMemo<HandFingeringSchedule>(() => {
    const notes = activeNotes as InputNoteWithOptionalFingering[];
    return fingeringEngine === 'etude'
      ? buildEtudeFingeringSchedule(notes, getKeyX)
      : buildHandFingeringSchedule(notes, getKeyX);
  }, [activeNotes, getKeyX, fingeringEngine]);

  const legacyScheduleRef = useRef(legacySchedule);
  legacyScheduleRef.current = legacySchedule;

  const defaultCenters = useMemo(() => {
    const c4X = getKeyX(60);
    return {
      L: c4X - 6.0,
      R: c4X + 3.5,
    };
  }, [getKeyX]);
  const defaultCentersRef = useRef(defaultCenters);
  defaultCentersRef.current = defaultCenters;

  // Keep keyCenter referenced cleanly for calibration sanity
  void keyCenter;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute top-0 left-0 w-full z-30 select-none"
      style={{
        height: `${OVERLAY_HEIGHT_FACTOR * 100}%`,
        // Clip at the keyboard's bottom edge (canvas fraction 1/OVERLAY_HEIGHT_FACTOR from the top):
        // hands draw freely over the keys and fade out immediately below the keyboard, so forearms
        // never cover the sheet-music strip or its title.
        maskImage: `linear-gradient(to bottom, black 0%, black ${(100 / OVERLAY_HEIGHT_FACTOR).toFixed(2)}%, transparent ${(100 / OVERLAY_HEIGHT_FACTOR + CLIP_FADE_BELOW_KEYBOARD * 100).toFixed(2)}%)`,
        WebkitMaskImage: `linear-gradient(to bottom, black 0%, black ${(100 / OVERLAY_HEIGHT_FACTOR).toFixed(2)}%, transparent ${(100 / OVERLAY_HEIGHT_FACTOR + CLIP_FADE_BELOW_KEYBOARD * 100).toFixed(2)}%)`,
      }}
    >
      {!contextLost && (
        <Canvas
          orthographic
          dpr={[1, 2]}
          gl={{ alpha: true, antialias: true, powerPreference: 'high-performance' }}
          camera={{ position: [18, 49, 55], near: 0.1, far: 200 }}
          className="w-full h-full block"
        >
          <HandsScene
            activeNotes={activeNotes}
            legacyScheduleRef={legacyScheduleRef}
            getKeyXRef={getKeyXRef}
            c4ColRef={c4ColRef}
            defaultCentersRef={defaultCentersRef}
            cameraViewportRef={cameraViewportRef}
            currentTimeMsRef={currentTimeMsRef}
            manualActiveKeysRef={manualActiveKeysRef}
            showTargetMarkers={showTargetMarkers}
            engineMode={engineMode}
            fingeringEngine={fingeringEngine}
            handSize={handSize}
            tempoScale={tempoScale}
            onMetricsUpdate={onMetricsUpdate}
            onContextLostChange={setContextLost}
          />
        </Canvas>
      )}
    </div>
  );
};
