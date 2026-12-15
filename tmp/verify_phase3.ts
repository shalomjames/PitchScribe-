import fs from 'fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { loadHandRig, stepHandRig, type HandRig, type KeyStrikeGeometry } from './src/lib/handRig';
import { buildHandFingeringSchedule } from './src/lib/pianoFingering';
import { SAMPLE_SONGS } from './src/data/sampleSongs';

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
  const paddedJsonBuf = pad > 0 ? Buffer.concat([newJsonBuf, Buffer.alloc(pad, 0x20)]) : newJsonBuf;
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

const midiToX = (midi: number) => {
  const whiteKeys = [0, 2, 4, 5, 7, 9, 11];
  const octave = Math.floor(midi / 12) - 1;
  const noteInOct = midi % 12;
  const whiteIdx = whiteKeys.indexOf(noteInOct);
  let whiteCol = 0;
  if (whiteIdx !== -1) {
    whiteCol = octave * 7 + whiteIdx;
  } else {
    const prevWhite = whiteKeys.filter((n) => n < noteInOct).pop()!;
    whiteCol = octave * 7 + whiteKeys.indexOf(prevWhite) + 0.6;
  }
  return whiteCol - 23;
};

const geom: KeyStrikeGeometry = {
  keyLenZ: 3.2,
  getKeyX: midiToX,
  defaultRestCenterX: 25,
};

async function testRig(side: 'L' | 'R', path: string): Promise<HandRig> {
  const buf = fs.readFileSync(path);
  const cleanBuf = stripImagesFromGLB(buf);
  const loader = new GLTFLoader();
  const gltf = await new Promise<any>((resolve, reject) => {
    loader.parse(cleanBuf, '', resolve, reject);
  });
  return (loadHandRig as any)(side, gltf);
}

async function run() {
  const [rightRig, leftRig] = await Promise.all([
    testRig('R', './public/models/hand_R.glb'),
    testRig('L', './public/models/hand_L.glb'),
  ]);

  console.log('--- Phase 3 Verification Suite ---');

  for (const song of SAMPLE_SONGS) {
    console.log(`\nTesting Song: "${song.title}" (${song.notes.length} notes, duration: ${song.durationMs}ms)`);
    const schedule = buildHandFingeringSchedule(
      song.notes.map((n) => ({
        midi: n.note,
        startTimeSec: n.time / 1000,
        endTimeSec: (n.time + n.duration) / 1000,
        velocity: n.velocity,
        assignedHand: n.channel === 1 ? 'L' : n.channel === 0 ? 'R' : undefined,
      }))
    );

    let maxJointViolation = 0;
    let maxTipErrAtStrike = 0;
    let maxWristStep = 0;
    let prevWristXR = rightRig.wristX;
    let prevWristXL = leftRig.wristX;

    const dt = 1 / 60;
    const totalSec = song.durationMs / 1000 + 0.5;

    for (let t = 0; t <= totalSec; t += dt) {
      stepHandRig(leftRig, schedule.L, t, dt, geom, new Set(), rightRig.wristX);
      stepHandRig(rightRig, schedule.R, t, dt, geom, new Set(), leftRig.wristX);

      const dXR = Math.abs(rightRig.wristX - prevWristXR);
      const dXL = Math.abs(leftRig.wristX - prevWristXL);
      if (dXR > maxWristStep) maxWristStep = dXR;
      if (dXL > maxWristStep) maxWristStep = dXL;
      prevWristXR = rightRig.wristX;
      prevWristXL = leftRig.wristX;

      // Check joint limits and active strike errors
      for (const rig of [leftRig, rightRig]) {
        for (let f = 0; f < 5; f++) {
          const finger = rig.fingers[f];
          // Check limits: knuckle splay [-0.262, 0.262], knuckle curl [-1.483, 0], mid [-1.745, 0]
          const sz = finger.knuckle.rotation.z;
          const sx = finger.knuckle.rotation.x;
          const mx = finger.middle.rotation.x;

          if (Math.abs(sz) > 0.262 + 1e-4) maxJointViolation = Math.max(maxJointViolation, Math.abs(sz) - 0.262);
          if (sx < -1.484 || sx > 1e-4) maxJointViolation = Math.max(maxJointViolation, sx > 0 ? sx : -1.484 - sx);
          if (mx < -1.746 || mx > 1e-4) maxJointViolation = Math.max(maxJointViolation, mx > 0 ? mx : -1.746 - mx);

          if (finger.stateKind === 2) { // striking
            const err = finger.tipBone.position.distanceTo(finger.target);
            if (err > maxTipErrAtStrike) maxTipErrAtStrike = err;
          }
        }
      }
    }

    console.log(`  -> Max joint limit violation: ${maxJointViolation.toFixed(6)} rad (Target: 0.000000)`);
    console.log(`  -> Max tip error at strike: ${maxTipErrAtStrike.toFixed(4)} keys (${(maxTipErrAtStrike * 23.5).toFixed(2)} mm)`);
    console.log(`  -> Max wrist step/frame: ${maxWristStep.toFixed(4)} keys/frame (${(maxWristStep * 60).toFixed(1)} keys/sec)`);
  }
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
