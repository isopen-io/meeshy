import fs from 'fs'; import { SCENES } from './scenes.mjs'; import { page } from './page.mjs';
const cols = Number(process.argv[2] || 6);
fs.writeFileSync('sheet.html', page(SCENES.map((s) => ({ scene: s.scene })), { cols, size: 200, bg: process.argv[3] || '#f2f0fa' }));
console.log(SCENES.length);
