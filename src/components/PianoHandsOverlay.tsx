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
  HAND_KEY_SCALE,
  WHITE_KEY_METRES,
  loadHandRig as loadLegacyHandRig,
  stepHandRig as stepLegacyHandRig,
  type HandRig as LegacyHandRig,
  type KeyStrikeGeometry,
} from '../lib/handRig';
import { HAND_SPECS, type HandSize } from '../hands/spec';
import {
  summarizeMusicalFigures,
  type FingeringEngineMode,
  type MusicalFigureSummary,
} from '../hands/handthesiaAdapter';
import { buildEtudeFingeringSchedule } from '../hands/etudeFingering';

export interface HandsLabMetrics {
  fingeringEngine: FingeringEngineMode;
  handSize: HandSize;
  fps: number;
  maxTipMissMm: number;
  maxPenetrationMm: number;
  summary: MusicalFigureSummary;
}

export interface PianoHandsOverlayProps {
  activeNotes: MIDINote[];
  keysLayoutMap: Map<number, PianoKeyInfo>;
  numWhiteKeys: number;
  cameraViewportRef: React.MutableRefObject<{ startCol: number; spanCols: number }>;
  currentTimeMsRef: React.MutableRefObject<number>;
  isPlaying: boolean;
  showTargetMarkers?: boolean;
  subscribeToActiveKeys?: (cb: (keys: Set<number>) => void) => () => void;
  fingeringEngine?: FingeringEngineMode;
  handSize?: HandSize;
  tempoScale?: number;
  onMetricsUpdate?: (metrics: HandsLabMetrics) => void;
}

interface HandsSceneProps {
  legacyScheduleRef: React.MutableRefObject<HandFingeringSchedule>;
  getKeyXRef: React.MutableRefObject<(midi: number) => number>;
  defaultCentersRef: React.MutableRefObject<{ L: number; R: number }>;
  cameraViewportRef: React.MutableRefObject<{ startCol: number; spanCols: number }>;
  currentTimeMsRef: React.MutableRefObject<number>;
  manualActiveKeysRef: React.MutableRefObject<Set<number>>;
  showTargetMarkers: boolean;
  fingeringEngine: FingeringEngineMode;
  handSize: HandSize;
  summary: MusicalFigureSummary;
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

const MARKER_INDICES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

const HandsScene: React.FC<HandsSceneProps> = ({
  legacyScheduleRef,
  getKeyXRef,
  defaultCentersRef,
  cameraViewportRef,
  currentTimeMsRef,
  manualActiveKeysRef,
  showTargetMarkers,
  fingeringEngine,
  handSize,
  summary,
  onMetricsUpdate,
  onContextLostChange,
}) => {
  const { camera, size, gl } = useThree();

  const [legacyRigs, setLegacyRigs] = useState<{ L: LegacyHandRig | null; R: LegacyHandRig | null }>({
    L: null,
    R: null,
  });
  const legacyRigsRef = useRef<{ L: LegacyHandRig | null; R: LegacyHandRig | null }>({
    L: null,
    R: null,
  });

  const markerMeshesRef = useRef<Array<THREE.Mesh | null>>(new Array(10).fill(null));
  const markerMatsRef = useRef<Array<THREE.MeshBasicMaterial | null>>(new Array(10).fill(null));
  const camCacheRef = useRef({ startCol: -1, spanCols: -1, w: -1, h: -1 });
  const geomScratchRef = useRef<KeyStrikeGeometry>({
    keyLenZ: 3.2,
    getKeyX: (m) => getKeyXRef.current(m),
    defaultRestCenterX: 25,
  });

  const metricsAccRef = useRef({
    frames: 0,
    elapsed: 0,
    lastReportMs: 0,
    maxTipMissMm: 0,
    maxPenetrationMm: 0,
  });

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

  // Load rigged hand GLBs once (public/models/hand_L.glb & hand_R.glb)
  useEffect(() => {
    let cancelled = false;
    let loadedL: LegacyHandRig | null = null;
    let loadedR: LegacyHandRig | null = null;

    Promise.all([
      loadLegacyHandRig('L', '/models/hand_L.glb'),
      loadLegacyHandRig('R', '/models/hand_R.glb'),
    ])
      .then(([left, right]) => {
        if (cancelled) {
          disposeLegacyRigResources(left);
          disposeLegacyRigResources(right);
          return;
        }
        loadedL = left;
        loadedR = right;
        legacyRigsRef.current = { L: left, R: right };
        setLegacyRigs({ L: left, R: right });
      })
      .catch((err) => {
        console.error('[PianoHandsOverlay] Failed to load hand GLBs:', err);
      });

    return () => {
      cancelled = true;
      legacyRigsRef.current = { L: null, R: null };
      if (loadedL) disposeLegacyRigResources(loadedL);
      if (loadedR) disposeLegacyRigResources(loadedR);
    };
  }, []);

  // Apply the selected hand-span preset to the loaded rigs.
  useEffect(() => {
    const spec = HAND_SPECS[handSize];
    for (const rig of [legacyRigs.L, legacyRigs.R]) {
      if (!rig) continue;
      rig.root.scale.setScalar(HAND_KEY_SCALE * spec.scale);
    }
  }, [legacyRigs, handSize]);

  // Reset accumulated diagnostics whenever the passage or planner changes.
  useEffect(() => {
    const acc = metricsAccRef.current;
    acc.maxTipMissMm = 0;
    acc.maxPenetrationMm = 0;
    acc.frames = 0;
    acc.elapsed = 0;
  }, [summary, fingeringEngine, handSize]);

  useFrame((_, delta) => {
    const cssW = size.width;
    const cssH = size.height;
    if (cssW < 4 || cssH < 4) return;

    const { startCol, spanCols } = cameraViewportRef.current;
    const effSpan = Math.max(1, spanCols);
    const whiteKeyWidth = cssW / effSpan;
    const keyHeight = cssH / 2.4;
    const keyLenZ = keyHeight / Math.max(1, whiteKeyWidth);

    const ortho = camera as THREE.OrthographicCamera;
    if (ortho.isOrthographicCamera) {
      const c = camCacheRef.current;
      if (c.startCol !== startCol || c.spanCols !== effSpan || c.w !== cssW || c.h !== cssH) {
        c.startCol = startCol;
        c.spanCols = effSpan;
        c.w = cssW;
        c.h = cssH;

        const OVERLAY_HEIGHT_FACTOR = 2.4;
        const CAM_ELEVATION_RAD = 0.34;
        const cosAlpha = Math.cos(CAM_ELEVATION_RAD);
        const sinAlpha = Math.sin(CAM_ELEVATION_RAD);
        const CAM_DIST = 50;

        const cx = startCol + effSpan * 0.5;
        const cz = OVERLAY_HEIGHT_FACTOR * 0.5 * keyLenZ;
        const halfV = OVERLAY_HEIGHT_FACTOR * 0.5 * keyLenZ * cosAlpha;

        ortho.left = -effSpan * 0.5;
        ortho.right = effSpan * 0.5;
        ortho.top = halfV;
        ortho.bottom = -halfV;
        ortho.near = 0.1;
        ortho.far = 200;
        ortho.position.set(cx, CAM_DIST * cosAlpha, cz + CAM_DIST * sinAlpha);
        ortho.lookAt(cx, 0, cz);
        ortho.updateProjectionMatrix();
      }
    }

    const audioTimeSec = synchronizedPlayer.isPlaying
      ? synchronizedPlayer.getCurrentTimelineSec()
      : currentTimeMsRef.current / 1000;

    let frameMaxTipMissMm = 0;
    let frameMaxPenMm = 0;

    const { L: legacyL, R: legacyR } = legacyRigsRef.current;
    if (legacyL && legacyR) {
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

      for (let h = 0; h < 2; h++) {
        const rig = h === 0 ? legacyL : legacyR;
        for (let f = 0; f < 5; f++) {
          const finger = rig.fingers[f];
          const isPressing = finger.stateKind === 2;

          if (isPressing) {
            const missMm = finger.actualTip.distanceTo(finger.target) * WHITE_KEY_METRES * 1000;
            if (missMm > frameMaxTipMissMm) frameMaxTipMissMm = missMm;

            const penMm =
              Math.max(0, finger.target.y - finger.actualTip.y) * WHITE_KEY_METRES * 1000;
            if (penMm > frameMaxPenMm) frameMaxPenMm = penMm;
          }

          if (showTargetMarkers) {
            const idx = h * 5 + f;
            const mesh = markerMeshesRef.current[idx];
            const mat = markerMatsRef.current[idx];
            if (!mesh || !mat) continue;
            mesh.visible = true;
            mesh.position.copy(finger.target);
            if (finger.stateKind === 2) {
              mesh.scale.setScalar(1.15);
              mat.color.setHex(0x34d399);
              mat.opacity = 0.95;
            } else if (finger.stateKind === 1) {
              mesh.scale.setScalar(0.95);
              mat.color.setHex(0xfbbf24);
              mat.opacity = 0.85;
            } else {
              mesh.scale.setScalar(0.65);
              mat.color.setHex(0x94a3b8);
              mat.opacity = 0.42;
            }
          }
        }
      }
    }

    if (!showTargetMarkers) {
      for (let i = 0; i < 10; i++) {
        const mesh = markerMeshesRef.current[i];
        if (mesh) mesh.visible = false;
      }
    }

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
      onMetricsUpdate({
        fingeringEngine,
        handSize,
        fps,
        maxTipMissMm: Math.round(acc.maxTipMissMm * 100) / 100,
        maxPenetrationMm: Math.round(acc.maxPenetrationMm * 100) / 100,
        summary,
      });
    }
  });

  const markerElements = MARKER_INDICES.map((idx) => (
    <mesh
      key={idx}
      ref={(el) => {
        markerMeshesRef.current[idx] = el;
      }}
      visible={showTargetMarkers}
      renderOrder={20}
    >
      <sphereGeometry args={[0.14, 12, 10]} />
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

      {legacyRigs.L && <primitive object={legacyRigs.L.root} />}
      {legacyRigs.R && <primitive object={legacyRigs.R.root} />}
      {markerElements}
    </>
  );
};

export const PianoHandsOverlay: React.FC<PianoHandsOverlayProps> = ({
  activeNotes,
  keysLayoutMap,
  numWhiteKeys,
  cameraViewportRef,
  currentTimeMsRef,
  isPlaying,
  showTargetMarkers = false,
  subscribeToActiveKeys,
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
    const totalWhite = Math.max(1, numWhiteKeys);
    return (midi: number): number => {
      const info = keysLayoutMap.get(midi);
      if (info) {
        return info.isBlack ? info.whiteIndex + 1.0 : info.whiteIndex + 0.5;
      }
      const c4Info = keysLayoutMap.get(60);
      const baseWhiteIdx = c4Info ? c4Info.whiteIndex : Math.floor(totalWhite * 0.5);
      const estWhiteOffset = ((midi - 60) / 12) * 7;
      return baseWhiteIdx + estWhiteOffset + (isBlackKeyMidi(midi) ? 0.5 : 0.0) + 0.5;
    };
  }, [keysLayoutMap, numWhiteKeys]);

  const getKeyXRef = useRef(getKeyX);
  getKeyXRef.current = getKeyX;

  const legacySchedule = useMemo<HandFingeringSchedule>(() => {
    const notes = activeNotes as InputNoteWithOptionalFingering[];
    return fingeringEngine === 'etude'
      ? buildEtudeFingeringSchedule(notes, getKeyX)
      : buildHandFingeringSchedule(notes, getKeyX);
  }, [activeNotes, getKeyX, fingeringEngine]);

  const legacyScheduleRef = useRef(legacySchedule);
  legacyScheduleRef.current = legacySchedule;

  const summary = useMemo<MusicalFigureSummary>(
    () => summarizeMusicalFigures(activeNotes, { handSize, fingeringEngine }),
    [activeNotes, handSize, fingeringEngine]
  );

  const defaultCenters = useMemo(() => {
    const c4X = getKeyX(60);
    return {
      L: c4X - 6.0,
      R: c4X + 3.5,
    };
  }, [getKeyX]);
  const defaultCentersRef = useRef(defaultCenters);
  defaultCentersRef.current = defaultCenters;

  // Playback state and tempo are owned by App/synchronizedPlayer; kept in the
  // prop contract so the overlay renders against the same master clock.
  void isPlaying;
  void tempoScale;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute top-0 left-0 w-full h-[240%] z-30 select-none [mask-image:linear-gradient(to_bottom,black_0%,black_26%,transparent_41%)]"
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
            legacyScheduleRef={legacyScheduleRef}
            getKeyXRef={getKeyXRef}
            defaultCentersRef={defaultCentersRef}
            cameraViewportRef={cameraViewportRef}
            currentTimeMsRef={currentTimeMsRef}
            manualActiveKeysRef={manualActiveKeysRef}
            showTargetMarkers={showTargetMarkers}
            fingeringEngine={fingeringEngine}
            handSize={handSize}
            summary={summary}
            onMetricsUpdate={onMetricsUpdate}
            onContextLostChange={setContextLost}
          />
        </Canvas>
      )}
    </div>
  );
};
