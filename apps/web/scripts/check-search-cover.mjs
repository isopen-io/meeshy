/**
 * LA RECHERCHE GÉNÉRALE COUVRE LE BANDEAU DU HAUT (#25904) — le témoin
 * navigateur, dans les deux schémas.
 *
 * Sur iOS, `GlobalSearchView` est un `fullScreenCover` : il couvre la racine
 * et ses surimpressions, la bannière du joueur comprise. Le bandeau du web
 * (`top-band.tsx`, `fixed z-40`) se peignait par-dessus la recherche ouverte,
 * montée avant lui au même étage. La recherche est désormais un `<dialog>`
 * modal, dans la couche supérieure du navigateur.
 *
 * Ce que le témoin mesure, par `document.elementFromPoint` — QUI reçoit le
 * doigt, jamais une comparaison de rectangles :
 *
 *  1. avant : la bannière du joueur est PEINTE et reçoit le doigt à son centre
 *     (garde de vacuité : sans elle, rien ne serait couvert) ;
 *  2. recherche ouverte : au centre de la bannière ET au centre de l'écran,
 *     l'élément touché appartient au dialogue ;
 *  3. au clavier : quarante tabulations ne posent jamais le focus dans le
 *     bandeau ;
 *  4. son en-tête se pose sous l'encoche nue, pas sous la hauteur que la
 *     coquille réserve au bandeau qu'elle couvre ;
 *  5. fermée par sa croix : la bannière reçoit de nouveau le doigt.
 *
 * ET SON ADRESSE LA PORTE (#18334), sur téléphone et sur ordinateur :
 *
 *  a. ouverte, son champ a le focus, même quand le catalogue arrive après le dialogue ;
 *  b. dès 768 px, c'est une fenêtre centrée dont le voile ferme ; en dessous, elle couvre tout ;
 *  c. un résultat ouvert puis le retour ramènent la requête et l'onglet quittés ;
 *  d. ouverte à froid par son adresse, le retour rend la liste au lieu de quitter l'application.
 *
 * ET UN APPEL ENTRANT PASSE AU-DESSUS D'ELLE (#25914), comme la fenêtre d'appel
 * d'iOS passe au-dessus du `fullScreenCover` de `GlobalSearchView`. Le pair des
 * fixtures (`fixtures-call-peer.ts`) sonne, la recherche ouverte sur une requête,
 * un onglet et le curseur dans le champ :
 *
 *  6. la bannière reçoit le doigt à son centre, sur « Refuser » et sur
 *     « Accepter » ; au clavier, les tabulations parcourent la bannière et
 *     n'atteignent jamais la recherche ;
 *  7. refusée au clavier, la recherche revient INTACTE : requête, onglet, et le
 *     focus dans son champ ;
 *  8. acceptée au doigt, l'écran d'appel couvre (`elementFromPoint` au centre
 *     de l'écran appartient à l'appel) — jamais réduit SOUS la recherche, où il
 *     serait vivant et invisible ; raccroché, la recherche revient intacte ;
 *  9. acceptée au clavier puis réduite, la recherche est VIVANTE : elle reçoit
 *     le doigt, son champ a le focus et la frappe l'écrit ;
 * 10. ET L'APPEL RÉDUIT RESTE AU-DESSUS D'ELLE (#25924, `CallReturnPoint.showsBubble`
 *     d'iOS) : son bandeau, « Agrandir » et « Raccrocher » reçoivent le doigt, et
 *     « Raccrocher » s'atteint au clavier depuis le champ ; replié en vignette, elle
 *     reçoit le doigt et rouvre l'écran ; raccroché depuis le bandeau, la recherche
 *     revient vivante, requête et onglet gardés ; la recherche fermée, le bandeau
 *     reçoit encore le doigt, rendu à la page ;
 * 11. raccroché AU CLAVIER depuis le bandeau (Tab jusqu'à « Raccrocher », Entrée),
 *     le bouton focalisé disparaît : le focus revient au champ de la recherche, et
 *     la frappe y arrive (#25959).
 *
 * `CAPTURE_DIR=<dossier>` écrit la capture de chaque schéma, recherche ouverte
 * puis appel accepté par-dessus.
 */
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

import { launchChromium } from './lib/browser.mjs';
import { startDistServer } from './lib/gate-server.mjs';
import { INSTANT } from './lib/instant.mjs';
import { auRepos } from './lib/reach-at-rest.mjs';
import { topBandSettled } from './lib/screen-top.mjs';

const DIST = new URL('../dist/', import.meta.url).pathname;
const served = await startDistServer(DIST, { serviceWorker: false });
const BASE = served.base;
const CAPTURE_DIR = process.env.CAPTURE_DIR ?? null;
if (CAPTURE_DIR !== null) await mkdir(CAPTURE_DIR, { recursive: true });
const TABULATIONS = 40;

/* Les faux micro et caméra du gate des appels (#8046) : décrocher ouvre le média. */
const browser = await launchChromium({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
const failures = [];
const constate = (ok, what) => {
  if (!ok) failures.push(what);
};

/** Le centre de la bannière et de l'écran, et à qui chacun appartient. */
const touche = (page) =>
  page.evaluate(() => {
    const slot = document.querySelector('[data-top-bars] [data-player-slot="shown"]');
    const box = slot?.getBoundingClientRect() ?? null;
    const at = (x, y) => {
      const hit = document.elementFromPoint(x, y);
      return {
        dialogue: hit?.closest('[data-global-search]') !== null && hit !== null,
        bandeau: hit?.closest('[data-top-bars]') !== null && hit !== null,
      };
    };
    return {
      peinte: box !== null && box.height > 0 && box.width > 0,
      banniere: box === null ? null : at(box.left + box.width / 2, box.top + box.height / 2),
      ecran: at(window.innerWidth / 2, window.innerHeight / 2),
    };
  });

for (const scheme of ['light', 'dark']) {
  const tag = `recherche ${scheme} 390×844`;
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: scheme });
  const page = await context.newPage();
  await page.clock.setFixedTime(INSTANT);

  await page.goto(`${BASE}/chats`, { waitUntil: 'load' });
  await topBandSettled(page);
  const avant = await touche(page);
  constate(avant.peinte, `${tag} : la bannière du joueur n'est pas peinte avant l'ouverture — rien à couvrir, le témoin serait vide`);
  constate(avant.banniere?.bandeau === true, `${tag} : avant l'ouverture, la bannière ne reçoit pas le doigt (${JSON.stringify(avant.banniere)})`);

  await page.evaluate(() => {
    window.history.pushState(null, '', '/chats?search=li');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  await page.waitForSelector('[data-global-search][aria-label]');
  await auRepos(page, { selecteur: '[data-global-search]' });
  const ouverte = await touche(page);
  const champ = await page.evaluate(() => document.activeElement?.matches('[data-global-search] input[type="search"]') === true);
  constate(champ, `${tag} : ouverte sur un catalogue encore en route, la recherche ne donne pas le focus à son champ`);
  constate(ouverte.peinte, `${tag} : la bannière a quitté le bandeau à l'ouverture — la mesure ne dit plus rien de la couverture`);
  constate(ouverte.banniere?.dialogue === true, `${tag} : au centre de la bannière, le doigt n'atteint pas la recherche (${JSON.stringify(ouverte.banniere)})`);
  const croix = await page.evaluate(() => {
    const sonde = document.createElement('div');
    sonde.style.cssText = 'position:fixed;top:env(safe-area-inset-top, 0px)';
    document.body.appendChild(sonde);
    const encoche = sonde.getBoundingClientRect().top;
    sonde.remove();
    return { haut: document.querySelector('[data-global-search-close]')?.getBoundingClientRect().top ?? null, encoche };
  });
  constate(
    croix.haut !== null && croix.haut <= croix.encoche + 16,
    `${tag} : l'en-tête de la recherche descend sous la hauteur réservée au bandeau qu'elle couvre (croix à ${croix.haut}, encoche ${croix.encoche})`,
  );
  constate(ouverte.ecran.dialogue === true, `${tag} : au centre de l'écran, le doigt n'atteint pas la recherche (${JSON.stringify(ouverte.ecran)})`);
  if (CAPTURE_DIR !== null) await page.screenshot({ path: join(CAPTURE_DIR, `search-cover.${scheme}.png`) });

  const fuites = [];
  for (let i = 0; i < TABULATIONS; i += 1) {
    await page.keyboard.press('Tab');
    const fuite = await page.evaluate(() => document.activeElement?.closest('[data-top-bars]') !== null && document.activeElement !== null);
    if (fuite) fuites.push(i + 1);
  }
  constate(fuites.length === 0, `${tag} : le clavier atteint le bandeau sous la recherche (tabulations ${fuites.join(', ')})`);

  await page.click('[data-global-search-close]');
  await page.waitForFunction(() => document.querySelector('[data-global-search]') === null, undefined, { timeout: 5_000 });
  await page.waitForFunction(() => document.querySelector('[data-dialog-ghost]') === null, undefined, { timeout: 5_000 });
  const fermee = await touche(page);
  constate(fermee.banniere?.bandeau === true, `${tag} : fermée, la bannière ne reçoit plus le doigt (${JSON.stringify(fermee.banniere)})`);

  await context.close();
}

for (const [width, height] of [[390, 844], [1280, 800]]) {
  const tag = `recherche à l'adresse ${width}×${height}`;
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();
  await page.clock.setFixedTime(INSTANT);
  const ouvrir = async () => {
    await page.goto(`${BASE}/chats?search=li`, { waitUntil: 'load' });
    await page.waitForSelector('[data-global-search][aria-label]');
    await auRepos(page, { selecteur: '[data-global-search]' });
  };
  const etat = () =>
    page.evaluate(() => {
      const dialog = document.querySelector('[data-global-search][aria-label]');
      const box = dialog?.getBoundingClientRect();
      return {
        adresse: `${window.location.pathname}${window.location.search}`,
        requete: dialog?.querySelector('input[type="search"]')?.value ?? null,
        onglet: dialog?.querySelector('[data-search-tab][aria-selected="true"]')?.getAttribute('data-search-tab') ?? null,
        largeur: box === undefined ? null : Math.round(box.width),
        gauche: box === undefined ? null : Math.round(box.left),
      };
    });
  const partie = () => page.waitForFunction(() => document.querySelector('[data-global-search]') === null, undefined, { timeout: 5_000 }).catch(() => null);

  await ouvrir();
  const froide = await etat();
  const couvre = froide.largeur === width && froide.gauche === 0;
  constate(width < 768 ? couvre : !couvre && froide.gauche === Math.round((width - froide.largeur) / 2), `${tag} : la fenêtre n'a pas sa place (${JSON.stringify(froide)})`);
  await page.goBack();
  await partie();
  constate((await etat()).adresse === '/chats', `${tag} : à froid, le retour ne rend pas la liste (${JSON.stringify(await etat())})`);

  await ouvrir();
  await page.fill('[data-global-search] input[type="search"]', 'lien');
  await page.click('[data-global-search] [role="tabpanel"] a');
  await partie();
  await page.goBack();
  await page.waitForSelector('[data-global-search][aria-label]', { timeout: 5_000 }).catch(() => null);
  const revenue = await etat();
  constate(revenue.requete === 'lien' && revenue.onglet === 'messages', `${tag} : le retour d'un résultat perd la requête ou l'onglet (${JSON.stringify(revenue)})`);

  if (width >= 768) {
    await auRepos(page, { selecteur: '[data-global-search]' });
    await page.mouse.click(8, height / 2);
    await partie();
    constate((await etat()).requete === null, `${tag} : un toucher sur le voile ne ferme pas la fenêtre`);
  }
  await context.close();
}

const CALL_PEER_FLAG = 'meeshy.fixtures.callPeer';
const QUERY = 'lin';
const TAB = 'people';

/** Ce que l'utilisateur avait laissé dans la recherche, et qui reçoit le doigt au centre de l'écran. */
const recherche = (page) =>
  page.evaluate(() => {
    const dialog = document.querySelector('[data-global-search]');
    const hit = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
    const active = document.activeElement;
    return {
      ouverte: dialog !== null && dialog.matches(':modal'),
      requete: dialog?.querySelector('input[type="search"]')?.value ?? null,
      onglet: dialog?.querySelector('[data-search-tab][aria-selected="true"]')?.getAttribute('data-search-tab') ?? null,
      focus: active?.matches('[data-global-search] input[type="search"]') === true,
      centre: hit === null ? 'rien' : hit.closest('[data-call-stage]') !== null ? 'appel' : hit.closest('[data-global-search]') !== null ? 'recherche' : hit.tagName,
    };
  });

const intacte = (etat) => etat.ouverte && etat.requete === QUERY && etat.onglet === TAB && etat.focus && etat.centre === 'recherche';

/** Le centre de la carte et de ses deux boutons, et à qui chacun appartient. */
const banniere = (page) =>
  page.evaluate(() => {
    const at = (selector) => {
      const element = document.querySelector(selector);
      const box = element?.getBoundingClientRect();
      if (element === null || box === undefined) return false;
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      return hit !== null && element.contains(hit);
    };
    return { carte: at('[data-call-banner]'), refuser: at('[data-call-incoming-decline]'), accepter: at('[data-call-incoming-accept]') };
  });

const sonne = async (page, { conversationId, media }) => {
  await page.evaluate((call) => window.__meeshyFixtureCallPeer.ring(call), { conversationId, media });
  await page.waitForSelector('[data-call-banner]');
  await auRepos(page, { selecteur: '[data-call-banner-frame]' });
};

/** Le point de retour d'un appel réduit, et ses contrôles : chacun reçoit-il le doigt à son centre ? */
const pointDeRetour = (page, surface, controles) =>
  page.evaluate(
    ({ surface, controles }) =>
      [surface, ...controles.map((controle) => `${surface} ${controle}`)].map((selector) => {
        const element = document.querySelector(selector);
        const box = element?.getBoundingClientRect();
        if (element === null || box === undefined || box.width === 0) return false;
        const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        return hit !== null && element.contains(hit);
      }),
    { surface, controles },
  );

const sansAppel = (page) => page.waitForFunction(() => document.querySelector('[data-call-stage]') === null, undefined, { timeout: 8_000 });

/** Tabulations depuis la bannière : où chacune pose le focus, jusqu'au contrôle `cible`. */
const tabulerJusqua = async (page, cible, limite = 12) => {
  const poses = [];
  for (let i = 0; i < limite; i += 1) {
    await page.keyboard.press('Tab');
    const pose = await page.evaluate((selector) => {
      const active = document.activeElement;
      return { cible: active?.matches(selector) === true, recherche: active?.closest('[data-global-search]') !== null && active !== null };
    }, cible);
    poses.push(pose);
    if (pose.cible) break;
  }
  return poses;
};

for (const scheme of ['light', 'dark']) {
  const tag = `appel sur la recherche ${scheme} 390×844`;
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: scheme, permissions: ['camera', 'microphone'] });
  await context.addInitScript((flag) => window.localStorage.setItem(flag, '1'), CALL_PEER_FLAG);
  const page = await context.newPage();
  await page.clock.setFixedTime(INSTANT);
  try {
    await page.goto(`${BASE}/chats?search=${QUERY.slice(0, 2)}`, { waitUntil: 'load' });
    await page.waitForSelector('[data-global-search][aria-label]');
    await page.waitForFunction(() => window.__meeshyFixtureCallPeer !== undefined);
    await page.click(`[data-search-tab="${TAB}"]`);
    await page.click('[data-global-search] input[type="search"]');
    await page.keyboard.type(QUERY.slice(2));
    const avant = await recherche(page);
    constate(intacte(avant), `${tag} : la recherche n'est pas posée avant l'appel — le témoin serait vide (${JSON.stringify(avant)})`);

    await sonne(page, { conversationId: 'c-amina', media: 'audio' });
    const vocal = await banniere(page);
    constate(vocal.carte && vocal.refuser && vocal.accepter, `${tag} : la bannière d'appel ne reçoit pas le doigt au-dessus de la recherche (${JSON.stringify(vocal)})`);
    const poses = await tabulerJusqua(page, '[data-call-incoming-decline]');
    constate(poses.at(-1)?.cible === true, `${tag} : au clavier, « Refuser » ne s'atteint pas (${JSON.stringify(poses)})`);
    constate(!poses.some((pose) => pose.recherche), `${tag} : une tabulation pose le focus dans la recherche sous la sonnerie (${JSON.stringify(poses)})`);
    await page.keyboard.press('Enter');
    await sansAppel(page);
    const refusee = await recherche(page);
    constate(intacte(refusee), `${tag} : refusée au clavier, la recherche ne revient pas intacte (${JSON.stringify(refusee)})`);

    await sonne(page, { conversationId: 'c-kwame', media: 'video' });
    await page.click('[data-call-incoming-accept]');
    await page.waitForSelector('[data-call-screen]', { timeout: 5_000 }).catch(() => undefined);
    await auRepos(page, { selecteur: '[data-call-screen]' });
    const acceptee = await recherche(page);
    constate(acceptee.centre === 'appel', `${tag} : acceptée au doigt, l'écran d'appel ne couvre pas la recherche (${JSON.stringify(acceptee)})`);
    if (acceptee.centre !== 'appel') throw new Error('arrêt : raccrocher exige l’écran d’appel');
    if (CAPTURE_DIR !== null) await page.screenshot({ path: join(CAPTURE_DIR, `search-cover.call.${scheme}.png`) });
    await page.click('[data-call-screen] button[aria-label="Raccrocher"]');
    await sansAppel(page);
    const raccrochee = await recherche(page);
    constate(intacte(raccrochee), `${tag} : raccrochée, la recherche ne revient pas intacte (${JSON.stringify(raccrochee)})`);

    await sonne(page, { conversationId: 'c-amina', media: 'audio' });
    const accepter = await tabulerJusqua(page, '[data-call-incoming-accept]');
    constate(accepter.at(-1)?.cible === true, `${tag} : au clavier, « Accepter » ne s'atteint pas (${JSON.stringify(accepter)})`);
    await page.keyboard.press('Enter');
    await page.waitForSelector('[data-call-screen]', { timeout: 5_000 }).catch(() => undefined);
    const auClavier = await recherche(page);
    constate(auClavier.centre === 'appel', `${tag} : acceptée au clavier, l'appel se range SOUS la recherche au lieu de la couvrir (${JSON.stringify(auClavier)})`);
    if (auClavier.centre !== 'appel') throw new Error('arrêt : réduire exige l’écran d’appel');
    await page.click('[data-call-screen] button[aria-label="Réduire"]');
    await page.waitForFunction(() => document.querySelector('[data-call-screen]') === null, undefined, { timeout: 8_000 });
    const reduite = await recherche(page);
    constate(intacte(reduite), `${tag} : l'appel réduit, la recherche n'est pas vivante (${JSON.stringify(reduite)})`);
    await page.keyboard.type('e');
    const frappe = await recherche(page);
    constate(frappe.requete === `${QUERY}e`, `${tag} : l'appel réduit, la frappe n'atteint pas le champ de la recherche (${JSON.stringify(frappe)})`);

    const bandeau = await pointDeRetour(page, '[data-call-pill-bar]', ['[data-call-pill-expand]', 'button[aria-label="Raccrocher"]']);
    constate(bandeau.every((touche) => touche), `${tag} : l'appel réduit, son bandeau ne reçoit pas le doigt au-dessus de la recherche (${JSON.stringify(bandeau)})`);
    const versRaccrocher = await tabulerJusqua(page, '[data-call-pill-bar] button[aria-label="Raccrocher"]', TABULATIONS);
    constate(versRaccrocher.at(-1)?.cible === true, `${tag} : l'appel réduit, « Raccrocher » ne s'atteint pas au clavier depuis la recherche (${JSON.stringify(versRaccrocher)})`);
    if (CAPTURE_DIR !== null) await page.screenshot({ path: join(CAPTURE_DIR, `search-cover.reduced.${scheme}.png`) });

    await page.click('[data-call-pill-bar] [data-call-pill-collapse]');
    await page.waitForSelector('[data-call-bubble]', { timeout: 5_000 }).catch(() => undefined);
    await auRepos(page, { selecteur: '[data-call-bubble]' });
    const vignette = await pointDeRetour(page, '[data-call-bubble]', ['[data-call-bubble-body]']);
    constate(vignette.every((touche) => touche), `${tag} : l'appel en vignette, elle ne reçoit pas le doigt au-dessus de la recherche (${JSON.stringify(vignette)})`);
    const sousVignette = await recherche(page);
    constate(
      sousVignette.ouverte && sousVignette.requete === `${QUERY}e` && sousVignette.onglet === TAB,
      `${tag} : l'appel en vignette, la recherche ne garde pas sa requête ou son onglet (${JSON.stringify(sousVignette)})`,
    );

    await page.click('[data-call-bubble] [data-call-bubble-body]');
    await page.waitForSelector('[data-call-screen]', { timeout: 5_000 }).catch(() => undefined);
    await auRepos(page, { selecteur: '[data-call-screen]' });
    const agrandie = await recherche(page);
    constate(agrandie.centre === 'appel', `${tag} : la vignette touchée, l'écran d'appel ne couvre pas la recherche (${JSON.stringify(agrandie)})`);
    if (agrandie.centre !== 'appel') throw new Error('arrêt : réduire de nouveau exige l’écran d’appel');
    await page.click('[data-call-screen] button[aria-label="Réduire"]');
    await page.waitForFunction(() => document.querySelector('[data-call-screen]') === null, undefined, { timeout: 8_000 });
    await page.waitForSelector('[data-call-pill-bar]', { timeout: 5_000 }).catch(() => undefined);
    await auRepos(page, { selecteur: '[data-call-pill-bar]' });
    await page.click('[data-call-pill-bar] button[aria-label="Raccrocher"]');
    await sansAppel(page);
    const finie = await recherche(page);
    constate(
      finie.ouverte && finie.requete === `${QUERY}e` && finie.onglet === TAB && finie.centre === 'recherche',
      `${tag} : raccroché depuis le bandeau, la recherche ne revient pas vivante (${JSON.stringify(finie)})`,
    );

    await page.click('[data-global-search] input[type="search"]');
    await sonne(page, { conversationId: 'c-amina', media: 'audio' });
    await page.click('[data-call-incoming-accept]');
    await page.waitForSelector('[data-call-screen]', { timeout: 5_000 }).catch(() => undefined);
    await auRepos(page, { selecteur: '[data-call-screen]' });
    await page.click('[data-call-screen] button[aria-label="Réduire"]');
    await page.waitForFunction(() => document.querySelector('[data-call-screen]') === null, undefined, { timeout: 8_000 });
    await auRepos(page, { selecteur: '[data-call-pill-bar]' });
    const versClavier = await tabulerJusqua(page, '[data-call-pill-bar] button[aria-label="Raccrocher"]', TABULATIONS);
    constate(versClavier.at(-1)?.cible === true, `${tag} : l'appel réduit de nouveau, « Raccrocher » ne s'atteint pas au clavier (${JSON.stringify(versClavier)})`);
    await page.keyboard.press('Enter');
    await sansAppel(page);
    const auClavierFinie = await recherche(page);
    constate(
      auClavierFinie.ouverte && auClavierFinie.focus && auClavierFinie.centre === 'recherche',
      `${tag} : raccroché au clavier depuis le bandeau, le focus ne revient pas au champ de la recherche (${JSON.stringify(auClavierFinie)})`,
    );
    await page.keyboard.type('a');
    const apresClavier = await recherche(page);
    constate(
      apresClavier.requete === `${QUERY}ea` && apresClavier.onglet === TAB,
      `${tag} : raccroché au clavier depuis le bandeau, la frappe n'atteint pas le champ de la recherche (${JSON.stringify(apresClavier)})`,
    );

    await sonne(page, { conversationId: 'c-amina', media: 'audio' });
    await page.click('[data-call-incoming-accept]');
    await page.waitForSelector('[data-call-screen]', { timeout: 5_000 }).catch(() => undefined);
    await auRepos(page, { selecteur: '[data-call-screen]' });
    await page.click('[data-call-screen] button[aria-label="Réduire"]');
    await page.waitForFunction(() => document.querySelector('[data-call-screen]') === null, undefined, { timeout: 8_000 });
    await page.click('[data-global-search-close]');
    await page.waitForFunction(() => document.querySelector('[data-global-search]') === null, undefined, { timeout: 5_000 });
    await auRepos(page, { selecteur: '[data-call-pill-bar]' });
    const rendu = await pointDeRetour(page, '[data-call-pill-bar]', ['button[aria-label="Raccrocher"]']);
    constate(rendu.every((touche) => touche), `${tag} : la recherche fermée, le bandeau de l'appel réduit ne reçoit plus le doigt (${JSON.stringify(rendu)})`);
    await page.click('[data-call-pill-bar] button[aria-label="Raccrocher"]');
    await sansAppel(page);
  } catch (error) {
    failures.push(`${tag} : ${error instanceof Error ? error.message.split('\n')[0] : String(error)}`);
  }
  await context.close();
}

await browser.close();
served.close();

if (failures.length > 0) {
  console.error(`check-search-cover : ${failures.length} échec(s)`);
  for (const f of failures) console.error(`  ✗ ${f}`);
  process.exit(1);
}
console.log(`check-search-cover : vert — 2 schémas : la recherche ouverte reçoit le doigt au centre de la bannière et de l'écran, ${TABULATIONS} tabulations sans focus dans le bandeau, la bannière revient à la fermeture ; un appel entrant passe au-dessus d'elle, se refuse au clavier, s'accepte au doigt et au clavier, et la rend intacte, raccroché comme réduit ; réduit, son bandeau et sa vignette restent touchables au-dessus d'elle, et raccroché au clavier depuis le bandeau, le focus revient à son champ.`);
