# Third-Party Notices & Licenses

PitchScribe's 3D Piano Hand Animation System incorporates or adapts the following
commercially permissive open-source software and assets. No GPL/LGPL,
non-commercial (CC-BY-NC), or PolyForm Shield dependencies are included.

---

## 1. Hand-thesia (pygame-piano-animator)
- **Repository**: https://github.com/V9011N/pygame-piano-animator
- **License**: MIT License (`MIT`)
- **Usage**: Musical hand splitting (`splitHands`), scale/arpeggio/trill/chord pattern
  detection, and musical fingering planner (`src/lib/handthesia/*`,
  `src/hands/handthesiaAdapter.ts`).

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## 2. Étude (MHR hand runtime) and MHR-derived hand asset
- **Repository**: https://github.com/knervous/Etude @ a079336dc75f4193c2bf83cc6db551679d9fdb54
- **License**: MIT-0 (code, `src/hands/etude/LICENSE`); the hand model (`public/models/etude-hand.glb`,
  upstream `public/hand.glb`) is built from Meta's MHR body-model mean hand (Apache-2.0).
- **Usage**: Anatomical 20-bone hand/forearm rig (`rig.ts`), sizing, motion planning (`motion.ts`),
  IK (`ik.ts`, `chain.ts`, `kernel.wasm`), pose solving and worker baking (`pose.ts`, `bake*.ts`).
  Full upstream notices: `docs/etude-third-party-notices.txt`. PitchScribe's MIDI->Score bridge is
  `src/hands/etude/midiScore.ts` (not upstream code). See `docs/etude-integration.md`.

## 3. Bundled Hand Rig Assets (legacy fallback)
- **Files**: `public/models/hand_L.glb`, `public/models/hand_R.glb`
- **License**: CC0 1.0 Universal (`CC0-1.0`)
- **Usage**: Skinned hand and forearm meshes with procedural skin texture used by the
  3D piano hands overlay.

## 4. Three.js & React Three Fiber
- **Three.js**: MIT License — https://github.com/mrdoob/three.js
- **@react-three/fiber**: MIT License — https://github.com/pmndrs/react-three-fiber
