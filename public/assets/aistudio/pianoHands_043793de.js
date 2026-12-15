/* pianoHands.js - 3D piano hands drawn onto your existing 2D keyboard canvas.
   Needs:  npm i three
   Hand models: "generic-hand" from @webxr-input-profiles/assets (MIT, (c) 2019 Amazon).

     const hands = createPianoHands();
     // every frame, after drawing the keyboard:
     hands.draw(ctx, { time, notes, keyX, whiteKeyWidth, keyTop, keyHeight });
     // notes: [{midi, start, duration, hand: 'L'|'R'}], times in seconds
*/
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const CDN = 'https://cdn.jsdelivr.net/npm/@webxr-input-profiles/assets@1.0.20/dist/profiles/generic-hand/';
const FINGERS = ['thumb', 'index-finger', 'middle-finger', 'ring-finger', 'pinky-finger'];
const BLACK = new Set([1, 3, 6, 8, 10]);
const isBlack = m => BLACK.has(((m % 12) + 12) % 12);

// Relaxed five-finger position, right hand, in white-key widths from hand centre.
// One finger per white key, with the natural arc (middle finger furthest in).
const REST_X = [-2.6, -1.0, 0.0, 1.0, 1.95];
const REST_Y = [3.3, 5.95, 6.45, 6.05, 4.9];   // forward of the wrist

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const UP = V(0, 0, 1);

function frame(dir, dorsal) {
  const y = dir.clone().normalize();
  const z = dorsal.clone().addScaledVector(y, -dorsal.dot(y)).normalize();
  const x = V().crossVectors(y, z);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
}

// Bend a 3-bone finger so its tip reaches the target. Bone lengths never change.
function solve(base, target, len, bow, minBend, maxBend, ratio) {
  const chain = b => {
    const a = [0, -b, -b * (1 + ratio)];
    return {
      a,
      x: len.reduce((s, l, i) => s + l * Math.cos(a[i]), 0),
      y: len.reduce((s, l, i) => s + l * Math.sin(a[i]), 0)
    };
  };
  const u = target.clone().sub(base);
  const dist = u.length();
  u.normalize();
  const v = bow.clone().addScaledVector(u, -bow.dot(u)).normalize();
  let lo = minBend, hi = maxBend;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2, c = chain(mid);
    if (Math.hypot(c.x, c.y) > dist) lo = mid; else hi = mid;
  }
  const c = chain(lo), turn = -Math.atan2(c.y, c.x);
  const points = [base.clone()], dirs = [], dorsals = [];
  c.a.forEach((angle, i) => {
    const t = angle + turn;
    const d = u.clone().multiplyScalar(Math.cos(t)).addScaledVector(v, Math.sin(t));
    dirs.push(d);
    dorsals.push(u.clone().multiplyScalar(-Math.sin(t)).addScaledVector(v, Math.cos(t)));
    points.push(points[i].clone().addScaledVector(d, len[i]));
  });
  return { points, dirs, dorsals };
}

function skinMaterial(nails) {
  const mat = new THREE.MeshStandardMaterial({ color: 0xe3ab8c, roughness: 0.62, metalness: 0 });
  mat.onBeforeCompile = sh => {
    sh.uniforms.nailC = { value: nails.map(n => n.centre) };
    sh.uniforms.nailA = { value: nails.map(n => n.axis) };
    sh.uniforms.nailD = { value: nails.map(n => n.dorsal) };
    sh.uniforms.nailL = { value: nails.map(n => n.length) };
    sh.vertexShader = 'varying vec3 vRest; varying vec3 vRestN;\n' + sh.vertexShader
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRest = position; vRestN = normal;');
    sh.fragmentShader = `varying vec3 vRest; varying vec3 vRestN;
      uniform vec3 nailC[5]; uniform vec3 nailA[5]; uniform vec3 nailD[5]; uniform float nailL[5];
      ` + sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      for (int i = 0; i < 5; i++) {
        vec3 p = vRest - nailC[i];
        float along = dot(p, nailA[i]);
        vec3 side = p - nailA[i] * along - nailD[i] * dot(p, nailD[i]);
        // soft flush on the fingertip
        diffuseColor.rgb *= mix(vec3(1.0), vec3(1.0, 0.86, 0.85), 1.0 - smoothstep(0.006, 0.022, length(p)));
        float e = length(vec2(along / (nailL[i] * 0.5), length(side) / (nailL[i] * 0.4)));
        float m = (1.0 - smoothstep(0.85, 1.05, e)) * smoothstep(0.0, 0.4, dot(normalize(vRestN), nailD[i]))
                * step(length(p), 0.017);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.93, 0.56, 0.55), m * 0.95);
      }`);
  };
  return mat;
}

class Hand {
  constructor(gltf, side) {
    this.side = side;
    this.sx = side === 'L' ? 1 : -1;            // thumb is on +x for the left hand
    this.group = new THREE.Group();
    this.group.add(gltf.scene);

    // turn the model so fingers point "up the keys" (+y) and the back of the hand faces us (+z)
    // The right-hand model is mirrored, so its back faces the other way.
    const b = side === 'L' ? -1 : 1;           // model x direction of the back of the hand
    const toView = new THREE.Matrix4().set(0, 0, b, 0,  0, -1, 0, 0,  b, 0, 0, 0,  0, 0, 0, 1);
    const qView = new THREE.Quaternion().setFromRotationMatrix(toView);
    this.joints = {};
    let mesh;
    gltf.scene.traverse(o => {
      if (o.isSkinnedMesh) mesh = o;
      else if (/^(wrist|thumb|index|middle|ring|pinky)/.test(o.name)) this.joints[o.name] = o;
    });
    const wrist = this.joints.wrist.position.clone();
    this.rest = {};
    for (const [name, j] of Object.entries(this.joints)) {
      this.rest[name] = {
        model: j.position.clone(),
        pos: j.position.clone().sub(wrist).applyMatrix4(toView),
        quat: qView.clone().multiply(j.quaternion)
      };
      j.position.copy(this.rest[name].pos);
      j.quaternion.copy(this.rest[name].quat);
    }
    const nails = FINGERS.map((f, i) => {
      const a = this.rest[f + '-phalanx-distal'].model, b = this.rest[f + '-tip'].model;
      const axis = b.clone().sub(a), length = axis.length() * 0.95;
      axis.normalize();
      // the thumb nail faces up and outwards
      const dorsal = i === 0 ? V(0.55 * b, 0, -0.83) : V(b, 0, 0);
      dorsal.addScaledVector(axis, -dorsal.dot(axis)).normalize();
      return { centre: a.clone().lerp(b, 0.6), axis, dorsal, length };
    });
    mesh.material = skinMaterial(nails);
    mesh.frustumCulled = false;
    this.state = null;
  }

  place(name, pos, q) {
    this.joints[name].position.copy(pos);
    this.joints[name].quaternion.copy(q);
  }

  // targets: five fingertip positions in hand space (metres)
  pose(targets) {
    FINGERS.forEach((f, i) => {
      const thumb = i === 0;
      const names = thumb
        ? [f + '-metacarpal', f + '-phalanx-proximal', f + '-phalanx-distal', f + '-tip']
        : [f + '-phalanx-proximal', f + '-phalanx-intermediate', f + '-phalanx-distal', f + '-tip'];
      const rest = names.map(n => this.rest[n]);
      const len = [0, 1, 2].map(k => rest[k].pos.distanceTo(rest[k + 1].pos));
      const bow = thumb ? V(this.sx * 0.75, -0.1, 0.65) : UP;
      const s = solve(rest[0].pos, targets[i], len, bow,
                      thumb ? 0.12 : 0.3, thumb ? 0.85 : 1.5, thumb ? 0.6 : 0.65);
      let delta;
      for (let k = 0; k < 3; k++) {
        const d0 = rest[k + 1].pos.clone().sub(rest[k].pos);
        const b0 = thumb ? V(this.sx * 0.75, -0.1, 0.65) : UP;
        delta = frame(s.dirs[k], s.dorsals[k]).multiply(frame(d0, b0).invert());
        this.place(names[k], s.points[k], delta.clone().multiply(rest[k].quat));
      }
      this.place(names[3], s.points[3], delta.clone().multiply(rest[3].quat));
    });
  }
}

// Choose which fingers play, and where the hand should sit.
function assign(xs, side, w, prevX) {
  const combos = (n, from = 0) => {
    if (!n) return [[]];
    const out = [];
    for (let f = from; f <= 5 - n; f++) for (const r of combos(n - 1, f + 1)) out.push([f, ...r]);
    return out;
  };
  let best = null;
  for (let c of combos(xs.length)) {
    if (side === 'L') c = c.slice().reverse();
    const offs = c.map(f => (side === 'R' ? 1 : -1) * REST_X[f] * w);
    const centre = xs.reduce((s, x, i) => s + x - offs[i], 0) / xs.length;
    let cost = xs.reduce((s, x, i) => s + ((x - centre - offs[i]) / w) ** 2, 0);
    // pianists prefer the thumb and little finger on the outsides of a chord
    if (xs.length > 1 && !c.includes(0)) cost += 1.2;
    if (xs.length > 2 && !c.includes(4)) cost += 0.6;
    if (prevX !== null) cost += 0.12 * ((centre - prevX) / w) ** 2;
    if (!best || cost < best.cost) best = { cost, centre, fingers: c };
  }
  return best;
}

export function createPianoHands(options = {}) {
  const { modelPath = CDN, size = 0.95, overflow = 0.5, fingerNumbers = true } = options;
  const canvas = document.createElement('canvas');
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(0, 1, 0, -1, 1, 4000);
  camera.position.z = 2000;
  scene.add(new THREE.HemisphereLight(0xfff4ec, 0x3a2a35, 1.5));
  const key = new THREE.DirectionalLight(0xfff0e4, 2.1);
  key.position.set(-0.6, 0.45, 0.65);
  const rim = new THREE.DirectionalLight(0xbfd0ff, 0.7);
  rim.position.set(0.9, 0.1, 0.35);
  scene.add(key, rim);

  const hands = {};
  const loader = new GLTFLoader();
  const ready = Promise.all(['L', 'R'].map(side =>
    loader.loadAsync(modelPath + (side === 'L' ? 'left.glb' : 'right.glb')).then(g => {
      hands[side] = new Hand(g, side);
      scene.add(hands[side].group);
    })
  )).catch(e => console.error('Piano hands: could not load the hand models', e));

  let lastWall = null, lastTime = 0;

  function update(hand, notes, o, dt, snap) {
    const w = o.whiteKeyWidth, t = o.time, side = hand.side, dir = side === 'R' ? 1 : -1;
    const sounding = notes.filter(n => t >= n.start && t < n.start + n.duration);
    const next = notes.filter(n => n.start > t).sort((a, b) => a.start - b.start)[0];
    let aim = sounding;
    // prepare: start moving to the next chord shortly before it arrives
    if (next && next.start - t < 0.22) aim = notes.filter(n => Math.abs(n.start - next.start) < 0.04);
    else if (!aim.length && next && next.start - t < 1) aim = notes.filter(n => Math.abs(n.start - next.start) < 0.04);
    aim = aim.slice().sort((a, b) => a.midi - b.midi).slice(0, 5);

    const prev = hand.state;
    let centre = prev ? prev.x : o.keyX(side === 'L' ? 48 : 72);
    let fingers = [];
    if (aim.length) {
      const a = assign(aim.map(n => o.keyX(n.midi)), side, w, prev ? prev.x : null);
      centre = a.centre;
      fingers = a.fingers;
    }
    // move the whole hand further in when it has to reach black keys
    const blacks = aim.filter(n => isBlack(n.midi)).length;
    const reach = blacks ? 0.8 : 0;
    // world y points up the screen, so it is the negative of canvas y
    const wristY = -(o.keyTop + o.keyHeight * 0.49) - (REST_Y[2] * size) * w + reach * w;

    const tips = [0, 1, 2, 3, 4].map(f => ({
      x: centre + dir * REST_X[f] * size * w,
      y: wristY + REST_Y[f] * size * w,
      z: 0.55 * w                                   // resting: hovering just over the keys
    }));
    fingers.forEach((f, i) => {
      const n = aim[i], black = isBlack(n.midi);
      const down = sounding.includes(n);
      tips[f] = {
        x: o.keyX(n.midi),
        y: black ? Math.max(tips[f].y, -(o.keyTop + o.keyHeight * (f === 0 ? 0.57 : 0.5))) : tips[f].y,
        z: (black ? 0.55 : 0) * w + (down ? 0 : 0.5 * w)
      };
    });

    if (!hand.state || snap) hand.state = { x: centre, y: wristY, tips: tips.map(p => ({ ...p })) };
    // remember which fingertips are pressing, for the finger numbers
    hand.pressing = fingers.filter((f, i) => sounding.includes(aim[i]));
    const s = hand.state;
    const slow = 1 - Math.exp(-dt * 11), fast = 1 - Math.exp(-dt * 24);
    s.x += (centre - s.x) * slow;
    s.y += (wristY - s.y) * slow;
    tips.forEach((p, f) => {
      const q = s.tips[f];
      q.x += (p.x - q.x) * fast; q.y += (p.y - q.y) * fast; q.z += (p.z - q.z) * fast;
    });

    const scale = (w / 0.0235) * size;              // a real white key is 23.5 mm wide
    hand.group.scale.setScalar(scale);
    hand.group.position.set(s.x - dir * 0.1 * w, s.y, 2.5 * w * size);
    hand.group.rotation.set(0.05, 0, dir * 0.06);   // wrists turned slightly outwards
    hand.group.updateMatrixWorld(true);
    hand.pose(s.tips.map(p => hand.group.worldToLocal(V(p.x, p.y, p.z))));
    hand.group.updateMatrixWorld(true);
  }

  return {
    ready,
    draw(ctx, o) {
      if (!hands.L || !hands.R) return;
      const now = performance.now();
      const dt = lastWall === null ? 0 : Math.min((now - lastWall) / 1000, 0.1);
      const snap = lastWall === null || Math.abs(o.time - lastTime) > 0.6;   // first frame or seek
      lastWall = now; lastTime = o.time;

      const cw = ctx.canvas.width, ch = ctx.canvas.height, m = ctx.getTransform();
      if (canvas.width !== cw || canvas.height !== ch) renderer.setSize(cw, ch, false);
      camera.left = -m.e / m.a; camera.right = (cw - m.e) / m.a;
      camera.top = m.f / m.d; camera.bottom = -(ch - m.f) / m.d;
      camera.updateProjectionMatrix();

      for (const side of ['L', 'R']) {
        const mine = o.notes.filter(n => (n.hand || (n.midi < 60 ? 'L' : 'R')) === side);
        update(hands[side], mine, o, dt, snap);
      }
      renderer.render(scene, camera);

      ctx.save();
      // never spill far below the keyboard
      ctx.beginPath();
      ctx.rect(camera.left, o.keyTop, camera.right - camera.left, o.keyHeight + overflow * o.whiteKeyWidth);
      ctx.clip();
      ctx.shadowColor = 'rgba(0,0,0,.45)';
      ctx.shadowBlur = o.whiteKeyWidth * 0.45 * m.a;
      ctx.shadowOffsetX = o.whiteKeyWidth * 0.3 * m.a;
      ctx.shadowOffsetY = o.whiteKeyWidth * 0.15 * m.d;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(canvas, 0, 0);
      ctx.restore();

      if (!fingerNumbers) return;
      const r = o.whiteKeyWidth * 0.34;
      ctx.save();
      ctx.font = `600 ${r * 1.45}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const side of ['L', 'R']) for (const f of hands[side].pressing) {
        const p = hands[side].joints[FINGERS[f] + '-tip'].getWorldPosition(V());
        ctx.beginPath();
        ctx.arc(p.x, -p.y, r, 0, Math.PI * 2);
        ctx.fillStyle = '#c4a15a';
        ctx.fill();
        ctx.fillStyle = '#16120a';
        ctx.fillText(String(f + 1), p.x, -p.y + r * 0.08);
      }
      ctx.restore();
    }
  };
}
