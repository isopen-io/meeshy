import fs from 'fs'; import { SCENES2 } from './scenes2.mjs'; import { page } from './page.mjs';
const cols = Number(process.argv[2] || 6); const size = Number(process.argv[4] || 200);
fs.writeFileSync('sheet2.html', page(SCENES2.map((s) => ({ scene: s.scene })), { cols, size, bg: process.argv[3] || '#f2f0fa' }));
fs.writeFileSync('ids2.json', JSON.stringify(SCENES2.map((s) => s.id)));
fs.writeFileSync('meta2.json', JSON.stringify(SCENES2.map(({ scene, ...r }) => r)));
console.log(SCENES2.length);
