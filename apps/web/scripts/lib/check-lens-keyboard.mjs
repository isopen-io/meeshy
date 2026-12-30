import { INSTANT } from './instant.mjs';

/**
 * LE GRAND RAIL NE DOUBLE PAS LA BANDE, NI AU CLAVIER NI DANS L'ARBRE
 * D'ACCESSIBILITÉ (#6103, revue-correction). Le grand rail ne quitte jamais
 * le DOM — il défile simplement hors du scrollport — et sans garde, ses
 * liens restaient à la fois dans l'ordre de TABULATION et exposés sous le
 * MÊME `aria-label` que la bande qui le remplace : un lecteur d'écran
 * annonçait les stories deux fois, et un `Tab` depuis la dernière
 * tuile de la bande retombait dans le grand rail hors champ — que le
 * navigateur ramène alors DANS la vue pour honorer le focus, faisant sauter
 * le défilement (749 → 0 mesuré) et perdre la position de lecture pour rien
 * de plus qu'un `Tab`.
 *
 * Le correctif (`inert={pinned}`, `components/story-rail.tsx`) doit
 * tenir TROIS faits, mesurés ici plutôt qu'assumés :
 *  · un SEUL nœud porte l'`aria-label` « Stories » pendant que la bande est
 *    active — jamais deux. LA MESURE COMPTE LES NŒUDS, PAS LES `<ul>` : au
 *    premier passage de #6080 l'enveloppe `<section>` du grand plateau
 *    portait l'étiquette, hors de portée de `inert` posé sur son enfant, et
 *    le doublon se reformait sur le seul nœud que la garde ne couvrait pas ;
 *  · le clavier lit la rangée d'en-tête, PUIS la bande, SANS bouger le
 *    scrollport — les deux vivent dans l'en-tête, jamais dans le flux qui
 *    défile ;
 *  · le `Tab` qui QUITTE la bande ne retombe PLUS dans le grand rail hors
 *    champ — il poursuit dans l'ordre du DOM jusqu'au prochain contrôle RÉEL
 *    (les filtres), pas jusqu'à un doublon des mêmes stories.
 *
 * L'ORDRE A CHANGÉ AVEC LA GÉOGRAPHIE (#24573). La bande occupait la fente du
 * titre, donc elle précédait les portes dans le document : la chaîne était
 * bande → portes. Elle a désormais sa rangée SOUS l'en-tête et vient en
 * DERNIER dans celui-ci : la chaîne est portes → bande → contenu, l'ordre
 * qu'on lit à l'écran. Le témoin part donc de la première porte, et il
 * traverse la bande tuile par tuile avant d'en sortir.
 *
 * CE QUE CE TÉMOIN NE PROUVE PAS, ET POURQUOI CE N'EST PAS UN DÉFAUT : le
 * dernier `Tab` de la chaîne fait tout de même sauter le `scrollTop` à 0 —
 * mesuré, la cible finale est le premier bouton de filtre (`aria-pressed`),
 * pas une tuile du grand rail, et ce bouton vit lui aussi dans le flux
 * défilant (décision #6070, filtres EN FLUX, comme sur iOS). Faire défiler
 * la page jusqu'au prochain contrôle atteint par tabulation est le
 * comportement d'accessibilité STANDARD — celui-là même qu'un lecteur
 * d'écran iOS reproduit en balayant jusqu'à l'élément suivant de la liste —
 * jamais celui qu'a corrigé ce lot : le lot corrige la RÉ-ANNONCE d'un
 * contenu déjà lu, pas le fait que le clavier suive l'ordre du document
 * plutôt que la position de défilement. Élargir la garde aux filtres les
 * rendrait inatteignables au clavier tant que la bande est active — une
 * régression, pas une correction. Suivi séparé, HORS PÉRIMÈTRE de #6103 : si
 * ce saut doit un jour disparaître, il porte sur les DEUX (rail ET filtres),
 * pas sur ce correctif de duplication.
 *
 * LA CHAÎNE COMPTE TROIS ARRÊTS, PAS UN (#6117, revue). Le MÊME commit qui a
 * écrit ce témoin (#5652, « les deux boutons d'en-tête ont leur effet ») a
 * posé « Créer un lien de partage » DEVANT « Nouvelle conversation » dans le
 * DOM de l'en-tête — les deux boutons vivent entre le rail et « Progression »
 * (`components/list-header.tsx`). Le témoin, écrit dans la même passe,
 * attendait encore « Progression » au PREMIER `Tab` : il rougissait pour la
 * même raison que la ligne 62 ci-dessus documente déjà pour une autre paire
 * de sélecteurs — deux morceaux d'un même lot qui divergent parce que l'un
 * décrit un DOM que l'autre vient de changer. Chaque arrêt de la chaîne doit
 * éviter le grand rail hors champ — pas seulement le dernier — et, hors de la
 * bande, toute tuile de story.
 */
export async function checkPinnedBandKeyboard({ browser, base, constate }) {
  const kbdContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const kbdPage = await kbdContext.newPage();
  await kbdPage.clock.setFixedTime(INSTANT);
  await kbdPage.goto(`${base}/chats`, { waitUntil: 'load' });
  await kbdPage.waitForSelector('[data-row]');
  await kbdPage.evaluate(() => document.getElementById('contenu')?.scrollTo({ top: 600 }));
  await kbdPage.waitForTimeout(400);

  const kbdBefore = await kbdPage.evaluate(() => ({
    pinnedPresent: document.querySelector('[data-rail="pinned"]') !== null,
    grandeInert: document.querySelector('[data-rail="grande"]')?.hasAttribute('inert') ?? null,
    regions: document.querySelectorAll('[aria-label="Stories"]').length,
    scrollTop: document.getElementById('contenu')?.scrollTop ?? null,
  }));
  constate(kbdBefore.pinnedPresent, "la bande épinglée n'est pas apparue — impossible de mesurer le doublon clavier");
  constate(kbdBefore.grandeInert === true, `le grand rail n'est pas \`inert\` pendant que la bande est active (${kbdBefore.grandeInert})`);
  constate(
    kbdBefore.regions === 1,
    `${kbdBefore.regions} nœud(s) portent l'aria-label « Stories » en même temps — un seul le devrait`,
  );

  /* AU REPOS, LA BANDE N'EST PAS DANS L'ORDRE DE TABULATION (#24573) — mesuré
     sur une page à part, jamais défilée : aucune tuile compacte n'y existe, donc
     aucun anneau fantôme à traverser entre les portes et le contenu. */
  const reposContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const reposPage = await reposContext.newPage();
  await reposPage.clock.setFixedTime(INSTANT);
  await reposPage.goto(`${base}/chats`, { waitUntil: 'load' });
  await reposPage.waitForSelector('[data-row]');
  await reposPage.evaluate(() => document.querySelector('header > a[data-list-map]')?.focus());
  const reposChaine = [];
  for (let i = 0; i < 4; i += 1) {
    await reposPage.keyboard.press('Tab');
    reposChaine.push(
      await reposPage.evaluate(() => ({
        dansBande: document.activeElement?.closest('[data-pinned-band], [data-rail="pinned"]') !== null,
        dansEnTete: document.activeElement?.closest('header') !== null,
      })),
    );
  }
  constate(
    reposChaine.every((arret) => !arret.dansBande),
    'au repos, un `Tab` atteint une tuile de la bande épinglée — elle ne doit exister ni au clavier ni au lecteur d’écran tant qu’elle n’est pas révélée',
  );
  constate(
    reposChaine[3]?.dansEnTete === false,
    'au repos, le `Tab` qui suit la dernière porte reste dans l’en-tête — rien d’autre que les portes ne doit y être tabulable',
  );
  await reposPage.close();
  await reposContext.close();

  await kbdPage.evaluate(() => document.querySelector('header > a[data-list-map]')?.focus());
  const scrollTopAvantTab = await kbdPage.evaluate(() => document.getElementById('contenu')?.scrollTop ?? null);
  /* LIENS ET BOUTONS : un contact qui n'a posé qu'une humeur a sa tuile, rendue par un bouton (#26856). */
  const tuilesDeLaBande = await kbdPage.evaluate(() => document.querySelectorAll('[data-rail="pinned"] [data-story-author]').length);
  constate(tuilesDeLaBande > 0, 'la bande épinglée ne porte aucune tuile tabulable — la chaîne clavier ne peut pas être mesurée');

  const arret = () =>
    kbdPage.evaluate(() => ({
      ariaLabel: document.activeElement?.getAttribute('aria-label') ?? null,
      scrollTop: document.getElementById('contenu')?.scrollTop ?? null,
      dansBande: document.activeElement?.closest('[data-pinned-band]') !== null,
      dansEnTete: document.activeElement?.closest('header') !== null,
      dansGrandRail: document.activeElement?.closest('[data-rail="grande"]') !== null,
      /* L'ENVELOPPE, PAS SEULEMENT LE `<ul>` : les portes flottantes d'hier vivaient
         DANS la `<section>` du grand plateau, à CÔTÉ du rail, et tabulaient hors champ.
         « Voir toutes les stories » est désormais une cellule du rail (#21704) ; la
         mesure garde l'enveloppe, qui reste la prise de `inert`. */
      dansEnveloppeDuPlateau: document.activeElement?.closest('section:has([data-rail="grande"])') !== null,
      storyAuthor: document.activeElement?.getAttribute('data-story-author') ?? null,
    }));

  const horsDuGrandRail = (apres, quoi) => {
    constate(!apres.dansGrandRail, `${quoi} entre dans le grand rail hors champ — il devrait être \`inert\``);
    constate(
      !apres.dansEnveloppeDuPlateau,
      `${quoi} atteint une porte flottante du grand plateau hors champ (« Créer une story » / « Voir toutes ») — ` +
        "l'enveloppe doit être `inert` avec son rail",
    );
  };

  /* LA RANGÉE D'EN-TÊTE D'ABORD — les quatre portes, dans l'ordre du DOM de
     `list-header.tsx` : « Carte des amis » (d'où part le témoin), « Amis »
     (#21315), « Créer un lien de partage », « Nouvelle conversation » — « Ma
     Légende » a quitté l'en-tête, l'échelle flottante la porte (#21704). Aucune
     n'est une tuile de story, aucune ne déplace le scrollport. */
  const depart = await arret();
  constate(depart.ariaLabel?.startsWith('Carte des amis') === true, `la première porte de l'en-tête n'a pas pris le focus (${depart.ariaLabel})`);
  const PORTES_SUIVANTES = ['Amis', 'Créer un lien de partage', 'Nouvelle conversation'];
  for (const [index, attendu] of PORTES_SUIVANTES.entries()) {
    await kbdPage.keyboard.press('Tab');
    const apres = await arret();
    const rang = index + 1;
    constate(
      apres.ariaLabel?.startsWith(attendu) === true,
      `le ${rang}e \`Tab\` depuis la première porte ne rejoint pas « ${attendu} » (${apres.ariaLabel})`,
    );
    constate(apres.scrollTop === scrollTopAvantTab, `le ${rang}e \`Tab\` a déplacé le scrollport (${scrollTopAvantTab} → ${apres.scrollTop})`);
    constate(apres.storyAuthor === null, `le ${rang}e \`Tab\` atterrit sur une tuile de story (${apres.storyAuthor}) avant la fin des portes`);
    horsDuGrandRail(apres, `le ${rang}e \`Tab\``);
  }

  /* PUIS LA BANDE, TUILE PAR TUILE — elle suit les portes dans le document comme
     à l'écran. Chaque arrêt vit dans `[data-pinned-band]`, donc dans l'en-tête :
     le scrollport ne bouge pas, la position de lecture est gardée. */
  for (let rang = 1; rang <= tuilesDeLaBande; rang += 1) {
    await kbdPage.keyboard.press('Tab');
    const apres = await arret();
    constate(
      apres.dansBande && apres.storyAuthor !== null,
      `après les portes, le ${rang}e \`Tab\` n'est pas sur une tuile de la bande épinglée (${apres.ariaLabel})`,
    );
    constate(apres.scrollTop === scrollTopAvantTab, `parcourir la bande au clavier a déplacé le scrollport (${scrollTopAvantTab} → ${apres.scrollTop})`);
    horsDuGrandRail(apres, `le ${rang}e \`Tab\` dans la bande`);
  }

  /* ET LA SORTIE DE LA BANDE — le prochain contrôle RÉEL du contenu, jamais un
     doublon des stories qu'on vient de lire (voir « ce que ce témoin ne prouve
     pas » : ce contrôle vit dans le flux, le navigateur peut y faire défiler). */
  await kbdPage.keyboard.press('Tab');
  const sortie = await arret();
  constate(!sortie.dansBande && !sortie.dansEnTete, `le \`Tab\` qui suit la dernière tuile de la bande ne quitte pas l'en-tête (${sortie.ariaLabel})`);
  constate(
    sortie.storyAuthor === null,
    `le \`Tab\` qui quitte la bande atterrit sur une tuile de story (${sortie.storyAuthor}) — un doublon de la bande, jamais un contrôle nouveau`,
  );
  horsDuGrandRail(sortie, 'le `Tab` qui quitte la bande');

  await kbdPage.close();
  await kbdContext.close();
}

/** La rangée qui tient le focus, et ce que l'écran peint au centre et au bord HAUT du lien focalisé : un
 *  en-tête collant n'en couvre parfois que le haut. Le lien, pas la case : l'air qui l'entoure n'a rien
 *  à lire. `null` hors d'une rangée. */
const focusedRow = () => {
  const focused = document.activeElement;
  const row = focused?.closest('[data-row]');
  if (row === null || row === undefined) return null;
  const box = focused.getBoundingClientRect();
  const painted = [box.top + 1, box.top + box.height / 2].map((y) => document.elementFromPoint(box.left + box.width / 2, y));
  const cover = painted.find((node) => !row.contains(node));
  return { id: row.dataset.row, visible: cover === undefined, cover: cover?.outerHTML.slice(0, 80) ?? null };
};

/**
 * LA RANGÉE QUI PREND LE FOCUS N'EST JAMAIS SOUS UN EN-TÊTE COLLANT (#5781,
 * WCAG 2.4.11). La liste n'est qu'un arrêt de tabulation, les flèches la
 * parcourent (#11227). Descendre pose la rangée au BAS du scrollport, loin des
 * en-têtes : c'est la REMONTÉE qui la pose en haut, sous l'en-tête de section
 * et la bande épinglée. Les deux sens sont donc parcourus, sur toutes les
 * rangées servies.
 */
export async function checkFocusedRowsStayVisible({ browser, base, constate }) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  await page.clock.setFixedTime(INSTANT);
  await page.goto(`${base}/chats`, { waitUntil: 'load' });
  await page.waitForSelector('[data-row]');
  const total = await page.evaluate(() => Number(document.getElementById('contenu')?.dataset.rowCount ?? 0));
  await page.evaluate(() => document.querySelector('[data-row] [data-row-primary]')?.focus());

  const walk = async (key) => {
    const seen = new Map();
    for (let press = 0; press < total * 2; press += 1) {
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      const row = await page.evaluate(focusedRow);
      if (row === null || seen.has(row.id)) break;
      seen.set(row.id, row);
      await page.keyboard.press(key);
    }
    return [...seen.values()];
  };

  const down = await walk('ArrowDown');
  const up = await walk('ArrowUp');
  for (const [way, rows] of [['en descendant', down], ['en remontant', up]]) {
    constate(rows.length >= total, `${way}, le clavier n'a atteint que ${rows.length} rangée(s) sur ${total}`);
    const hidden = rows.filter((row) => !row.visible);
    constate(hidden.length === 0, `${way}, ${hidden.length} rangée(s) focalisée(s) passent sous un en-tête collant — ${JSON.stringify(hidden.slice(0, 3))}`);
  }
  await context.close();
  return { down: down.length, up: up.length, total };
}
