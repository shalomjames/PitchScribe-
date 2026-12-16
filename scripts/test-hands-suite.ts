/**
 * PitchScribe 3D Piano Hands Verification Suite
 *
 * Exercises the shipped rigged hand GLBs, the Hand-thesia + Etude fingering
 * planners, the benchmark reference library, the handthesia adapter summary,
 * and per-frame IK stepping across all 7 benchmark passages.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  WHITE_KEY_METRES,
  loadHandRig,
  stepHandRig,
  type HandRig,
  type KeyStrikeGeometry,
} from '../src/lib/handRig';
import {
  buildHandFingeringSchedule,
  type InputNoteWithOptionalFingering,
} from '../src/lib/pianoFingering';
import { HAND_SPECS } from '../src/hands/spec';
import { adaptMidiToPerformanceInput } from '../src/hands/handthesiaAdapter';
import { buildEtudeFingeringSchedule } from '../src/hands/etudeFingering';
import {
  BENCHMARK_SEQUENCES,
  REFERENCE_LIBRARY,
  getReferenceCategoriesCoverage,
} from '../src/hands/reference/benchmarks';
import { TECHNIQUE_CATEGORIES } from '../src/hands/reference/types';

function stripImagesFromGLB(buffer: Buffer): ArrayBuffer {
  const jsonLen = buffer.readUInt32LE(12);
  const jsonStr = buffer.toString('utf8', 20, 20 + jsonLen);
  const gltf = JSON.parse(jsonStr);
  delete gltf.images;
  delete gltf.textures;
  if (gltf.materials) {
    for (const m of gltf.materials) {
      delete m.pbrMetallicRoughness?.baseColorTexture;
      delete m.normalTexture;
      delete m.occlusionTexture;
      delete m.emissiveTexture;
    }
  }
  const newJsonStr = JSON.stringify(gltf);
  const newJsonBuf = Buffer.from(newJsonStr, 'utf8');
  const pad = (4 - (newJsonBuf.length % 4)) % 4;
  const paddedJsonBuf =
    pad > 0 ? Buffer.concat([newJsonBuf, Buffer.alloc(pad, 0x20)]) : newJsonBuf;
  const binLen = buffer.readUInt32LE(20 + jsonLen);
  const binBuf = buffer.subarray(20 + jsonLen + 8, 20 + jsonLen + 8 + binLen);
  const totalLen = 12 + 8 + paddedJsonBuf.length + 8 + binBuf.length;
  const out = Buffer.alloc(totalLen);
  buffer.copy(out, 0, 0, 12);
  out.writeUInt32LE(totalLen, 8);
  out.writeUInt32LE(paddedJsonBuf.length, 12);
  out.writeUInt32LE(0x4e4f534a, 16);
  paddedJsonBuf.copy(out, 20);
  const binHeaderOffset = 20 + paddedJsonBuf.length;
  out.writeUInt32LE(binBuf.length, binHeaderOffset);
  out.writeUInt32LE(0x004e4942, binHeaderOffset + 4);
  binBuf.copy(out, binHeaderOffset + 8);
  return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength);
}

const WHITE_PCS = [0, 2, 4, 5, 7, 9, 11];

function midiToWhiteX(midi: number): number {
  const octave = Math.floor(midi / 12) - 1;
  const pc = ((midi % 12) + 12) % 12;
  const idx = WHITE_PCS.indexOf(pc);
  if (idx !== -1) return octave * 7 + idx + 0.5;
  const prev = WHITE_PCS.filter((p) => p < pc);
  return octave * 7 + WHITE_PCS.indexOf(prev[prev.length - 1]) + 1.0;
}

async function loadNodeRig(side: 'L' | 'R', file: string): Promise<HandRig> {
  const raw = await fs.readFile(file);
  const clean = stripImagesFromGLB(raw);
  const loader = new GLTFLoader();
  const gltf = await new Promise<any>((resolve, reject) => {
    loader.parse(clean, '', resolve, reject);
  });
  return loadHandRig(side, { scene: gltf.scene });
}

async function main() {
  const root = process.cwd();
  const [leftRig, rightRig] = await Promise.all([
    loadNodeRig('L', path.join(root, 'public/models/hand_L.glb')),
    loadNodeRig('R', path.join(root, 'public/models/hand_R.glb')),
  ]);

  for (const rig of [leftRig, rightRig]) {
    assert.equal(rig.fingers.length, 5, `${rig.side} hand must expose 5 finger chains`);
    for (const finger of rig.fingers) {
      assert.ok(finger.tip, `${rig.side} ${finger.name} missing tip bone`);
    }
  }
  console.log('✓ Rigged hand GLBs loaded: 5 finger chains per hand');

  // Hand-span presets
  assert.ok(HAND_SPECS.small.scale < HAND_SPECS.medium.scale);
  assert.ok(HAND_SPECS.medium.scale < HAND_SPECS.large.scale);

  // Reference library coverage
  const coverage = getReferenceCategoriesCoverage();
  for (const cat of TECHNIQUE_CATEGORIES) {
    assert.ok(coverage.includes(cat), `Reference library missing category: ${cat}`);
  }
  assert.equal(BENCHMARK_SEQUENCES.length, 7, 'Must expose all 7 benchmark sequences');
  assert.equal(REFERENCE_LIBRARY.length, TECHNIQUE_CATEGORIES.length);
  console.log(
    `✓ Reference library verified: ${REFERENCE_LIBRARY.length} studies covering all ${coverage.length}/12 categories`
  );

  const geom: KeyStrikeGeometry = {
    keyLenZ: 3.2,
    getKeyX: midiToWhiteX,
    defaultRestCenterX: 25,
  };

  for (const bm of BENCHMARK_SEQUENCES) {
    const adapted = adaptMidiToPerformanceInput(bm.notes, {
      fingeringEngine: 'handthesia',
      handSize: 'medium',
      transpose: 0,
    });
    assert.equal(adapted.summary.totalNotes, bm.notes.length);
    assert.equal(
      adapted.summary.leftNotes + adapted.summary.rightNotes,
      bm.notes.length,
      `${bm.id}: every note must be assigned to a hand`
    );

    const noteInputs = bm.notes as InputNoteWithOptionalFingering[];
    const schedules = {
      handthesia: buildHandFingeringSchedule(noteInputs, midiToWhiteX),
      etude: buildEtudeFingeringSchedule(noteInputs, midiToWhiteX),
    };

    for (const [engine, schedule] of Object.entries(schedules)) {
      for (const side of ['L', 'R'] as const) {
        const events = schedule[side];
        for (const ev of events) {
          assert.ok(Number.isFinite(ev.a), `${bm.id}/${engine}/${side} non-finite wrist anchor`);
          assert.equal(ev.ns.length, ev.fs.length);
          for (const f of ev.fs) {
            assert.ok(f >= 0 && f <= 4, `${bm.id}/${engine}/${side} invalid finger ${f}`);
          }
        }
      }
    }

    // Step the actual rig through the Hand-thesia schedule and record IK quality.
    const schedule = schedules.handthesia;
    const left = await loadNodeRig('L', path.join(root, 'public/models/hand_L.glb'));
    const right = await loadNodeRig('R', path.join(root, 'public/models/hand_R.glb'));
    const totalSec = bm.durationMs / 1000;
    const dt = 1 / 60;
    let maxTipMissMm = 0;
    let maxJointViolation = 0;

    for (let t = 0; t <= totalSec; t += dt) {
      geom.defaultRestCenterX = 16;
      stepHandRig(left, schedule.L, t, dt, geom, new Set(), right.wristX);
      geom.defaultRestCenterX = 27;
      stepHandRig(right, schedule.R, t, dt, geom, new Set(), left.wristX);

      for (const rig of [left, right]) {
        for (const finger of rig.fingers) {
          for (const joint of finger.j) {
            const rx = joint.rotation.x;
            const ry = joint.rotation.y;
            const rz = joint.rotation.z;
            assert.ok(
              Number.isFinite(rx) && Number.isFinite(ry) && Number.isFinite(rz),
              `${bm.id} produced non-finite joint rotation`
            );
            if (joint === finger.j[0]) {
              maxJointViolation = Math.max(maxJointViolation, Math.abs(rz) - (15 * Math.PI) / 180, rx > 0 ? rx : 0);
            } else if (joint === finger.j[1]) {
              maxJointViolation = Math.max(maxJointViolation, rx > 0 ? rx : 0);
            }
          }
          if (finger.stateKind === 2) {
            const missMm = finger.actualTip.distanceTo(finger.target) * WHITE_KEY_METRES * 1000;
            if (missMm > maxTipMissMm) maxTipMissMm = missMm;
          }
        }
      }
    }

    console.log(
      `  ✓ ${bm.shortLabel.padEnd(14)} | events L/R=${String(schedule.L.length).padStart(2)}/${String(schedule.R.length).padStart(2)} | tipMiss=${maxTipMissMm.toFixed(2)}mm | jointViolation=${maxJointViolation.toFixed(4)}rad`
    );
    assert.ok(maxTipMissMm < 18.0, `${bm.id}: max tip miss ${maxTipMissMm.toFixed(2)}mm too large`);
    assert.ok(maxJointViolation <= 0.01, `${bm.id}: joint limit violation ${maxJointViolation}`);
  }

  console.log('ALL HANDS VERIFICATION CHECKS PASSED');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
