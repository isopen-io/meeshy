#!/usr/bin/env node
/**
 * **LA BARRE EST TRANSPARENTE, ET CE QU'ON Y LIT OCCULTE CE QUI PASSE DESSOUS** (#7143, #25712).
 *
 * Depuis #25712 (directive porteur), la bande n'a plus de plaque de verre, ni au repos ni au focus : le champ et les
 * portes rondes portent chacun leur matière. L'occultation se mesure donc SUR CHACUN D'EUX, plus sur la bande ; et la
 * plaque, qui paraît quand un rail s'ouvre au-dessus de la ligne, est mesurée le rail ouvert. L'histoire de #7143 :
 *
 * Le fil a DEUX bords flottants depuis #6213. Celui du HAUT porte le verre
 * (`thread-header glass`) ; celui du BAS n'a jamais rien porté — ni fond, ni
 * `backdrop-filter`. Le fil transitait donc sous une bande **entièrement
 * transparente**, et le rail (⏱ 👁 ✨ 😀 FR), la pilule « Message… » et les
 * réactions rapides se peignaient PAR-DESSUS des bulles restées parfaitement
 * lisibles : deux textes entrelacés.
 *
 * ## POURQUOI AUCUN GATE NE LE VOYAIT
 *
 * À la position de REPOS, la réserve basse du défileur (`useThreadInsets`)
 * laisse la bande vide — et c'est cette position que tous les gates mesuraient.
 * Le défaut n'apparaît qu'une fois le fil REMONTÉ : par un geste, ou par un
 * saut à la citation (défilement programmatique, qui ne révèle même pas le
 * chrome — D-50).
 *
 * ## CE QUI EST MESURÉ ICI : L'EFFET, PAS LE REMÈDE
 *
 * Vérifier que `.thread-composer-chrome` porte `glass-prominent` mesurerait le
 * CORRECTIF, pas son résultat — un gate qui verdirait sur une classe posée au
 * mauvais endroit, ou rendue inopérante par un `background: transparent` plus
 * spécifique.
 *
 * Ce gate compare donc **deux captures de la même bande** : l'une au repos (la
 * réserve basse la laisse vide), l'autre le fil REMONTÉ (des bulles passent
 * dessous). Si la bande occulte, les deux images sont IDENTIQUES. Si le texte
 * transparaît, elles diffèrent — et l'écart se mesure sans seuil arbitraire sur
 * le contenu du chrome, qui est le même dans les deux prises.
 *
 * Cet écart est jugé CONTRE LE SIGNAL (#26599) : ce que le même texte donne aux
 * mêmes positions quand le matériau des îlots est retiré. Un écart absolu dépend
 * de l'endroit où le geste pose le texte, donc du rythme du fil ; la part qui
 * traverse le verre, non (`FUITE_*`, ci-dessous).
 *
 * Le chrome est laissé au REPOS (≥ 2 s après `touchend`) dans les deux cas :
 * on ne mesure pas un escamotage en cours, mais la bande telle qu'on la lit.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { launchChromium } from './lib/browser.mjs';
import { startDistServer } from './lib/gate-server.mjs';
import { auRepos as reposDe } from './lib/reach-at-rest.mjs';

const APP = fileURLToPath(new URL('..', import.meta.url));
const DIST = join(APP, 'dist');
const CAPTURES = join(APP, '..', '..', '.cache', 'web-v2-workflow', 'rendus');

const served = await startDistServer(DIST, { serviceWorker: false });
const BASE = served.base;
await mkdir(CAPTURES, { recursive: true });

const failures = [];
const expect = (ok, what) => {
  if (ok) console.log(`  ok    ${what}`);
  else failures.push(what);
};

/**
 * **LE COÛT DE RANGÉE DE LA LOI DE LA LIGNE EST ÉPINGLÉ ICI** (#24670). `linePlacement` déleste une porte quand la
 * place manque, et son arithmétique repose sur UNE constante — ce que la rangée prend autour de la capsule, soit la
 * porte `(+)` et les deux `gap-2`. Cette constante est écrite dans la loi, qui est pure : rien, dans la loi, ne peut
 * voir que la rangée a changé de gabarit.
 *
 * Les deux sens de la dérive n'ont pas le même garde. Si le coût GROSSIT, le champ rétrécit et
 * `check-phone-frame.mjs` § 3 le dit, puisqu'il mesure le champ rendu contre 44 px. S'il RÉTRÉCIT — une porte
 * retirée, un `gap` resserré —, la loi se déleste alors qu'il y avait la place, et **aucun gate ne le voit** : le
 * champ est plus large que son plancher, donc tout est vert, et l'utilisateur a perdu une porte au repos sans que
 * personne l'ait décidé. C'est ce sens-là que ce témoin garde.
 */
const LOI_LIGNE = await readFile(join(APP, 'src', 'lib', 'send', 'composer-one-line.ts'), 'utf8');
const constanteDeLoi = (nom) => Number(new RegExp(`export const ${nom} = (\\d+);`).exec(LOI_LIGNE)?.[1]);
const LINE_ROW_CHROME = constanteDeLoi('LINE_ROW_CHROME');
const LINE_DOOR_WIDTH = constanteDeLoi('LINE_DOOR_WIDTH');
const LINE_BESIDE_GAP = constanteDeLoi('LINE_BESIDE_GAP');
const LINE_RIGHT_SLOT_WIDTH = constanteDeLoi('LINE_RIGHT_SLOT_WIDTH');

const CONVERSATION = 'c-rattrapage';
const MODE_KEY = `meeshy.reading-mode.u_u-viewer.${CONVERSATION}`;

/**
 * **LES PLAFONDS SONT ARBITRÉS SUR UNE MESURE, PAS CHOISIS** — même discipline
 * que les densités de D-51 (« arbitrées sur une mesure de contraste, pas
 * moyennées »). Les deux états ont été mesurés, sur les mêmes prises :
 *
 * ```
 *                     écart max      écart moyen
 *   SANS le verre     222,3 / 207,4   7,70 / 9,15   ← le texte est LU au travers
 *   AVEC le verre       6,9 /   6,2   0,71 / 0,58   ← il n'en reste qu'un fantôme
 * ```
 *
 * Le matériau divise l'écart maximal par **32** et le moyen par **12**. Les
 * plafonds se posent entre les deux, avec la marge qu'un rendu demande — assez
 * bas pour rougir dès qu'un texte redevient lisible (il faudrait que l'écart
 * sextuple), assez haut pour ne pas tomber sur une variation d'antialiasing.
 *
 * Captures REGARDÉES dans les deux schémas (`composeur-repos-*`,
 * `composeur-remonte-*`) : le rail, la pilule « Message… » et les réactions
 * sont nets ; ce qui passe dessous ne se lit plus.
 *
 * **MAIS CES DEUX PLAFONDS ÉTAIENT ABSOLUS, ET UN ABSOLU DÉPEND DE L'ENDROIT OÙ
 * LE TEXTE ATTERRIT** (#26599). Ils ont été arbitrés sur le CHAMP seul — la
 * pilule, remplissage 0,94 (`themeDenseFill`) — puis étendus tels quels aux
 * portes rondes, dont le remplissage est de 0,80 (`themeFill`) : leur fuite
 * nominale est 3,3 fois celle du champ (20 % contre 6 %). Elles passaient parce
 * que le geste (`remonterJusquAuTexte`, des pas de 90 px) posait « À demain. »
 * à cheval sur le bord haut de la porte du micro, avec peu d'encre dans son
 * carré. Un lot qui change le rythme vertical du fil (#25144 : 3 px de marge en
 * Focal, 8 px en tête de suite) déplace ce pas de 26 px : le MÊME paragraphe
 * tombe alors entièrement sous le carré, et le MÊME verre rend un écart moyen de
 * 4,5 au lieu de 1,5 — sans qu'un pixel du matériau ait bougé.
 *
 * Mesuré sur les deux arbres (`dev` à `1ac40a2b677` et le lot), même paragraphe,
 * même porte, en clair comme en sombre :
 *
 * ```
 *                          fuite moyenne   signal moyen   fuite / signal
 *   porte du micro, dev        1,52           10,31          0,15   (clair)
 *   porte du micro, lot        4,49           21,44          0,21   (clair)
 *   porte du micro, dev        1,33           10,98          0,12   (sombre)
 *   porte du micro, lot        4,74           24,13          0,20   (sombre)
 * ```
 *
 * L'écart absolu double avec l'encre ; la PART qui traverse ne bouge pas. C'est
 * donc elle, et non l'écart, que le verre contrôle — et la seule grandeur que le
 * gate puisse tenir sans qu'un changement de rythme du fil le rougisse. **Le
 * SIGNAL est ce que le même texte donne SANS le verre** (les fonds, ombres et
 * flous de la bande retirés, aux deux positions) : il dit combien d'encre il y a
 * sous l'îlot, et la fuite est jugée contre lui.
 *
 * Le plancher absorbe ce que le verre ne contrôle pas : l'antialiasing, et le
 * papier peint qui défile derrière le fond de l'îlot (0,1 à 0,5 de moyenne et
 * jusqu'à 2,6 de maximum là où il n'y a aucun texte, mesuré). La part de chaque
 * matériau est sa fuite NOMINALE, 1 − le remplissage : 0,06 pour le champ, dont
 * la fuite mesurée en vaut la moitié, 0,20 pour une porte, multipliée par 1,5.
 * Mesurées sur les deux arbres, en clair et en sombre, les parts réelles valent
 * 0,03 à 0,09 pour le champ et 0,12 à 0,21 pour une porte.
 *
 * **LE CRITÈRE A ÉTÉ MIS À L'ÉPREUVE, par la variable `--glass-density`
 * (`glass.css`)** : le champ à 0,80 au lieu de 0,94 rougit, en clair et en
 * sombre ; une porte à 0,70 passe encore, et à 0,60 la porte du micro rougit ;
 * une porte sans aucun fond rougit (la part vaut 1). Et il verdit sur les deux
 * arbres, qui posent le même texte à 26 px d'écart.
 */
const CHAMP = '[data-composer-field]';
const FUITE_DU_CHAMP = 0.06;
const FUITE_D_UNE_PORTE = 0.3;
const fuiteMaxDe = (selecteur) => (selecteur === CHAMP ? FUITE_DU_CHAMP : FUITE_D_UNE_PORTE);
const PLANCHER_MOYEN = 1;
const PLANCHER_MAX = 4;
/** Sous cette quantité d'encre (écart moyen sans verre, tous îlots), le geste n'a rien posé sous la bande. */
const SIGNAL_MINIMUM = 5;
/** Ce qui retire le MATÉRIAU des îlots et laisse tout le reste : les icônes, le texte, leurs couleurs et leur place. */
const SANS_VERRE = `
  .thread-composer-chrome *, .thread-composer-chrome *::before, .thread-composer-chrome *::after {
    backdrop-filter: none !important; -webkit-backdrop-filter: none !important;
    background: transparent !important; box-shadow: none !important; border-color: transparent !important;
  }`;

const browser = await launchChromium();

/** Le DOIGT, jamais la molette — le même geste que `check-thread-chrome.mjs`. */
const touch = (page, kind, dy = 0) =>
  page.evaluate(
    ({ kind, dy }) => {
      const el = document.querySelector('main');
      const rect = el.getBoundingClientRect();
      const x = Math.round(rect.left + rect.width / 2);
      const y = Math.round(rect.top + rect.height / 2);
      const point = (clientY) => new Touch({ identifier: 1, target: el, clientX: x, clientY });
      if (kind === 'start') {
        const t = point(y);
        el.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, touches: [t], targetTouches: [t], changedTouches: [t] }));
        return;
      }
      if (kind === 'move') {
        el.scrollTop -= dy;
        const t = point(y + dy);
        el.dispatchEvent(new TouchEvent('touchmove', { bubbles: true, touches: [t], targetTouches: [t], changedTouches: [t] }));
        return;
      }
      const t = point(y);
      el.dispatchEvent(new TouchEvent('touchend', { bubbles: true, touches: [], targetTouches: [], changedTouches: [t] }));
    },
    { kind, dy },
  );

const openThread = async (scheme) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    hasTouch: true,
    colorScheme: scheme === 'light' ? 'light' : 'dark',
  });
  await context.addInitScript(
    ({ scheme, key }) => {
      try {
        localStorage.setItem('meeshy.scheme', scheme);
        localStorage.setItem(key, 'focal');
      } catch {
        /* navigation privée : le repli HTML tient pour la page seule. */
      }
    },
    { scheme, key: MODE_KEY },
  );
  const page = await context.newPage();
  await page.goto(`${BASE}/c/${CONVERSATION}`, { waitUntil: 'networkidle' });
  await page.waitForSelector('main li', { timeout: 20_000 });
  await page.waitForTimeout(900);
  page.__context = context;
  return page;
};

/**
 * **LE REPOS EST LE BAS DU FIL, PAS L'OUVERTURE** (#7993). `c-rattrapage` porte
 * 26 non-lus : depuis D-105 (#7202) le fil s'ouvre SUR le séparateur de
 * non-lus, et la suite du fil remplit l'écran jusque sous la bande — c'est le
 * défileur qui passe sous un chrome flottant, pas une réserve fausse. La
 * contre-épreuve vise la position où la réserve basse GOUVERNE : le fil posé
 * en bas, comme pour un fil sans non-lus. On y descend, on attend que les
 * mesures du virtualiseur convergent, et on rend l'écart restant au bas.
 */
const poserAuBas = async (page) => {
  await page.waitForFunction(
    () =>
      new Promise((resolve) => {
        const el = document.querySelector('main');
        el.scrollTop = el.scrollHeight;
        const hauteur = el.scrollHeight;
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            el.scrollTop = el.scrollHeight;
            resolve(el.scrollHeight === hauteur && el.scrollHeight - el.clientHeight - el.scrollTop <= 1);
          }),
        );
      }),
    null,
    { timeout: 15_000, polling: 150 },
  );
  return page.evaluate(() => {
    const el = document.querySelector('main');
    const bande = document.querySelector('.thread-composer-chrome')?.getBoundingClientRect();
    const derniere = [...el.querySelectorAll('li')].at(-1)?.getBoundingClientRect();
    return {
      reste: Math.round(el.scrollHeight - el.clientHeight - el.scrollTop),
      derniereRangee: derniere === undefined ? null : Math.round(derniere.bottom),
      bande: bande === undefined ? null : Math.round(bande.top),
    };
  });
};

const ilots = async (page, etat, scheme) => {
  const prises = {};
  for (const [i, selecteur] of ILOTS.entries()) prises[selecteur] = await bande(page, `composeur-ilot-${i}-${etat}-${scheme}`, selecteur, INSCRIT);
  return prises;
};

/** Deux images peintes, puis les animations de la bande finies : un ÉTAT, pas un délai (#25719). */
const peintureFinie = async (page) => {
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await reposDe(page, { selecteur: BANDE, timeout: 5000 });
};

/**
 * LES MÊMES ÎLOTS SANS LEUR MATÉRIAU (`SANS_VERRE`) : ce que le texte donne quand rien ne le voile. Le style est posé,
 * la peinture attendue, la prise faite, puis le style RETIRÉ — la suite du gate relit la bande telle qu'elle est.
 */
const ilotsSansVerre = async (page, etat, scheme) => {
  const style = await page.addStyleTag({ content: SANS_VERRE });
  await peintureFinie(page);
  const prises = await ilots(page, `${etat}-nu`, scheme);
  await style.evaluate((el) => el.remove());
  await peintureFinie(page);
  return prises;
};

/** Un ÉTAT, jamais un délai (#25719) : vrai dès qu'il tient, faux s'il ne tient pas dans le temps imparti. */
const tient = (page, predicat) =>
  page.waitForFunction(predicat, null, { timeout: 5000, polling: 'raf' }).then(
    () => true,
    () => false,
  );

/** L'opacité RENDUE de la plaque, son fondu fini : la loi du repos, restreinte à la plaque (#25719). */
const plaque = async (page) => {
  await reposDe(page, { selecteur: '.thread-composer-plate', timeout: 5000 });
  return page.evaluate(() => {
    const el = document.querySelector('.thread-composer-plate');
    if (el === null) return null;
    const style = getComputedStyle(el);
    return style.visibility === 'hidden' ? 0 : Number(style.opacity);
  });
};

const close = async (page) => {
  await page.close();
  await page.__context.close();
};

/** Le carré inscrit dans un rond de 44 px : l'arrondi ne montre rien de ce qui est derrière. */
const INSCRIT = 7;
const BANDE = '.thread-composer-chrome';
const ILOTS = [CHAMP, '[data-composer-reduce]', '[data-composer-beside-door]:has([data-composer-mic])', '[data-composer-beside-door]:has([data-composer-photo])', '[data-composer-send-slot]'];

/** La bande (ou un de ses îlots) telle qu'on la LIT : chrome révélé, au repos. */
const bande = async (page, nom, selecteur = BANDE, marge = 0) => {
  const boite = await page.evaluate(({ selecteur, marge }) => {
    const el = document.querySelector(selecteur);
    if (el === null) return null;
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.x) + marge, y: Math.round(r.y) + marge, width: Math.round(r.width) - 2 * marge, height: Math.round(r.height) - 2 * marge };
  }, { selecteur, marge });
  if (boite === null || boite.height <= 0 || boite.width <= 0) return null;
  const png = await page.screenshot({ clip: boite });
  await writeFile(join(CAPTURES, `${nom}.png`), png);
  return { png, base64: png.toString('base64') };
};

/**
 * **L'ÉCART DE LUMINANCE ENTRE DEUX PRISES**, calculé dans la page — Chromium
 * décode les PNG, Node ne le fait pas sans dépendance.
 *
 * Ce n'est PAS une comparaison à l'identique : un verre à 92 % laisse passer
 * 8 %, donc l'image ne peut pas être strictement inchangée. Ce qu'on mesure est
 * ce qui RESTE d'un texte au travers — et c'est bien la question du critère,
 * « aucun texte de rangée n'est LISIBLE ».
 */
const ecartLuminance = (page, a, b) =>
  page.evaluate(
    async ([a, b]) => {
      const charger = (base64) =>
        new Promise((resolve) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.src = `data:image/png;base64,${base64}`;
        });
      const [ia, ib] = await Promise.all([charger(a), charger(b)]);
      if (ia.width !== ib.width || ia.height !== ib.height) return null;
      const lire = (img) => {
        const c = document.createElement('canvas');
        c.width = img.width;
        c.height = img.height;
        const ctx = c.getContext('2d');
        ctx.drawImage(img, 0, 0);
        return ctx.getImageData(0, 0, img.width, img.height).data;
      };
      const [da, db] = [lire(ia), lire(ib)];
      let max = 0;
      let somme = 0;
      let n = 0;
      for (let i = 0; i < da.length; i += 4) {
        const la = 0.2126 * da[i] + 0.7152 * da[i + 1] + 0.0722 * da[i + 2];
        const lb = 0.2126 * db[i] + 0.7152 * db[i + 1] + 0.0722 * db[i + 2];
        const d = Math.abs(la - lb);
        if (d > max) max = d;
        somme += d;
        n += 1;
      }
      return { max: Math.round(max * 10) / 10, moyen: Math.round((somme / n) * 100) / 100, pixels: n };
    },
    [a, b],
  );

/**
 * CE QUI PASSE SOUS LA BANDE, mesuré plutôt que supposé : sans une rangée
 * dessous, les deux captures seraient identiques QUOI QU'IL ARRIVE, et le gate
 * verdirait en ne mesurant rien.
 */
const texteSousLaBande = (page) =>
  page.evaluate(() => {
    const bande = document.querySelector('.thread-composer-chrome')?.getBoundingClientRect();
    if (bande === undefined) return 0;
    return [...document.querySelectorAll('main li p')].filter((p) => {
      const r = p.getBoundingClientRect();
      const texte = (p.textContent ?? '').trim();
      return texte !== '' && r.top < bande.bottom && r.bottom > bande.top;
    }).length;
  });

/**
 * LE GESTE S'ARRÊTE SUR DU TEXTE, PAS SUR UNE DISTANCE (#7993). Six pas de
 * 90 px depuis le bas peuvent poser sous la bande une rangée MÉDIA (la
 * maquette de `c-rattrapage`), et le virtualiseur re-mesure les rangées qu'il
 * vient de monter après le `touchend` : la prise remontée ne contiendrait
 * alors aucun texte et le gate ne mesurerait rien. On remonte de six pas, on
 * laisse le chrome se poser, et l'on reprend d'un pas tant qu'aucun paragraphe
 * ne croise la bande AU REPOS — la seule position que la capture lit.
 */
const remonterJusquAuTexte = async (page) => {
  for (let essai = 0; essai < 6; essai += 1) {
    await touch(page, 'start');
    for (let i = 0; i < (essai === 0 ? 6 : 1); i += 1) await touch(page, 'move', 90);
    await touch(page, 'end');
    await page.waitForTimeout(2500);
    if ((await texteSousLaBande(page)) > 0) return;
  }
};

/**
 * **LES ICÔNES DE LA BARRE PRENNENT LA COULEUR DE L'EFFET ARMÉ** (#9121),
 * miroir `ComposerIconTint` (iOS). La COULEUR CALCULÉE de chaque icône de la
 * rangée haute (portes, bascules au repos, pastille de langue) est comparée à
 * celle du jeton attendu, résolu par le navigateur dans la même racine — au
 * repos la couleur commune, vue unique armée la sienne, puis éphémère armé
 * PAR-DESSUS : l'éphémère gagne (ordre iOS `ComposerProtection.dominant`).
 *
 * Et chaque teinte se LIT (dimension 5) : le contraste se mesure sur les
 * PIXELS de la pastille de langue, entre le fond dominant de sa cible et le pixel le plus
 * contrasté du glyphe — l'encre telle qu'elle est peinte, voile et verre
 * compris, jamais une valeur déclarée. Seuil 3:1 (WCAG 1.4.11, objet
 * graphique).
 */
const teinteDesIcones = async (page, scheme) => {
  const lire = (jeton) =>
    page.evaluate((jeton) => {
      const racine = document.querySelector('[data-composer]');
      const barre = document.querySelector('[data-composer-line]');
      if (racine === null || barre === null) return null;
      const sonde = document.createElement('span');
      sonde.style.color = `var(${jeton})`;
      racine.appendChild(sonde);
      const attendu = getComputedStyle(sonde).color;
      sonde.remove();
      const icones = [
        ...[...barre.querySelectorAll('button, label')].filter((el) => el.style.color === 'var(--composer-icon)'),
        ...barre.querySelectorAll('[data-composer-language] > span'),
      ];
      const ecarts = icones
        .filter((el) => getComputedStyle(el).color !== attendu)
        .map((el) => `${el.getAttribute('aria-label') ?? el.parentElement?.getAttribute('aria-label') ?? el.tagName} ${getComputedStyle(el).color}`);
      return { attendu, icones: icones.length, ecarts };
    }, jeton);

  const attendre = (jeton) =>
    page.waitForFunction(
      (jeton) => {
        const racine = document.querySelector('[data-composer]');
        const camera = document.querySelector('[data-composer-language] > span');
        if (racine === null || camera === null) return false;
        const sonde = document.createElement('span');
        sonde.style.color = `var(${jeton})`;
        racine.appendChild(sonde);
        const attendu = getComputedStyle(sonde).color;
        sonde.remove();
        return getComputedStyle(camera).color === attendu;
      },
      jeton,
      { timeout: 10_000 },
    );

  const contraste = async () => {
    const boite = await page.evaluate(() => {
      const r = document.querySelector('[data-composer-language]')?.getBoundingClientRect();
      return r === undefined ? null : { x: r.x, y: r.y, width: r.width, height: r.height };
    });
    if (boite === null) return null;
    const png = await page.screenshot({ clip: boite });
    return page.evaluate(async (base64) => {
      const img = await new Promise((resolve) => {
        const i = new Image();
        i.onload = () => resolve(i);
        i.src = `data:image/png;base64,${base64}`;
      });
      const c = document.createElement('canvas');
      c.width = img.width;
      c.height = img.height;
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0);
      const d = ctx.getImageData(0, 0, img.width, img.height).data;
      const lin = (v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
      const lum = (i) => 0.2126 * lin(d[i]) + 0.7152 * lin(d[i + 1]) + 0.0722 * lin(d[i + 2]);
      const compte = new Map();
      for (let i = 0; i < d.length; i += 4) {
        const cle = `${d[i]},${d[i + 1]},${d[i + 2]}`;
        compte.set(cle, (compte.get(cle) ?? 0) + 1);
      }
      const [fond] = [...compte.entries()].sort((a, b) => b[1] - a[1])[0];
      const [r, g, b] = fond.split(',').map(Number);
      const lf = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
      let meilleur = 1;
      for (let i = 0; i < d.length; i += 4) {
        const l = lum(i);
        meilleur = Math.max(meilleur, (Math.max(l, lf) + 0.05) / (Math.min(l, lf) + 0.05));
      }
      return { fond: `rgb(${fond})`, ratio: Math.round(meilleur * 100) / 100 };
    }, png.toString('base64'));
  };

  const champ = page.locator('[aria-label="Écrire un message"]');
  /* Au focus, le champ ne porte que la langue (#24546) : les portes se lisent hors focus, la pastille au focus. */
  const constater = async (etat, jeton) => {
    await champ.blur();
    const m = await lire(jeton);
    expect(
      m !== null && m.icones >= 3 && m.ecarts.length === 0,
      `${scheme} · ${etat} : les ${m?.icones ?? 0} portes du champ peignent ${jeton} (${m?.attendu}) — écarts : ${m?.ecarts.join(' ; ') || 'aucun'}`,
    );
    await champ.focus();
    const c = await contraste();
    expect(c !== null && c.ratio >= 3, `${scheme} · ${etat} : la pastille de langue tient ${c?.ratio}:1 sur son fond ${c?.fond} (≥ 3:1)`);
    await page.screenshot({ path: join(CAPTURES, `composeur-teinte-${etat}-${scheme}.png`), clip: await page.evaluate(() => {
      const r = document.querySelector('[data-composer-line]').getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    }) });
  };

  /* LA LIGNE (#24424) : les portes vivent dans le champ, la pastille de langue y paraît au focus, et les protections
     s'arment dans le menu de la baguette — on quitte le champ (au focus, la baguette n'y est pas), on les arme comme
     la personne, puis on rend le focus au champ. */
  const armer = async (geste) => {
    await champ.blur();
    await page.locator('[data-composer-door="wand"]').click();
    await page.waitForSelector('[data-composer-wand-menu]');
    await geste();
    await page.keyboard.press('Escape');
    await champ.focus();
  };
  /* La pastille ne paraît qu'avec un texte (#26317). */
  await champ.fill('Oui');
  await constater('repos', '--color-ios-ink-2');

  await armer(() => page.locator('[data-composer-view-once]').click());
  await attendre('--ios-state-view-once');
  await constater('vue-unique', '--ios-state-view-once');

  await armer(async () => {
    await page.locator('[data-composer-ephemeral]').click();
    await page.locator('[data-composer-ephemeral-picker] button').nth(1).click();
  });
  await attendre('--color-error');
  await constater('ephemere-sur-vue-unique', '--color-error');
};

for (const scheme of ['light', 'dark']) {
  /* ---------------------------------------------- 1. le GESTE remonte le fil */
  const page = await openThread(scheme);

  const bas = await poserAuBas(page);
  expect(bas.reste <= 1, `${scheme} · le fil est posé au BAS avant la prise de repos (reste ${bas.reste} px)`);
  expect(
    bas.derniereRangee !== null && bas.bande !== null && bas.derniereRangee <= bas.bande,
    `${scheme} · au bas, la dernière rangée s'arrête AU-DESSUS de la bande (rangée ↓${bas.derniereRangee}, bande ↑${bas.bande})`,
  );

  const auRepos = await bande(page, `composeur-repos-${scheme}`);
  expect(auRepos !== null, `${scheme} · la bande du composeur est mesurable au repos`);
  const ilotsAuRepos = await ilots(page, 'repos', scheme);
  const ilotsAuReposNus = await ilotsSansVerre(page, 'repos', scheme);
  expect((await plaque(page)) === 0, `${scheme} · au repos, aucune plaque de verre derrière la barre (#25712)`);
  expect((await texteSousLaBande(page)) === 0, `${scheme} · au repos, la réserve basse laisse la bande vide (contre-épreuve)`);

  /* LE REPOS, pas l'escamotage : on lit la bande telle qu'elle se pose. Le geste part d'un fil au repos (#25719). */
  await reposDe(page, { selecteur: 'main, .thread-composer-chrome', timeout: 5000 });
  await remonterJusquAuTexte(page);

  const sousLaBande = await texteSousLaBande(page);
  expect(sousLaBande > 0, `${scheme} · fil remonté : ${sousLaBande} rangée(s) de texte passent sous la bande — sans quoi ce gate ne mesure RIEN`);

  const remonte = await bande(page, `composeur-remonte-${scheme}`);
  expect(remonte !== null, `${scheme} · la bande reste mesurable le fil remonté`);
  const ilotsRemontes = await ilots(page, 'remonte', scheme);
  const ilotsRemontesNus = await ilotsSansVerre(page, 'remonte', scheme);
  const encres = [];
  for (const selecteur of ILOTS) {
    const [avant, apres] = [ilotsAuRepos[selecteur], ilotsRemontes[selecteur]];
    const [avantNu, apresNu] = [ilotsAuReposNus[selecteur], ilotsRemontesNus[selecteur]];
    const fuite = avant !== null && apres !== null ? await ecartLuminance(page, avant.base64, apres.base64) : null;
    const signal = avantNu !== null && apresNu !== null ? await ecartLuminance(page, avantNu.base64, apresNu.base64) : null;
    const part = fuiteMaxDe(selecteur);
    if (signal !== null) encres.push(signal.moyen);
    expect(
      fuite !== null && signal !== null && fuite.moyen <= PLANCHER_MOYEN + part * signal.moyen && fuite.max <= PLANCHER_MAX + part * signal.max,
      `${scheme} · GESTE : ce qui passe sous ${selecteur} n'y est plus LISIBLE — fuite ${JSON.stringify(fuite)} pour un signal sans verre ${JSON.stringify(signal)} (au plus ${part} du signal, plus un plancher de ${PLANCHER_MOYEN} / ${PLANCHER_MAX})`,
    );
  }
  /* La contre-épreuve : sans encre sous aucun îlot, les fuites sont nulles QUOI QU'IL ARRIVE et le gate verdirait en ne mesurant rien. */
  expect(
    Math.max(0, ...encres) >= SIGNAL_MINIMUM,
    `${scheme} · GESTE : du texte passe sous au moins un îlot (signal sans verre ${JSON.stringify(encres)}, au moins ${SIGNAL_MINIMUM}) — sans quoi ce gate ne mesure RIEN`,
  );

  /* ------------------------------------- 2. le texte reste ATTEIGNABLE dessus */
  const atteignable = await page.evaluate(() => {
    const bande = document.querySelector('.thread-composer-chrome')?.getBoundingClientRect();
    if (bande === undefined) return null;
    const rangee = [...document.querySelectorAll('main li')]
      .map((li) => ({ li, r: li.getBoundingClientRect() }))
      .filter(({ r }) => r.bottom <= bande.top && r.height > 20)
      .at(-1);
    if (rangee === undefined) return null;
    const x = Math.round(rangee.r.left + rangee.r.width / 2);
    const y = Math.round(rangee.r.bottom - 8);
    const touche = document.elementFromPoint(x, y);
    return { atteinte: rangee.li.contains(touche), quoi: touche?.className?.toString().slice(0, 60) ?? null };
  });
  expect(
    atteignable !== null && atteignable.atteinte,
    `${scheme} · la rangée JUSTE AU-DESSUS de la bande reçoit son geste — ${JSON.stringify(atteignable)}`,
  );

  /* ------- 2 bis. le coût de rangée que la loi de la ligne suppose est celui que la rangée prend (#24670) */
  const cout = await page.evaluate(() => {
    const row = document.querySelector('[data-composer-line]');
    const capsule = row?.querySelector('[data-composer-field]');
    if (!row || !capsule) return null;
    const style = getComputedStyle(row);
    const contenu = row.getBoundingClientRect().width - parseFloat(style.paddingInlineStart) - parseFloat(style.paddingInlineEnd);
    const droite = [...row.children].filter((c) => !c.contains(capsule) && c.getBoundingClientRect().width > 0 && c !== capsule);
    return {
      contenu: Math.round(contenu),
      capsule: Math.round(capsule.getBoundingClientRect().width),
      autour: Math.round(contenu - capsule.getBoundingClientRect().width),
      voisins: droite.length,
      portesAcote: row.querySelectorAll('[data-composer-beside-door]').length,
      envoi: (row.querySelector('[data-composer-send-slot]')?.getBoundingClientRect().width ?? 0) > 0,
    };
  });
  /* Les portes posées À CÔTÉ du champ (#25394) et le bouton de droite s'ajoutent au coût fixe, comme la loi les compte. */
  const attendu = cout === null ? null : LINE_ROW_CHROME + cout.portesAcote * (LINE_DOOR_WIDTH + LINE_BESIDE_GAP) + (cout.envoi ? LINE_RIGHT_SLOT_WIDTH : 0);
  expect(
    cout !== null && cout.autour === attendu,
    `${scheme} · la rangée prend ${cout?.autour} px autour de la capsule, et la loi de la ligne en suppose ${attendu} (${LINE_ROW_CHROME} + portes à côté + droite, #24670) — ${JSON.stringify(cout)}`,
  );

  /* ------- 3. au focus et texte tapé, toujours transparente ; un rail la fait paraître, sa fermeture l'efface (#25712) */
  const champ = page.locator('[aria-label="Écrire un message"]');
  const menu = page.locator('[data-composer-door="wand"]');
  await menu.click();
  await page.waitForSelector('[data-composer-wand-menu]');
  expect((await plaque(page)) === 1, `${scheme} · le menu des effets ouvert : la plaque le porte`);
  await bande(page, `composeur-rail-${scheme}`);
  await page.keyboard.press('Escape');
  await page.waitForSelector('[data-composer-wand-menu]', { state: 'detached' });
  expect((await plaque(page)) === 0, `${scheme} · le menu refermé : la plaque s'est effacée`);
  expect(await tient(page, () => document.querySelector('.composer-band-leaving > *') === null), `${scheme} · la bande sortie a quitté la page`);
  await champ.focus();
  expect((await plaque(page)) === 0, `${scheme} · au focus, aucune plaque de verre`);
  await champ.fill('Bonjour');
  expect((await plaque(page)) === 0, `${scheme} · texte tapé, aucune plaque de verre`);
  await bande(page, `composeur-focus-${scheme}`);
  await champ.fill('');

  /* ------------------------- 4. les icônes prennent la teinte de l'effet armé */
  await teinteDesIcones(page, scheme);

  await close(page);
}

await browser.close();
served.close();

if (failures.length > 0) {
  console.log(`\n  ${failures.length} invariant(s) rompu(s) :`);
  for (const f of failures) console.log(`    · ${f}`);
  process.exit(1);
}

console.log('\n  check-composer-band : vert — la barre est transparente sans rail, le champ et ses portes occultent ce qui passe dessous, dans les deux schémas,');
console.log('  le texte qui la borde reste atteignable au doigt, et ses icônes prennent la teinte de l’effet armé à 3:1 au moins (#9121).');
