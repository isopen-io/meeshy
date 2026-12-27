#!/usr/bin/env node
/**
 * LE MENU DE L'APERÇU TENU SE VOIT (#21773).
 *
 * Un clic droit sur une rangée de la liste ouvre la grappe d'aperçu
 * (`ConversationPeekCluster`, #17243) : la carte, puis le menu qu'on tire. La loi
 * (`lib/view/peek-sheet.ts`) donne les décalages ; seul un moteur réel dit si
 * le menu, posé par la feuille de style, tombe DANS l'écran. Mesuré sur le
 * `dist` construit (source fixtures), à 390 × 844 et à 1280 × 900 :
 *
 *  1. au cran compact, la poignée et les trois premières actions sont dans
 *     l'écran ET dans la grappe (qui coupe ce qui dépasse en bas) ;
 *  2. étendu, toutes les actions le sont.
 *
 * ÉPIER SE VOIT, SANS RIEN MARQUER LU (#26258) — sur le bouchon de socket
 * (`__meeshyFixtureSocket`) :
 *
 *  3. un membre qui épie pose 👀 en haut, côté fin de lecture, sur l'avatar de
 *     SA ligne (direct comme groupe) et nulle part ailleurs ; il part avec lui ;
 *  4. la grappe tenue et la bannière tirée émettent `peeking:start`, jamais
 *     `viewing:start`, puis `peeking:stop` à la fermeture, et ne demandent
 *     aucun marquage de lecture ;
 *  5. envoyer depuis la bannière tirée passe de l'épiage à la conversation.
 *
 * ON VOIT QUI ÉPIE EN TOUCHANT LE REGARD (#26295) :
 *
 *  6. 👀 est sur l'avatar de l'en-tête, replié comme déplié ; un toucher en son
 *     centre atteint son bouton de 44 px, le bas de l'avatar garde son geste ;
 *  7. la modale d'un groupe compte et nomme, à jour en direct ; celle d'un
 *     privé dit « en cours » puis l'heure d'arrêt ; fermée, elle rend le focus ;
 *  8. dans la liste, toucher 👀 ouvre la modale sans ouvrir la conversation.
 *
 * `CAPTURES=<dossier>` écrit les images de l'épiage.
 */
import { launchChromium } from './lib/browser.mjs';
import { startDistServer } from './lib/gate-server.mjs';
import { auRepos } from './lib/reach-at-rest.mjs';

const DIST = new URL('../dist/', import.meta.url).pathname;
const served = await startDistServer(DIST, { serviceWorker: false });

const failures = [];
let invariants = 0;
const check = (ok, what) => {
  invariants += 1;
  if (!ok) failures.push(what);
};

const settled = (page) => auRepos(page, { selecteur: '[data-conversation-peek]', timeout: 5_000 });

const visibleRows = (page) =>
  page.evaluate(() => {
    const cluster = document.querySelector('[data-conversation-peek]')?.getBoundingClientRect();
    const inside = (r) => cluster !== undefined && r.top >= -0.5 && r.bottom <= innerHeight + 0.5 && r.top >= cluster.top - 0.5 && r.bottom <= cluster.bottom + 0.5;
    const handle = document.querySelector('[data-peek-handle]');
    const rows = [...document.querySelectorAll('[data-peek-sheet] [role^="menuitem"]')];
    return {
      poignee: handle === null ? null : inside(handle.getBoundingClientRect()),
      lignes: rows.map((row) => inside(row.getBoundingClientRect())),
      menu: Math.round(document.querySelector('[data-peek-sheet]')?.getBoundingClientRect().top ?? -1),
    };
  });

const browser = await launchChromium();
try {
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 1280, height: 900 },
  ]) {
    const g = `${viewport.width}×${viewport.height}`;
    const context = await browser.newContext({ viewport, locale: 'fr-FR' });
    const page = await context.newPage();
    await page.goto(`${served.base}/chats`, { waitUntil: 'load' });
    await page.waitForSelector('[data-row]');
    await page.click('[data-row]', { button: 'right' });
    await page.waitForSelector('[data-peek-sheet]');
    await settled(page);
    const compact = await visibleRows(page);
    check(compact.lignes.length >= 3, `${g} : le menu de l'aperçu porte au moins trois actions (${compact.lignes.length})`);
    check(compact.poignee !== false, `${g} : au cran compact, la poignée est dans l'écran (haut du menu ${compact.menu})`);
    check(
      compact.lignes.slice(0, 3).every(Boolean),
      `${g} : au cran compact, les trois premières actions sont dans l'écran (haut du menu ${compact.menu}) — ${JSON.stringify(compact.lignes)}`,
    );
    if (compact.poignee === true) {
      await page.click('[data-peek-handle]');
      await settled(page);
    }
    const etendu = await visibleRows(page);
    check(etendu.lignes.length > 0 && etendu.lignes.every(Boolean), `${g} : étendu, toutes les actions sont dans l'écran — ${JSON.stringify(etendu.lignes)}`);
    await context.close();
  }

  for (const { nom, locale, colorScheme, viewport } of [
    { nom: 'fr-clair', locale: 'fr-FR', colorScheme: 'light', viewport: { width: 390, height: 844 } },
    { nom: 'fr-sombre', locale: 'fr-FR', colorScheme: 'dark', viewport: { width: 390, height: 844 } },
    { nom: 'ar', locale: 'ar', colorScheme: 'light', viewport: { width: 390, height: 844 } },
    { nom: 'bureau', locale: 'fr-FR', colorScheme: 'light', viewport: { width: 1280, height: 900 } },
  ]) {
    const context = await browser.newContext({ viewport, locale, colorScheme, deviceScaleFactor: 2 });
    const page = await context.newPage();
    await page.goto(`${served.base}/chats`, { waitUntil: 'load' });
    await page.waitForSelector('[data-row]');
    await page.waitForFunction(() => globalThis.__meeshyFixturesConnectedAt !== undefined);
    const fire = (event, payload) => page.evaluate(([name, body]) => globalThis.__meeshyFixtureSocket.fire(name, body), [event, payload]);
    const badged = () => page.evaluate(() => [...document.querySelectorAll('[data-avatar-peek]')].map((badge) => badge.closest('[data-row]')?.getAttribute('data-row') ?? null).sort());

    await fire('peeking:start', { conversationId: 'c-amina', userId: 'u-amina' });
    await fire('peeking:start', { conversationId: 'c-deploiement', userId: 'u-kwame' });
    await fire('peeking:start', { conversationId: 'c-deploiement', userId: 'u-inconnu' });
    await page.waitForSelector('[data-row="c-amina"] [data-peek-spoken]', { state: 'attached' }).catch(() => undefined);
    const lignes = await badged();
    check(JSON.stringify(lignes) === JSON.stringify(['c-amina', 'c-deploiement']), `${nom} : 👀 est sur le direct et le groupe épiés, sur eux seuls — ${JSON.stringify(lignes)}`);
    const coin = await page.evaluate(() => {
      const badge = document.querySelector('[data-row="c-amina"] [data-avatar-peek]');
      const face = badge?.parentElement;
      if (!badge || !face) return null;
      const [b, f] = [badge.getBoundingClientRect(), face.getBoundingClientRect()];
      return { dx: b.x + b.width / 2 - (f.x + f.width / 2), dy: b.y + b.height / 2 - (f.y + f.height / 2) };
    });
    const versLaFin = coin === null ? 0 : locale === 'ar' ? -coin.dx : coin.dx;
    check(versLaFin > 0 && coin.dy < 0, `${nom} : 👀 est en haut, côté fin de lecture — ${JSON.stringify(coin)}`);
    if (process.env.CAPTURES !== undefined) {
      await page.waitForTimeout(400);
      await page.screenshot({ path: `${process.env.CAPTURES}/epie-${nom}.png` });
      await page.locator('[data-row="c-deploiement"]').scrollIntoViewIfNeeded();
      await page.locator('[data-row="c-deploiement"]').screenshot({ path: `${process.env.CAPTURES}/epie-groupe-${nom}.png` });
    }
    await fire('peeking:stop', { conversationId: 'c-amina', userId: 'u-amina' });
    await fire('peeking:stop', { conversationId: 'c-deploiement', userId: 'u-kwame' });
    await page.waitForFunction(() => document.querySelectorAll('[data-row="c-amina"] [data-avatar-peek]').length === 0);
    check(JSON.stringify(await badged()) === JSON.stringify(['c-deploiement']), `${nom} : 👀 part avec celui qui épiait, et reste tant qu'un autre épie`);
    await context.close();
  }

  {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'fr-FR' });
    const page = await context.newPage();
    await page.goto(`${served.base}/chats`, { waitUntil: 'load' });
    await page.waitForSelector('[data-row="c-amina"]');
    await page.waitForFunction(() => globalThis.__meeshyFixturesConnectedAt !== undefined);
    const dit = () =>
      page.evaluate(() => globalThis.__meeshyFixtureSocket.sent.filter(({ event }) => /^(peeking|viewing):/.test(event)).map(({ event, payload }) => `${event} ${payload.conversationId}`));
    const vider = () => page.evaluate(() => void globalThis.__meeshyFixtureSocket.sent.splice(0));
    const attendu = async (ligne, quoi) => {
      await page.waitForFunction((voulu) => globalThis.__meeshyFixtureSocket.sent.some(({ event, payload }) => `${event} ${payload?.conversationId}` === voulu), ligne, { timeout: 5_000 }).catch(() => undefined);
      check((await dit()).includes(ligne), `${quoi} : ${ligne} — ${JSON.stringify(await dit())}`);
    };
    const nonLus = () => page.evaluate(() => document.querySelector('[data-row="c-deploiement"] [data-unread]')?.textContent ?? null);

    await vider();
    await page.click('[data-row="c-amina"]', { button: 'right' });
    await attendu('peeking:start c-amina', 'la grappe tenue');
    await page.keyboard.press('Escape');
    await attendu('peeking:stop c-amina', 'la grappe refermée');
    check(!(await dit()).some((ligne) => ligne.startsWith('viewing:start')), `la grappe tenue n'annonce jamais « dans la conversation » — ${JSON.stringify(await dit())}`);

    const avant = await nonLus();
    check(avant === '2', `la conversation tirée porte deux non-lus au départ — « ${avant} »`);
    const tirer = async (id) => {
      await vider();
      await page.evaluate((notificationId) => {
        globalThis.__meeshyFixtureSocket.fire('notification:new', {
          id: notificationId,
          type: 'new_message',
          title: 'Amina Diallo',
          content: 'On se retrouve à 18 h ?',
          actor: { id: 'u-amina', username: 'amina', displayName: 'Amina Diallo', avatar: null },
          context: { conversationId: 'c-deploiement', conversationTitle: 'Équipe déploiement', conversationType: 'group' },
          metadata: {},
          state: { isRead: false, createdAt: new Date().toISOString() },
        });
      }, id);
      const carte = page.locator(`[data-in-app-banner="${id}"] [aria-keyshortcuts="ArrowDown"]`);
      await carte.focus();
      await page.keyboard.press('ArrowDown');
      await page.waitForSelector('[data-conversation-preview="c-deploiement"] #zone-saisie, [data-conversation-preview="c-deploiement"] textarea', { timeout: 10_000 });
    };

    await tirer('gate-epie-1');
    await attendu('peeking:start c-deploiement', 'la bannière tirée');
    if (process.env.CAPTURES !== undefined) await page.screenshot({ path: `${process.env.CAPTURES}/apercu-banniere.png` });
    await page.keyboard.press('Escape');
    await attendu('peeking:stop c-deploiement', "l'aperçu refermé");
    check(!(await dit()).some((ligne) => ligne.startsWith('viewing:start')), `l'aperçu n'annonce jamais « dans la conversation » — ${JSON.stringify(await dit())}`);
    check((await nonLus()) === avant, `l'aperçu refermé laisse ses non-lus — « ${avant} » puis « ${await nonLus()} »`);

    await tirer('gate-epie-2');
    await attendu('peeking:start c-deploiement', 'la bannière tirée une seconde fois');
    const saisie = page.locator('[data-conversation-preview="c-deploiement"] textarea').first();
    await saisie.fill('Oui, à 18 h.');
    await saisie.press('Enter');
    await attendu('viewing:start c-deploiement', "répondre depuis l'aperçu");
    check((await dit()).includes('peeking:stop c-deploiement'), `répondre met fin à l'épiage — ${JSON.stringify(await dit())}`);
    await context.close();
  }

  for (const { nom, locale, colorScheme, viewport } of [
    { nom: 'fr-clair', locale: 'fr-FR', colorScheme: 'light', viewport: { width: 390, height: 844 } },
    { nom: 'fr-sombre', locale: 'fr-FR', colorScheme: 'dark', viewport: { width: 390, height: 844 } },
    { nom: 'ar', locale: 'ar', colorScheme: 'light', viewport: { width: 320, height: 640 } },
    { nom: 'bureau', locale: 'fr-FR', colorScheme: 'light', viewport: { width: 1280, height: 900 } },
  ]) {
    const context = await browser.newContext({ viewport, locale, colorScheme, deviceScaleFactor: 2 });
    const page = await context.newPage();
    const fire = (event, payload) => page.evaluate(([name, body]) => globalThis.__meeshyFixtureSocket.fire(name, body), [event, payload]);
    const photo = async (quoi) => {
      if (process.env.CAPTURES === undefined) return;
      await page.screenshot({ path: `${process.env.CAPTURES}/${quoi}-${nom}.png`, animations: 'disabled' });
    };
    const titre = () => page.evaluate(() => document.querySelector('dialog[data-peekers-sheet] [data-sheet-title]')?.textContent ?? null);
    const ouvrir = async (path) => {
      await page.goto(`${served.base}${path}`, { waitUntil: 'load' });
      await page.waitForFunction(() => globalThis.__meeshyFixturesConnectedAt !== undefined);
    };
    /* Le toucher vise le CENTRE du dessin : c'est la page qui dit qui le reçoit. */
    const toucher = async (portee) => {
      await page.waitForSelector(`${portee} [data-peek-target]`);
      await auRepos(page, { selecteur: `${portee} [data-avatar-peek]`, timeout: 5_000 });
      const vise = await page.evaluate((racine) => {
        const box = document.querySelector(`${racine} [data-avatar-peek]`).getBoundingClientRect();
        const target = document.querySelector(`${racine} [data-peek-target]`);
        const avatar = document.querySelector(`${racine} [data-avatar-peek]`).parentElement.getBoundingClientRect();
        const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
        const cible = target.getBoundingClientRect();
        const loin = document.elementFromPoint(x > avatar.x + avatar.width / 2 ? avatar.x + 8 : avatar.right - 8, avatar.bottom - 12);
        return {
          x,
          y,
          atteint: document.elementFromPoint(x, y) === target,
          visage: document.elementFromPoint(avatar.x + avatar.width / 2, avatar.y + avatar.height / 2) !== target,
          ecart: Math.max(Math.abs(cible.x + cible.width / 2 - x), Math.abs(cible.y + cible.height / 2 - y)),
          cote: [Math.round(cible.width), Math.round(cible.height)],
          reste: loin !== null && loin !== target && loin.closest('a, button') !== null,
        };
      }, portee);
      check(vise.atteint && vise.ecart < 1.5 && vise.cote.join() === '44,44', `${nom} ${portee} : 44 px centrés sur 👀 — ${JSON.stringify(vise)}`);
      check(vise.visage, `${nom} ${portee} : le milieu du visage garde le geste de l'avatar`);
      check(vise.reste, `${nom} ${portee} : le bas de l'avatar garde son geste — ${JSON.stringify(vise)}`);
      await page.mouse.click(vise.x, vise.y);
      await page.waitForSelector('dialog[data-peekers-sheet][open]', { timeout: 5_000 });
      await auRepos(page, { selecteur: 'dialog[data-peekers-sheet]', timeout: 5_000 });
    };
    const lisible = async (quoi) => {
      const deborde = await page.evaluate(() => {
        const dialog = document.querySelector('dialog[data-peekers-sheet]');
        const box = dialog.getBoundingClientRect();
        return { dedans: box.left >= -0.5 && box.right <= innerWidth + 0.5 && box.bottom <= innerHeight + 0.5, largeur: dialog.scrollWidth <= dialog.clientWidth + 1 };
      });
      check(deborde.dedans && deborde.largeur, `${nom} : ${quoi} tient dans l'écran — ${JSON.stringify(deborde)}`);
    };

    await ouvrir('/c/c-deploiement');
    check((await page.locator('header.thread-header [data-avatar-peek]').count()) === 0, `${nom} : personne n'épie, l'en-tête reste nu`);
    await fire('peeking:start', { conversationId: 'c-deploiement', userId: 'u-kwame' });
    await fire('peeking:start', { conversationId: 'c-deploiement', userId: 'u-amina' });
    await page.waitForSelector('header.thread-header [data-peek-target]');
    await photo('entete-replie');
    await toucher('header.thread-header');
    check(/2|٢/.test((await titre()) ?? ''), `${nom} : la modale du groupe compte deux épieurs — « ${await titre()} »`);
    check((await page.locator('[data-peeker]').count()) === 2, `${nom} : elle les nomme tous deux`);
    await lisible('la modale du groupe');
    await photo('modale-groupe');
    await fire('peeking:stop', { conversationId: 'c-deploiement', userId: 'u-kwame' });
    await page.waitForFunction(() => document.querySelectorAll('[data-peeker]').length === 1);
    check(true, `${nom} : la modale suit en direct`);
    await page.keyboard.press('Escape');
    await page.waitForSelector('dialog[data-peekers-sheet][open]', { state: 'detached' });
    check(await page.evaluate(() => document.activeElement?.hasAttribute('data-peek-target') === true), `${nom} : fermée, le focus revient à 👀`);
    await page.locator('header.thread-header [data-thread-band-toggle]').first().click();
    await page.waitForSelector('[data-thread-expanded] [data-thread-peeking]');
    await photo('entete-deplie');

    await ouvrir('/c/c-amina');
    await fire('peeking:start', { conversationId: 'c-amina', userId: 'u-amina' });
    await toucher('header.thread-header');
    check((await page.locator('[data-peek-spell="ongoing"]').count()) === 1, `${nom} : l'épiage privé est en cours`);
    await lisible('la modale privée');
    await photo('modale-privee');
    const enCours = await titre();
    await fire('peeking:stop', { conversationId: 'c-amina', userId: 'u-amina' });
    await page.waitForSelector('[data-peek-spell="over"]');
    check((await page.locator('[data-peek-spell="over"] time').count()) === 2 && (await titre()) !== enCours, `${nom} : arrêté, la modale ouverte le dit et l'heure s'écrit — « ${await titre()} »`);
    await photo('modale-privee-fin');

    await ouvrir('/chats');
    await fire('peeking:start', { conversationId: 'c-amina', userId: 'u-amina' });
    await toucher('[data-row="c-amina"]');
    check(new URL(page.url()).pathname === '/chats', `${nom} : dans la liste, toucher 👀 n'ouvre pas la conversation — ${page.url()}`);
    check(await page.evaluate(() => document.querySelector('a a, a button, button a, button button') === null), `${nom} : aucun contrôle dans un autre`);
    await context.close();
  }
} finally {
  await browser.close();
  await served.close?.();
}

if (failures.length > 0) {
  console.error(`check-conversation-peek : ${failures.length} invariant(s) rompu(s) sur ${invariants}`);
  for (const failure of failures) console.error(`  · ${failure}`);
  process.exit(1);
}
console.log(`check-conversation-peek : vert — ${invariants} invariants : au cran compact la poignée et trois actions, étendu toutes, dans l'écran, à 390×844 et 1280×900 ; 👀 sur la conversation épiée, l'aperçu épie sans rien marquer lu, et toucher 👀 dit qui et quand.`);
