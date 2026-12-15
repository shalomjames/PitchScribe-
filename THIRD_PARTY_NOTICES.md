# Third-Party Notices & Licenses

PitchScribe's 3D Piano Hand Animation System incorporates or adapts the following commercially permissive open-source software and assets. No GPL/LGPL, non-commercial (CC-BY-NC), or PolyForm Shield dependencies are included.

---

## 1. Meta Momentum Human Rig (MHR)
- **Repository**: https://github.com/facebookresearch/MHR
- **License**: Apache License, Version 2.0 (`Apache-2.0`)
- **Copyright**: Copyright (c) Meta Platforms, Inc. and affiliates.
- **Usage**: Primary anatomical 3D hand and forearm geometry (`public/models/hand_mhr_L.glb`, `public/models/hand_mhr_R.glb`) and 20-joint kinematic skeleton per hand.

## 2. Étude Piano Hand Motion & IK Engine
- **Repository**: https://github.com/knervous/Etude
- **License**: MIT No Attribution (`MIT-0`)
- **Copyright**: Copyright (c) 2026 Paul Johnson
- **Usage**: Anatomical hand sizing, 7-DOF wrist/palm-arch IK (`src/hands/arm.ts`, `src/hands/ik.ts`), WASM SIMD finger chain solver (`src/hands/kernel.wasm`, `assembly/chain.ts`), obstacle/key clearance (`src/hands/clearance.ts`, `src/hands/audit.ts`), motion trajectory planner (`src/hands/motion.ts`, `src/hands/pose.ts`), and delta-packed OPFS Web Worker baking (`src/hands/bake*.ts`).

## 3. Hand-thesia (pygame-piano-animator)
- **Repository**: https://github.com/V9011N/pygame-piano-animator
- **License**: MIT License (`MIT`)
- **Usage**: Musical hand splitting (`splitHands`), scale/arpeggio/trill/chord pattern detection, and musical fingering planner (`src/lib/handthesia/*`, `src/hands/handthesiaAdapter.ts`).

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## 4. MediaPipe Hands Landmark Schema
- **Repository**: https://github.com/google-ai-edge/mediapipe
- **License**: Apache License, Version 2.0 (`Apache-2.0`)
- **Usage**: Offline 21-landmark hand tracking extraction script (`scripts/extract_mediapipe_landmarks.py`) and biomechanical reference pose schema (`src/hands/reference/*`).

## 5. Human Skin Texture
- **License**: CC0 1.0 Universal (`CC0-1.0`)
- **Usage**: Base albedo skin shading packed into `hand_mhr_L.glb` and `hand_mhr_R.glb`.
