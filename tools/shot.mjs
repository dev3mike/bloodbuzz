// Runs a script against the running game: node tools/shot.mjs out-prefix script.js [width height scale]
import { chromium } from 'playwright';
import fs from 'node:fs';
const [out, script, w = 1280, h = 720, s = 1] = process.argv.slice(2);
const b = await chromium.launch({
    executablePath: process.env.BROWSER,
    args: [
      '--enable-gpu',
      '--ignore-gpu-blocklist',
      ...(process.platform === 'darwin' ? ['--use-angle=metal'] : []),
    ],
  }),
  p = await b.newPage({ viewport: { width: +w, height: +h }, deviceScaleFactor: +s });
p.on('console', m => {
  if (m.type() !== 'debug') console.log(`[${m.type()}]`, m.text().slice(0, 1500));
});
p.on('pageerror', e => console.log('[pageerror]', e.message, e.stack?.slice(0, 600)));
await p.goto(process.env.URL ?? 'http://localhost:5387/?debug');
await p
  .waitForFunction(() => window.app?.mode === 'start', null, { timeout: 60000 })
  .catch(e => console.log(e.message));
let n = 0;
const shot = async (name = n++) => {
  const f = `${out}_${name}.png`;
  await p.screenshot({ path: f });
  return f;
};
await new Function('p', 'shot', 'log', `return (async()=>{${fs.readFileSync(script, 'utf8')}})()`)(
  p,
  shot,
  console.log,
);
await b.close();
