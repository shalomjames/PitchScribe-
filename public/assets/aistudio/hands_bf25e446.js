/* hands.js - piano hands that follow the notes. No libraries, no images.

   const hands = createPianoHands();
   // every animation frame, AFTER drawing the keyboard:
   hands.draw(ctx, {
     time,                       // song time in seconds
     notes,                      // [{midi, start, duration, hand?: 'L'|'R'}]
     keyX: midi => centreX,      // centre of that key, in canvas px
     whiteKeyWidth, keyTop, keyHeight
   });
*/
function createPianoHands() {
  const BLACK = new Set([1, 3, 6, 8, 10]);
  const isBlack = m => BLACK.has(((m % 12) + 12) % 12);

  // Finger 0 = thumb ... 4 = little finger.
  // rest = sideways offset from hand centre, in white-key widths (right hand).
  const REST = [-2.0, -1.0, 0.0, 1.0, 1.95];
  const TIP_Y = [0.86, 0.70, 0.66, 0.70, 0.78];   // fraction of key height
  const WIDTH = [0.82, 0.66, 0.68, 0.64, 0.56];   // in white-key widths

  const state = {
    L: { x: null, tips: null, last: null },
    R: { x: null, tips: null, last: null }
  };

  // All ways to choose n of the 5 fingers, kept in order (no crossing).
  function combos(n, from = 0) {
    if (n === 0) return [[]];
    const out = [];
    for (let f = from; f <= 5 - n; f++)
      for (const rest of combos(n - 1, f + 1)) out.push([f, ...rest]);
    return out;
  }

  // Pick the fingers and hand centre that need the least stretching.
  function assign(xs, side, w, prevX) {
    let best = null;
    for (let c of combos(xs.length)) {
      // xs runs left to right; on the left hand the little finger is leftmost
      if (side === 'L') c = c.slice().reverse();
      const offs = c.map(f => (side === 'R' ? REST[f] : -REST[f]) * w);
      const centre = xs.reduce((s, x, i) => s + x - offs[i], 0) / xs.length;
      let cost = xs.reduce((s, x, i) => s + ((x - centre - offs[i]) / w) ** 2, 0);
      if (prevX !== null) cost += 0.15 * ((centre - prevX) / w) ** 2;
      if (!best || cost < best.cost) best = { cost, centre, fingers: c };
    }
    return best;
  }

  function splitHands(list) {
    const L = [], R = [];
    for (const n of list) {
      const h = n.hand || (n.midi < 60 ? 'L' : 'R');
      (h === 'L' ? L : R).push(n);
    }
    return { L, R };
  }

  function update(side, notes, o, dt) {
    const s = state[side], w = o.whiteKeyWidth;
    const t = o.time;
    let active = notes.filter(n => t >= n.start && t < n.start + n.duration);
    const pressing = active.length > 0;
    if (!pressing) {
      // get ready: hover over the next notes coming up
      const next = notes.filter(n => n.start > t).sort((a, b) => a.start - b.start)[0];
      if (next && next.start - t < 0.6)
        active = notes.filter(n => Math.abs(n.start - next.start) < 0.03);
    }
    active = active.slice().sort((a, b) => a.midi - b.midi).slice(0, 5);

    const home = o.keyX(side === 'L' ? 48 : 72);
    let centre = s.x === null ? home : s.x;
    const targets = [];
    if (active.length) {
      const xs = active.map(n => o.keyX(n.midi));
      const a = assign(xs, side, w, s.x);
      centre = a.centre;
      a.fingers.forEach((f, i) => {
        const black = isBlack(active[i].midi);
        const y = black ? (f === 0 ? 0.58 : 0.46) : TIP_Y[f];
        targets[f] = { x: xs[i], y: o.keyTop + o.keyHeight * y, down: pressing };
      });
    }
    const dir = side === 'R' ? 1 : -1;
    for (let f = 0; f < 5; f++) {
      if (!targets[f]) targets[f] = {
        x: centre + dir * REST[f] * w,
        y: o.keyTop + o.keyHeight * TIP_Y[f],
        down: false
      };
    }
    const k = 1 - Math.exp(-dt * 22);   // smooth movement
    if (s.x === null) { s.x = centre; s.tips = targets.map(p => ({ ...p })); }
    s.x += (centre - s.x) * k;
    targets.forEach((p, f) => {
      const q = s.tips[f];
      q.x += (p.x - q.x) * k;
      q.y += (p.y - q.y) * k;
      q.down = p.down;
    });
  }

  // A tapered finger segment with round ends.
  function capsule(c, a, b, ra, rb) {
    const ang = Math.atan2(b.y - a.y, b.x - a.x), h = Math.PI / 2;
    c.beginPath();
    c.arc(a.x, a.y, ra, ang + h, ang - h);
    c.arc(b.x, b.y, rb, ang - h, ang + h);
    c.closePath();
  }

  function drawHand(c, side, o) {
    const s = state[side], w = o.whiteKeyWidth, dir = side === 'R' ? 1 : -1;
    const baseY = o.keyTop + o.keyHeight;
    const wrist = { x: s.x - dir * 0.1 * w, y: baseY + 2.3 * w };
    const knuckle = [null, -0.95, -0.12, 0.68, 1.4].map((dx, f) =>
      f === 0 ? null : { x: s.x + dir * dx * w,
                         y: baseY + [0, 0.15, 0, 0.12, 0.4][f] * w });
    const thumbBase = { x: s.x - dir * 0.9 * w, y: baseY + 1.5 * w };

    const parts = [];
    // palm + wrist
    parts.push(() => {
      c.beginPath();
      c.moveTo(wrist.x - dir * 1.25 * w, wrist.y + 1.2 * w);
      c.quadraticCurveTo(thumbBase.x - dir * 0.35 * w, thumbBase.y,
                         knuckle[1].x - dir * 0.34 * w, knuckle[1].y);
      for (let f = 1; f <= 4; f++) c.lineTo(knuckle[f].x, knuckle[f].y - 0.1 * w);
      c.lineTo(knuckle[4].x + dir * 0.28 * w, knuckle[4].y);
      c.quadraticCurveTo(wrist.x + dir * 1.55 * w, wrist.y - 0.4 * w,
                         wrist.x + dir * 1.05 * w, wrist.y + 1.2 * w);
      c.closePath();
    });
    // four fingers
    for (let f = 1; f <= 4; f++) {
      const k = knuckle[f], tip = s.tips[f], r = WIDTH[f] * w / 2;
      const mid = { x: k.x + (tip.x - k.x) * 0.5, y: k.y + (tip.y - k.y) * 0.5 };
      parts.push(() => capsule(c, k, mid, r * 1.12, r * 0.98));
      parts.push(() => capsule(c, mid, tip, r * 0.98, r * 0.76));
    }
    // thumb: starts low on the palm, bends at its joint, lands on its side
    const tt = s.tips[0], tr = WIDTH[0] * w / 2;
    const joint = {
      x: thumbBase.x + (tt.x - thumbBase.x) * 0.55 - dir * 0.3 * w,
      y: thumbBase.y + (tt.y - thumbBase.y) * 0.55
    };
    parts.push(() => capsule(c, thumbBase, joint, tr * 1.45, tr * 1.02));
    parts.push(() => capsule(c, joint, tt, tr * 1.02, tr * 0.72));

    // Outline pass, then fill pass = one seamless silhouette
    c.lineJoin = 'round';
    c.strokeStyle = '#5a3a33';
    c.lineWidth = Math.max(2, w * 0.13);
    parts.forEach(p => { p(); c.stroke(); });
    const g = c.createLinearGradient(0, o.keyTop + o.keyHeight * 0.4, 0, wrist.y);
    g.addColorStop(0, '#f6d5bd');
    g.addColorStop(1, '#efc7ab');
    c.fillStyle = g;
    parts.forEach(p => { p(); c.fill(); });

    // creases between fingers, so they read as separate
    c.strokeStyle = 'rgba(120,70,60,.45)';
    c.lineWidth = Math.max(1, w * 0.05);
    for (let f = 1; f <= 4; f++) {
      const k = knuckle[f];
      c.beginPath();
      c.arc(k.x, k.y + 0.15 * w, w * 0.22, Math.PI * 1.2, Math.PI * 1.8);
      c.stroke();
    }
    // nails (and a glow under pressing fingers)
    for (let f = 0; f < 5; f++) {
      const tip = s.tips[f];
      const from = f === 0 ? joint : knuckle[f];
      const ang = Math.atan2(tip.y - from.y, tip.x - from.x);
      const r = WIDTH[f] * w / 2;
      c.save();
      c.translate(tip.x, tip.y);
      c.rotate(ang);
      if (tip.down) { c.shadowColor = '#fff'; c.shadowBlur = w; }
      c.beginPath();
      c.ellipse(-r * 0.25, f === 0 ? -dir * r * 0.15 : 0,
                r * 0.62, r * (f === 0 ? 0.36 : 0.46), 0, 0, Math.PI * 2);
      c.fillStyle = tip.down ? '#ffe3dc' : '#eeb9ab';
      c.fill();
      c.restore();
    }
  }

  let lastTime = null;
  const layer = document.createElement('canvas');
  return {
    draw(ctx, o) {
      const now = performance.now();
      const dt = lastTime === null ? 1 : Math.min((now - lastTime) / 1000, 0.1);
      lastTime = now;
      const split = splitHands(o.notes);
      for (const side of ['L', 'R']) {
        update(side, split[side], o, dt);
        ctx.save();
        ctx.shadowColor = 'rgba(0,0,0,.45)';
        ctx.shadowBlur = o.whiteKeyWidth * 0.3;
        ctx.shadowOffsetX = o.whiteKeyWidth * 0.25;
        // draw on a separate layer so the drop shadow applies once per hand
        // (one reused canvas: creating one per frame is slow on phones)
        if (layer.width !== ctx.canvas.width || layer.height !== ctx.canvas.height) {
          layer.width = ctx.canvas.width;
          layer.height = ctx.canvas.height;
        }
        const lc = layer.getContext('2d');
        lc.setTransform(1, 0, 0, 1, 0, 0);
        lc.clearRect(0, 0, layer.width, layer.height);
        lc.setTransform(ctx.getTransform());
        drawHand(lc, side, o);
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.drawImage(layer, 0, 0);
        ctx.restore();
      }
    }
  };
}

if (typeof module !== 'undefined') module.exports = { createPianoHands };
