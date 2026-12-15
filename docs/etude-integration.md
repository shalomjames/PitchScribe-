# Étude / MHR integration — pinned provenance

- Upstream: https://github.com/knervous/Etude @ a079336dc75f4193c2bf83cc6db551679d9fdb54 (2026-12-11)
- Vendored runtime: src/hands/etude/* (arm, audit, bake, bake.worker, bakeCache, bakePool, chain, clearance, cost, fingering, ik, kernel+kernel.wasm, keyboard, limits, motion, notes, pins, pose, profile, profileDefault, reach, rig, spans, spec) — MIT-0, see src/hands/etude/LICENSE.
- Asset: public/models/etude-hand.glb (upstream public/hand.glb; MHR-derived mean hand, Meta Platforms, Apache-2.0). Full upstream notices: docs/etude-third-party-notices.txt.
- PitchScribe-owned bridge (not upstream): src/hands/etude/midiScore.ts (MIDINote[] -> Score + Hand-thesia pins), src/hands/etude/scene.ts (minimal placeHand decoupling from upstream app), src/hands/etude/score/build.ts (minimal handOf).
- Fingering: Hand-thesia (src/lib/handthesia) is primary; its splitHands assigns hands and fingerHand() supplies Étude pins when Fingering = Hand-thesia. Fingering = Etude Viterbi sends no pins.
- Legacy GLBs (public/models/hand_L.glb, hand_R.glb) remain selectable fallback / side-by-side comparison in the Hands Lab until MHR is fully verified.

## Visual proof results (2026-12-15, in-app captures in docs/visual-proof/)

- MHR hands load in-app: 20 bones/hand, 11,984 verts/hand (console evidence + screenshots).
- Both hands correctly over the keyboard for C-major scale, chord progression, wide
  octaves and the thumb-under transition; wrist/forearm/palm arch follows Étude motion;
  skin deforms at knuckles/thumb (screenshots).
- Node IK probe (parseHands + planPerformance + poseHand): profile wristHeight 37.0mm
  (matches upstream), 0 Hand-thesia pin conflicts on benchmarks, worst quick-pose miss
  1.5-4.2mm at onsets.
- In-browser worker/WASM bake: scale 14/14 chunks in ~5s, tip-miss max 0.51mm (baked);
  chords 3.05mm; wide-octaves penetration max 3.39mm (first-look bake in progress).
- Integration bugs found & fixed by the proof: (1) applySize/measureProfile must run on a
  parentless rig (detach during resize/profile — upstream assumes scene-root rigs);
  (2) IK must run parentless in Étude mm (detach during pose, re-attach for render);
  (3) overlay-world Z is foreshortened (Z_SQUASH=0.4) to fit the flat 2.5D keyboard
  projection — x/y anatomy and mm contact are unaffected.
- Not yet verified: live-audio playback advance (headless AudioContext suspended;
  renderer crashes on Play in legacy mode too — environment limitation, overlay uses
  the same synchronizedPlayer clock and was verified at multiple seek timestamps);
  mobile performance/asset-size optimization (9.4MB GLB as upstream).
