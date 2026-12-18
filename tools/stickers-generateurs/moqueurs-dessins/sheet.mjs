import { buildAll, svg } from './catalog.mjs'; import { ANIMS } from './kit.mjs'; import fs from 'fs';
const all = buildAll(); const T=Number(process.argv[2]||120); const COLS=Number(process.argv[3]||12);
const fam = process.argv[4]; const list = fam ? all.filter(s=>s.family===fam) : all;
fs.writeFileSync('/tmp/atl/order.json', JSON.stringify(list.map(s=>s.id)));
const cells = list.map(s=>`<div style="width:${T}px;height:${T}px">${svg(s.id,s.scene,s.anim,T)}</div>`).join('');
fs.writeFileSync('/tmp/atl/sheet.html', `<html><head><meta charset="utf-8"><link href="https://fonts.googleapis.com/css2?family=Baloo+2:wght@800&display=swap" rel="stylesheet"><style>${Object.values(ANIMS).join('')}body{margin:0;background:transparent}</style></head><body><div style="display:grid;grid-template-columns:repeat(${COLS},${T}px)">${cells}</div></body></html>`);
console.log(list.length);
