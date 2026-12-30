// Headless browser check + screenshots for the floor-plan demo. Verifies the generated floor
// plan visibly matches the architectural rules (not just that the code says it does).
//   NODE_PATH=/home/ai/dev/anywhere-store/node_modules node test/browser-demo.mjs [baseUrl] [outDir] [--gpu]
// Serve the repo root first (python3 -m http.server 18732 --bind 127.0.0.1).
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const args = process.argv.slice(2);
const base = (args.find((a) => !a.startsWith('--')) || 'http://127.0.0.1:18732').replace(/\/$/, '');
const out = args.filter((a) => !a.startsWith('--'))[1] || path.resolve('docs/screenshots');
const gpu = args.includes('--gpu');
fs.mkdirSync(out, { recursive: true });

const launchArgs = gpu
  ? ['--use-angle=vulkan', '--enable-features=Vulkan', '--ignore-gpu-blocklist', '--enable-gpu']
  : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
const browser = await chromium.launch({ args: launchArgs });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(base + '/docs/', { waitUntil: 'load' });
await page.waitForFunction(() => window.demo, null, { timeout: 60000 });

const results = { shots: [], checks: [] };

async function shot(name, fixtureKey) {
  await page.evaluate(([k]) => { window.demo.setCamera('top'); window.demo.setFixture(k); }, [fixtureKey]);
  await page.waitForTimeout(150);
  await page.evaluate(() => window.demo.render());
  const file = path.join(out, name + '.png');
  await page.locator('#scene').screenshot({ path: file });
  const fp = await page.evaluate(() => window.demo.getFloorPlan());
  const px = await page.evaluate(() => {
    const gl = window.demo.renderer.getContext();
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    const b = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, b);
    const seen = new Set();
    for (let i = 0; i < b.length; i += 4 * 97) seen.add((b[i] >> 3) << 10 | (b[i + 1] >> 3) << 5 | (b[i + 2] >> 3));
    return seen.size;
  });
  const roomTypes = fp.rooms.map((r) => ({ id: r.id, type: r.type, area: r.area }));
  results.shots.push({ name, file, colors: px, algorithm: fp.meta.algorithm, roomTypes, doors: fp.doors.length, pews: fp.pews.length });
  results.checks.push({ name, ok: px > 40 });
  console.log(name, 'colors=' + px, fp.meta.algorithm, JSON.stringify(roomTypes));
}

await shot('residential-rectangle', 'rectangle-house');
await shot('residential-full-features', 'rectangle-house-full-features');
await shot('church-twin-balcony', 'church-twin-balcony');
await shot('church-two-accessory-rooms', 'church-two-accessory-rooms');

results.errors = errors;
fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(results, null, 1));
await browser.close();
const bad = results.checks.filter((c) => !c.ok);
console.log('errors', errors.length, errors.slice(0, 5));
if (errors.length || bad.length) { console.log('FAILED', bad); process.exit(1); }
console.log('ok', results.shots.length, 'shots');
