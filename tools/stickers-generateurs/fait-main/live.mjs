import fs from 'fs';
import { BARE } from './kit.mjs'; import { STYLES } from './styles.mjs'; import * as I from './instants.mjs'; import { page } from './page.mjs';
BARE.on = true;
const still = (s) => s.replace(/rotate\((-?[\d.e-]+) 120 120\)/g, 'rotate(0 120 120)').replace(/class="(sway|pop|slam|wob|shk|flt)"/g, 'class=""');
const L = [
  ['paper', STYLES.paper('x', 2)], ['postit', STYLES.postit('x', 0)], ['bubble', STYLES.bubble('x', 1)], ['neon', STYLES.neon('x', 0)], ['comic', STYLES.comic('x', 2)],
  ['chalk', STYLES.chalk('x', 0)], ['notebook', STYLES.notebook('x', 0)], ['label', STYLES.label('x', 0)], ['ticket', STYLES.ticket('x', 0)], ['western', STYLES.western('x', 0)],
  ['stamp', STYLES.stamp('x', 0)], ['wet', STYLES.wet('x', 3)], ['wash', STYLES.wash('x', 0)], ['scribble', STYLES.scribble('x', 0)], ['spray', STYLES.spray('x', 0)],
  ['tag', STYLES.tag('x', 1)], ['postit2', STYLES.postit('x', 1)], ['cadran', I.HEURE.cadran('10:10', 0)], ['montre', I.HEURE.montre('10:10', 1)], ['reveil', I.HEURE.reveil('10:10', 2)],
  ['flip', I.HEURE.flip('10:10', 0)], ['neon2', STYLES.neon('x', 1)], ['epingle', I.LIEU.epingle('x', 0)], ['panneau', I.LIEU.panneau('x', 0)], ['carte', I.LIEU.carte('x', 0)],
  ['thermo', I.TEMP.thermo(18, 0)], ['pile', I.pile(60, 0)], ['feuillet', I.feuillet('x', 'x', 'x', 0)], ['fiche', I.COMBO.fiche('lieu=x|heure=x|temp=x', 0)], ['polaroid', I.COMBO.polaroid('eiffel|x', 0)],
  ['fanions', I.fanions('x', 0)], ['comic2', STYLES.comic('x', 4)], ['wash2', STYLES.wash('x', 3)], ['paper2', STYLES.paper('x', 1)], ['chalk2', STYLES.chalk('x', 2)],
];
const cells = L.map(([k, s]) => ({ scene: still(s) })); while (cells.length % 10) cells.push({ scene: '' });
fs.writeFileSync('/tmp/hm/out/live.html', page(cells, { size: 160, cols: 10 }));
fs.writeFileSync('/tmp/hm/out/extra.json', JSON.stringify({ live: { rows: cells.length / 10, cols: 10, keys: L.map((x) => x[0]) } }));
console.log(L.length);
