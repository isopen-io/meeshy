const { chromium } = require('playwright'); const fs = require('fs'); const { execFileSync } = require('child_process');
const FPS = 8, N = 18; const names = process.argv.slice(2);
(async () => {
  const b = await chromium.launch();
  for (const name of names) {
    const t0 = Date.now(); const meta = JSON.parse(fs.readFileSync('/tmp/hm/out/catalog.json', 'utf8')).sheets[name] || JSON.parse(fs.readFileSync('/tmp/hm/out/extra.json', 'utf8'))[name];
    const p = await b.newPage({ viewport: { width: 160 * meta.cols, height: 160 * meta.rows } });
    await p.goto('file:///tmp/hm/out/' + name + '.html'); await p.waitForFunction('window.READY===true', null, { timeout: 90000 });
    await p.evaluate(() => document.getAnimations().forEach((a) => a.pause()));
    const dir = `/tmp/hm/out/f-${name}`; fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir);
    for (let i = 0; i < N; i++) { await p.evaluate((t) => document.getAnimations().forEach((a) => { a.currentTime = t; }), (i * 1000) / FPS); await p.screenshot({ path: `${dir}/${String(i).padStart(3, '0')}.png`, omitBackground: true }); }
    await p.close();
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(FPS), '-i', `${dir}/%03d.png`, '-c:v', 'libwebp_anim', '-lossless', '0', '-q:v', '62', '-compression_level', '3', '-loop', '0', `/home/user/stk-canvas/hm/${name}.webp`]);
    console.log(name, meta.rows, fs.statSync(`/home/user/stk-canvas/hm/${name}.webp`).size, Math.round((Date.now() - t0) / 1000) + 's');
  }
  await b.close();
})();
