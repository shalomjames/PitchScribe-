# MHR visual proof (2026-12-15)

In-app captures (production build, headless Chromium/SwiftShader) of the Étude MHR-derived
hands inside PitchScribe's Hands & Score view. Engine: MHR + Étude, fingering: Hand-thesia
(pins), worker/WASM bake enabled where noted.

- proof-mhr-scale.png — C-major two-octave scale at t=1.0s (baked poses, tip-miss max 0.51mm).
- proof-mhr-thumbunder.png — scale at t=1.25s, thumb-under transition (F4 finger 1 -> G4 finger 2).
- proof-mhr-chords.png — I-IV-V7-I progression, simultaneous LH/RH chords at t=0.3s.
- proof-mhr-wide.png — Wide Octaves, thumb/pinky octave grips at t=0.7s.
- proof-mhr-scale1250.png — same timestamp as legacy comparison capture in session log.

Verification details (load log: 20 bones/hand, 11,984 verts/hand; Node IK probe misses
<0.1mm most fingers; in-browser bake 14/14 chunks) are in docs/etude-integration.md.
Live-audio playback could not be exercised in the headless environment (AudioContext
suspended; renderer also crashes on Play in legacy mode there) — overlay sync uses the
same synchronizedPlayer master clock as the UI and was verified at multiple seek times.
