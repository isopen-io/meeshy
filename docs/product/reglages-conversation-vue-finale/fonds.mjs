// Peint les fonds de la planche avec le peintre de l'application (`paintDesign`), jamais une imitation.
// Usage : bun docs/product/reglages-conversation-vue-finale/fonds.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const racine = join(here, '..', '..', '..');
const { paintDesign } = await import(join(racine, 'apps/web/src/lib/appearance/design-paint.ts'));
const fonds = join(racine, 'packages/shared/design/appearance/wallpapers');
const lire = (chemin) => JSON.parse(readFileSync(chemin, 'utf8'));
const packs = lire(join(fonds, 'designs.json')).packs;
const tous = (Array.isArray(packs) ? packs : Object.values(packs)).flatMap((pack) => (Array.isArray(pack) ? pack : pack.designs ?? []));
const dessin = (cle) => (cle.startsWith('signature-') ? lire(join(fonds, 'signature', `${cle}.json`)) : tous.find((design) => design.key === cle));

const RETENUS = { prisme: 'signature-prisme', bulles: 'signature-bulles', constellation: 'signature-constellation', aurore: 'signature-aurore', plume: 'signature-plume', maille: 'maille', monogramme: 'monogramme' };
const css = ({ backgroundColor, backgroundImage = 'none', backgroundSize = 'auto', backgroundRepeat = 'repeat', backgroundPosition = '0 0' }) =>
  `background-color:${backgroundColor};background-image:${backgroundImage};background-size:${backgroundSize};background-repeat:${backgroundRepeat};background-position:${backgroundPosition}`;
const regles = Object.entries(RETENUS).flatMap(([nom, cle]) => {
  const design = dessin(cle);
  if (!design) throw new Error(`fond introuvable : ${cle}`);
  return ['light', 'dark'].map((scheme) => `.${scheme} .f-${nom}{${css(paintDesign({ design, scheme, accent: '#6366F1' }).flat)}}`);
});
writeFileSync(join(here, 'fonds.css'), `/* Généré par fonds.mjs depuis packages/shared/design/appearance. Ne pas modifier à la main. */\n${regles.join('\n')}\n`);
console.log(`${regles.length} règles écrites`);
