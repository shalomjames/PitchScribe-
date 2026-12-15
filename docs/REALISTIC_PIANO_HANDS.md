# PitchScribe 3D Piano Hands

## Overview
The **Hands & Score** player view renders two rigged 3D hands over the concert-piano keyboard so learners can see both the fingering and the hand posture while a piece plays.

The system is built from these pieces:

1. **Rigged Hand Models** (`public/models/hand_L.glb`, `public/models/hand_R.glb`)
   - Two skinned hand + forearm meshes, each with a 21-bone hierarchy:
     `Wrist` + `Thumb`, `Index`, `Middle`, `Ring`, `Pinky` (`_1 → _2 → _3 → _Tip`).
   - Loaded by `src/lib/handRig.ts` with a 3-step toon material ramp and a skinned inverted-hull outline.

2. **Per-Finger IK & Wrist Motion** (`src/lib/handRig.ts`)
   - Closed-form + damped Gauss-Newton fingertip IK with joint limits
     (±15° knuckle splay, 0–85° MCP curl, 0–100° PIP curl, 0.65× DIP coupling).
   - Critically damped wrist spring motion with look-ahead, thumb-under / cross-over
     handling, wide-chord cupping, and two-hand crossing elevation.
   - Zero-allocation per-frame stepping driven by `synchronizedPlayer`'s audio clock.

3. **Fingering Planners**
   - **Hand-thesia** (`src/lib/handthesia/*`, used by `buildHandFingeringSchedule` in
     `src/lib/pianoFingering.ts`): beam-search left/right hand splitting and musical
     figure-aware fingering (scales, arpeggios, trills, chords).
   - **Etude alternative** (`src/hands/etudeFingering.ts`): lightweight reach-cost
     planner for comparing an alternative fingering in the Hands Lab.
   - Hand-span presets (`small`, `medium`, `large`) live in `src/hands/spec.ts` and
     scale the rig root around the wrist anchor.

4. **Overlay & Hands Lab UI**
   - `src/components/PianoHandsOverlay.tsx`: React Three Fiber canvas, hand GLB loading,
     schedule dispatch, fingertip target markers, and throttled diagnostics
     (render rate, max tip miss, key penetration, L/R note & chord counts).
   - `src/components/HandsLabPanel.tsx`: fingering engine, span, tempo, target-marker
     toggles, seven built-in benchmark passages, and live diagnostics.
   - `src/hands/reference/benchmarks.ts`: seven practice passages covering all twelve
     technique categories (`scales`, `arpeggios`, `chords`, `progressions`, `octaves`,
     `trills`, `fast-passages`, `thumb-crossings`, `jumps`, `legato`, `staccato`,
     `two-hand`).
   - `src/hands/handthesiaAdapter.ts`: score normalization and musical-figure summary.

## Running Verification
```bash
npx tsx scripts/test-hands-suite.ts
```

The suite loads both hand GLBs, checks bone/finger structure and benchmark coverage,
builds both fingering schedules for every benchmark, and steps the IK rig through
each passage while checking for finite transforms and joint-limit violations.

## Known Limitations
- This build uses the bundled skinned GLBs and the TypeScript IK stepper. The earlier
  MHR / WASM worker-bake experiment referenced in older notes was never committed;
  its missing modules were removed so the app builds and runs reliably.
- Rapid wide leaps and very large chords can briefly show a larger fingertip miss
  while the critically damped wrist catches up to the new hand position.
- Hand-span presets visually scale the rig; the fingering planners still use the
  calibrated medium-hand reach table.
- The overlay requires WebGL; the rest of the player continues to work if the browser
  loses its WebGL context.
