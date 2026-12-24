#!/usr/bin/env node
// L'ÉCRAN, vu par le modèle : une commande, une réponse (#26358).
// Le simulateur parle par la télécommande XCUITest, le navigateur par `navigateur.mjs`.
//
//   lire                    ce que l'écran montre : rôle, texte, identifiant, centre en points
//   toucher <texte ou identifiant>     toucherc <fragment>     xy <x> <y>
//   appuyer <x> <y> <s>     glisser <x1> <y1> <x2> <y2>        ecrire <texte>
//   ouvrir <adresse>        attendre <s>
import net from 'node:net';

const [port, ...mots] = process.argv.slice(2);
const [verbe, ...reste] = mots;
const NOMS = { lire: 'tree', toucher: 'tap', toucherc: 'tapc', xy: 'xy', appuyer: 'press', glisser: 'drag', ecrire: 'type', ouvrir: 'url', attendre: 'sleep', touche: 'key', shot: 'shot' };
const FIN = '\n<<END>>\n';

const envoie = (ligne) => new Promise((ok, ko) => {
  let lu = '';
  const c = net.connect(Number(port), '127.0.0.1', () => c.write(`${ligne}\n`));
  c.setTimeout(120_000, () => c.destroy(new Error('l’écran ne répond pas')));
  c.setEncoding('utf8');
  c.on('data', (b) => { lu += b; if (lu.endsWith(FIN)) c.end(); });
  c.on('close', () => ok(lu.replace(FIN, '')));
  c.on('error', ko);
});

// `debugDescription` décrit chaque calque : on garde ce qui a un nom ou une valeur, à l'écran.
export const resume = (arbre) => {
  if (!/^Attributes:/m.test(arbre)) return arbre;
  const utile = arbre.split('Path to element:')[0];
  const largeur = Number(utile.match(/Window[^\n]*\{\{0\.0, 0\.0\}, \{([\d.]+)/)?.[1] ?? 402);
  const hauteur = Number(utile.match(/Window[^\n]*\{\{0\.0, 0\.0\}, \{[\d.]+, ([\d.]+)/)?.[1] ?? 874);
  const vues = new Set();
  return utile.split('\n').flatMap((l) => {
    const m = l.match(/^\s*→?\s*([A-Za-z]+), 0x[0-9a-f]+, (?:.*?)\{\{(-?[\d.]+), (-?[\d.]+)\}, \{([\d.]+), ([\d.]+)\}\}(.*)$/);
    if (!m) return [];
    const [, role, x, y, l2, h2, details] = m;
    const lis = (cle) => details.match(new RegExp(`${cle}: '?(.*?)'?(?=, (?:identifier|label|value|placeholderValue|title|Selected|Disabled|Keyboard|traits):?|, Selected|, Disabled|$)`))?.[1];
    const [nom, id, valeur, vide] = [lis('label'), lis('identifier'), lis('value'), lis('placeholderValue')];
    const [cx, cy] = [Number(x) + l2 / 2, Number(y) + h2 / 2];
    if (!(nom || id || valeur || vide) || cx < 0 || cy < 0 || cx > largeur || cy > hauteur) return [];
    const ligne = [`${role} (${Math.round(cx)},${Math.round(cy)})`, nom && `« ${nom} »`, id && id !== nom && `[${id}]`, valeur && `= ${valeur}`, vide && `invite « ${vide} »`,
      /Selected/.test(details) && 'sélectionné', /Disabled/.test(details) && 'désactivé'].filter(Boolean).join(' ');
    if (vues.has(ligne)) return [];
    vues.add(ligne);
    return [ligne];
  }).join('\n') || 'aucun élément nommé à l’écran';
};

if (process.argv[1]?.endsWith('ecran.mjs')) {
  if (!Object.hasOwn(NOMS, verbe ?? '')) { console.error(`commandes : ${Object.keys(NOMS).join(', ')}`); process.exit(2); }
  const reponse = await envoie([NOMS[verbe], ...reste, ...(verbe === 'glisser' && reste.length === 4 ? ['0.05'] : [])].join(' ')).catch((e) => `absent : ${e.message}`);
  console.log(verbe === 'lire' ? resume(reponse).slice(0, 20_000) : reponse);
  process.exit(/^(absent|commande inconnue|lien|adresse)/.test(reponse) ? 1 : 0);
}
