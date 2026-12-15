// Usage: node extract-glb.js [outputFolder]   (default: ./public/models)
// Reads hand_R_data.js and hand_L_data.js (same folder as this script) and writes hand_R.glb and hand_L.glb.
const fs = require('fs'), path = require('path');
const out = process.argv[2] || path.join('public', 'models');
fs.mkdirSync(out, { recursive: true });
for (const k of ['R', 'L']) {
  const src = fs.readFileSync(path.join(__dirname, `hand_${k}_data.js`), 'utf8');
  const b64 = src.match(/"([A-Za-z0-9+\/=]+)"/)[1];
  const buf = Buffer.from(b64, 'base64');
  if (buf.slice(0, 4).toString() !== 'glTF') throw new Error(`hand_${k}: not a valid GLB`);
  fs.writeFileSync(path.join(out, `hand_${k}.glb`), buf);
  console.log(`wrote ${path.join(out, `hand_${k}.glb`)} (${buf.length} bytes)`);
}
