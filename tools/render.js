// Renders frames of the scene without a browser, as plain text.
//
//   node tools/render.js [--stand meshes/x.json] [--no-creases] [--size 230x64] [--times 3,12] [--seed 7] [--yaw 0] [--pitch 0] [--still] [--flap 0.5] [--no-hud] [--time]
//
// --still: no camera sway; --flap q: the wings caught q of the way through a flap; --time: only report ms per frame.
const path = require('path');
const { Scene } = require(path.join(__dirname, '..', 'src', 'core.js'));

let cols = 230, rows = 64, times = [3], seed = 7, yaw = 0, pitch = 0, still = false, flap = -1, hud = true, timing = false, stand = null, creases = true, zoom = 1;
const args = process.argv.slice(2);
while (args.length) {
  const a = args.shift();
  const value = () => args.shift() || '';
  if (a === '--size') { const p = value().split('x').map(Number); if (p.length === 2) { cols = p[0]; rows = p[1]; } }
  else if (a === '--times') times = value().split(',').map(Number);
  else if (a === '--seed') seed = Number(value());
  else if (a === '--yaw') yaw = Number(value());
  else if (a === '--pitch') pitch = Number(value());
  else if (a === '--still') still = true;
  else if (a === '--flap') flap = Number(value());
  else if (a === '--no-hud') hud = false;
  else if (a === '--time') timing = true;
  else if (a === '--stand') stand = value();
  else if (a === '--no-creases') creases = false;
  else if (a === '--zoom') zoom = Number(value());
  else { console.error('unknown option ' + a); process.exit(2); }
}

const scene = new Scene(cols, rows, { seed });
scene.showHUD = hud;
scene.userYaw = yaw; scene.userPitch = pitch;
if (still) scene.camMode = 'still';
scene.showCreases = creases; scene.zoom = zoom;
if (!stand) {
  // the generated parts, coloured as on the page
  const fs = require('fs'), ST = require(path.join(__dirname, '..', 'src', 'core.js')).ST;
  const PARTS = {
    helmet: ['helmet_a', [ST.VELVET, ST.STEEL, ST.GOLD], 1],
    body: ['body_a', [ST.STEEL], 1],
    sword: ['sword_a1', [ST.FEATHER, ST.FEATHER, ST.GOLD, ST.BLADE, ST.GOLD, ST.GOLD, ST.STEEL], 5],
    wing: ['wing_a', [ST.FEATHER], 3],
    cape: ['cape_a', [ST.VELVET], 2],
  };
  for (const k in PARTS) {
    const f = path.join(__dirname, '..', 'meshes', PARTS[k][0] + '.json');
    if (fs.existsSync(f)) scene.addMesh(k, JSON.parse(fs.readFileSync(f, 'utf8')), PARTS[k][1], PARTS[k][2]);
  }
}
if (stand) { scene.addMesh('stand', JSON.parse(require('fs').readFileSync(stand, 'utf8'))); scene.stand = 'stand'; }

let now = 0, spent = 0, frames = 0;
for (const t of times.slice().sort((a, b) => a - b)) {
  while (now < t) {
    scene.advance(1 / 30); now += 1 / 30;
    const t0 = process.hrtime.bigint();
    scene.render();
    spent += Number(process.hrtime.bigint() - t0) / 1e6; frames++;
  }
  if (flap >= 0) { scene.flapT = flap; scene.advance(0); }
  scene.render();
  if (!timing) console.log(scene.text());
  console.error(`t=${t} grid ${cols}x${rows} chars ${scene.charCount} tris ${scene.tris} fold ${scene.fold.toFixed(2)}`);
}
if (frames) console.error(`scene: ${(spent / frames).toFixed(2)} ms per frame`);
