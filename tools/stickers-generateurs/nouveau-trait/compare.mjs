import fs from 'fs'; import { page } from './page.mjs';
const pick = ['diva', 'dispute', 'in-love', 'toilettes-pq'];
const out = [];
for (const m of ['pinceau', 'cartoon', 'synthese']) {
  globalThis.FORCE_MODE = m;
  const { SCENES } = await import('./scenes.mjs?m=' + m);
  for (const p of pick) { const s = SCENES.find((x) => x.id === 'mee-fm-' + p); out.push({ id: `cmp-${m}-${p}`, scene: s.scene }); }
}
fs.writeFileSync('compare.html', page(out, { cols: 4, size: Number(process.env.SZ||200), bg: process.env.BG||'transparent' }));
fs.writeFileSync('cmp-ids.json', JSON.stringify(out.map((o) => o.id)));
