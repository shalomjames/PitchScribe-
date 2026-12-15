# PitchScribe Realistic 3D Piano Hand Animation System

## Overview
PitchScribe combines four modular subsystems to render anatomically accurate, musically intelligent piano hands synchronized with hardware DAC audio playback:

1. **Meta Momentum Human Rig (MHR)** (`public/models/hand_mhr_L.glb`, `public/models/hand_mhr_R.glb`, `Apache-2.0`)
   - High-resolution hand + forearm meshes (**11,984 vertices / 22,568 triangles** per hand, **731 KB** each after draco-free optimization via `scripts/optimize-mhr-hands.mjs` and `tools/build-hands-mhr.py`).
   - 20-bone anatomical hierarchy per hand:
     - Arm/Wrist: `forearm` -> `forearm_twist` -> `wrist_twist` -> `wrist`
     - Thumb: `thumb_cmc` -> `thumb_mcp` -> `thumb_ip`
     - Index / Middle / Ring / Pinky: `{finger}_prox` -> `{finger}_midd` -> `{finger}_dist` (plus `pinky_meta` palmar cupping bone)
   - Rendered with PitchScribe's 3-step `MeshToonMaterial` ramp and skinned inverted-hull outline (`src/hands/rig.ts`).

2. **Étude Motion & Kinematics Engine** (`src/hands/*`, `MIT-0`)
   - **Anatomical Sizing (`spec.ts`, `rig.ts`, `profile.ts`)**: Greiner (1991) hand span calibration (`small`, `medium`, `large`) measuring tip pads, reach envelopes, and key heights directly from the rigged MHR mesh.
   - **Analytical + WASM SIMD Chain IK (`chain.ts`, `kernel.ts`, `kernel.wasm`)**: Closed-loop thumb CMC Crisco roll, log-sum-exp fingertip pad contact support, and finger flexion limits.
   - **7-DOF Arm & Palm Arch IK (`arm.ts`, `ik.ts`, `clearance.ts`)**: 2-bone elbow-shoulder wrist placement, wrist flexion/deviation clamping, palm-arch cupping for octaves/wide chords, and unplayed-key body clearance checks.
   - **Minimum-Jerk Motion & Pose Solver (`motion.ts`, `pose.ts`)**: Anticipation reaches, attack/hold/release envelopes, thumb-under scale crossing, wrist rotation/elevation transitions, Furuya (2011) inter-finger enslaving, and relaxed hover postures.
   - **Web Worker Bake Pipeline (`bake.ts`, `bakeCache.ts`, `bake.worker.ts`, `bakePool.ts`)**: Pre-bakes 60 FPS pose chunks off the main thread with delta-compressed OPFS persistence and progressive quick-pose fallback while chunks stream in.

3. **Hand-thesia Musical Intelligence** (`src/lib/handthesia/*`, `src/hands/handthesiaAdapter.ts`, `MIT`)
   - Splits MIDI tracks into Left/Right hands (`splitHands`), detects scales/arpeggios/trills/chords (`groupNotes`, `findTrills`, `detectFigures`), and solves musical fingering (`fingerHand`).
   - Integrated into Étude via `adaptMidiToPerformanceInput`, with selectable `'handthesia'` (musical idiom-aware) or `'etude'` (pure Viterbi) modes in Hands Lab.

4. **PitchScribe Synchronization & Overlay** (`src/components/PianoHandsOverlay.tsx`, `src/components/HandsLabPanel.tsx`)
   - **Audio Clock**: Driven by `synchronizedPlayer.getCurrentTimelineSec()` during playback and `currentTimeMsRef` when paused/scrubbing.
   - **Tempo & Transpose**: `tempoScale` (`0.5x–1.5x`) adjusts biomechanical attack/release parameters without drifting from the score clock; `activeNotes` already carries user transposition (`transpose: 0` in adapter to prevent double-transposition).
   - **Isotropic Alignment**: Uniform `1 / KEYS.whitePitch` calibration anchored to `BLACK_FRONT` (`0.62 * keyLenZ`) and Middle C (`c4Col`).
   - **Fallback & Comparison**: Legacy GLB rigs (`public/models/hand_L.glb`, `hand_R.glb`) remain available via `'legacy'` and translucent `'side-by-side'` comparison modes.

---

## Reference Library & Offline Landmark Extraction
- `src/hands/reference/benchmarks.ts` provides **7 interactive benchmarks** (`2-Oct C Scale`, `C Arpeggio`, `I-IV-V7-I`, `Wide Octaves`, `Minuet in G`, `Fast 2-Hand`, `Trills/Chromatic`) and **12 technique studies** covering all 12 categories (`scales`, `arpeggios`, `chords`, `progressions`, `octaves`, `trills`, `fast-passages`, `thumb-crossings`, `jumps`, `legato`, `staccato`, `two-hand`).
- `scripts/extract_mediapipe_landmarks.py` allows offline extraction of normalized 21-landmark pianist reference frames from performance videos paired with MIDI using MediaPipe Hands (`Apache-2.0`).

---

## Running Verification
```bash
npx tsx scripts/test-hands-suite.ts
```

## Known Limitations
- Organic MHR distal finger pads can softly graze adjacent raised black-key side edges by ~0.5–2.8 mm during dense chords or full octaves while pressing adjacent white keys to full 10 mm dip.
- Extreme chords exceeding a pianist's physical span (e.g., 10ths on a `small` hand) are automatically rolled/dropped via Étude's physical reachability constraint rather than hyper-extending finger joints.
