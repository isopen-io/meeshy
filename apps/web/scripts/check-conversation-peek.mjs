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
} finally {
  await browser.close();
  await served.close?.();
}

if (failures.length > 0) {
  console.error(`check-conversation-peek : ${failures.length} invariant(s) rompu(s) sur ${invariants}`);
  for (const failure of failures) console.error(`  · ${failure}`);
  process.exit(1);
}
console.log(`check-conversation-peek : vert — ${invariants} invariants : au cran compact la poignée et trois actions, étendu toutes, dans l'écran, à 390×844 et 1280×900 ; 👀 sur la conversation épiée, l'aperçu épie sans rien marquer lu.`);
