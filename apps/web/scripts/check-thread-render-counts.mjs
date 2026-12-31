#!/usr/bin/env node
/**
 * COMPTE LES RENDUS DU FIL PENDANT UN DÉFILEMENT, EN SOURCE `gateway` (#5789).
 *
 * Le corpus vient d'un BOUCHON HTTP dont les dates sont des chaînes ISO, jamais
 * des fixtures : c'est le DÉCODAGE qui fabriquait une page neuve à chaque image
 * (leçon 553), et des fixtures déjà typées ne passent pas par lui.
 *
 * 1. Script, 50 messages, du bas vers le haut puis retour : la liste `messages`
 *    garde son identité, et une rangée MONTÉE ne re-rend pas — chaque rangée ne
 *    rend qu'à son entrée dans la fenêtre.
 * 2. Résumé (#5783) : aucune rangée n'y est montée, aucun rendu de l'écran.
 *
 * La construction de banc (`MEESHY_BENCH=1`) porte les compteurs de
 * `src/lib/view/render-counts.ts` ; celle des utilisateurs n'en porte aucun.
 */
import { spawnSync } from 'node:child_process';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';

import { launchChromium } from './lib/browser.mjs';
import { startDistServer } from './lib/gate-server.mjs';
import { INSTANT } from './lib/instant.mjs';
import { auRepos } from './lib/reach-at-rest.mjs';
import { chooseReadingMode } from './lib/reading-mode-choice.mjs';

const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const OUT_DIR = 'dist-render-counts';
const OUT = join(ROOT, OUT_DIR);
const CONVERSATION = 'c-rendus';
const MESSAGES = 50;
const SCROLL_STEPS = 40;

await rm(OUT, { recursive: true, force: true });
console.log(`  construction de banc, source gateway → ${OUT_DIR}/ …`);
const build = spawnSync('bunx', ['vite', 'build', '--outDir', OUT_DIR], {
  cwd: ROOT,
  env: { ...process.env, VITE_DATA_SOURCE: 'gateway', MEESHY_BENCH: '1' },
  stdio: ['ignore', 'ignore', 'inherit'],
});
if (build.status !== 0) {
  console.error('\n  la construction de banc a échoué — voir la sortie ci-dessus.\n');
  process.exit(1);
}

const failures = [];
const check = (ok, what) => {
  console.log(`  ${ok ? 'ok   ' : 'ECHEC'} ${what}`);
  if (!ok) failures.push(what);
};

const iso = (minutesAgo) => new Date(new Date(INSTANT).getTime() - minutesAgo * 60_000).toISOString();
/** Le lecteur et sept autres voix : le Résumé peint un visage par personne et un épisode par moment. */
const PEOPLE = ['Moi', 'Camille', 'Inès', 'Noé', 'Sacha', 'Lina', 'Hugo', 'Awa'].map((displayName, index) => {
  const key = index === 0 ? 'moi' : `pair-${index}`;
  return { id: `p-${key}`, userId: `u-${key}`, displayName, user: { id: `u-${key}`, username: key, displayName } };
});
const MINUTES_BETWEEN = 90;
const messageRow = (index) => {
  const sender = PEOPLE[Math.floor(index / 2) % PEOPLE.length];
  return {
    id: `m-${String(index).padStart(2, '0')}`,
    conversationId: CONVERSATION,
    senderId: sender.id,
    sender,
    content: `Message ${index} — ${'un texte dont la longueur varie. '.repeat(1 + (index % 4))}`,
    originalLanguage: 'fr',
    messageType: 'text',
    messageSource: 'user',
    createdAt: iso((MESSAGES - index) * MINUTES_BETWEEN),
    updatedAt: iso((MESSAGES - index) * MINUTES_BETWEEN),
    translations: [],
    attachments: [],
  };
};
/** La passerelle sert du plus récent au plus ancien. */
const ROWS = Array.from({ length: MESSAGES }, (_, index) => messageRow(index)).reverse();
const DETAIL = {
  id: CONVERSATION,
  title: 'Rendus',
  type: 'group',
  isActive: true,
  status: 'active',
  visibility: 'private',
  participants: PEOPLE,
  unreadCount: 0,
  createdAt: iso(9000),
  updatedAt: iso(1),
  lastMessageAt: iso(MINUTES_BETWEEN),
};
const SESSION = {
  token: 'jwt-rendus',
  sessionToken: 'sess-rendus',
  user: { id: 'u-moi', username: 'moi' },
  expiresAt: Date.now() + 24 * 60 * 60 * 1000,
};

const bodyFor = (path) => {
  if (path.endsWith(`/conversations/${CONVERSATION}/messages`)) {
    return { success: true, data: ROWS, pagination: { limit: MESSAGES, offset: 0, total: MESSAGES, hasMore: false }, cursorPagination: { limit: MESSAGES, hasMore: false, nextCursor: null } };
  }
  if (path.endsWith(`/conversations/${CONVERSATION}`)) return { success: true, data: DETAIL };
  if (path.endsWith('/conversations')) return { success: true, data: [DETAIL], pagination: { limit: 30, offset: 0, total: 1, hasMore: false }, cursorPagination: { limit: 30, hasMore: false, nextCursor: null } };
  return { success: true, data: [] };
};

const served = await startDistServer(OUT, { serviceWorker: false });
const browser = await launchChromium();
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'fr-FR', serviceWorkers: 'block' });
await context.addInitScript((session) => window.localStorage.setItem('meeshy.session', JSON.stringify(session)), SESSION);
const page = await context.newPage();
await page.clock.setFixedTime(INSTANT);
await page.route('**/socket.io/**', (route) => route.abort());
await page.route('**/api/v1/**', (route) =>
  route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(bodyFor(new URL(route.request().url()).pathname)) }),
);

const counts = () => page.evaluate(() => ({ ...window.__renderCounts }));
/** Les comptes une fois l'écran IMMOBILE : la même somme sur dix images de suite, jamais un délai. */
const settledCounts = async () => {
  await auRepos(page);
  await page.evaluate(
    () =>
      new Promise((done) => {
        const total = () => Object.values(window.__renderCounts ?? {}).reduce((sum, count) => sum + count, 0);
        const watch = (last, still) => {
          if (still === 10) return done();
          requestAnimationFrame(() => (total() === last ? watch(last, still + 1) : watch(total(), 0)));
        };
        watch(total(), 0);
      }),
  );
  return counts();
};

/** Défile d'un bout à l'autre, un pas par image, et rend ce que ce trajet a coûté. */
const costOfScrolling = async (from, to) => {
  await page.evaluate((fraction) => {
    const main = document.querySelector('main#contenu');
    main.scrollTop = main.scrollHeight * fraction;
  }, from);
  const before = await settledCounts();
  const mountedBefore = await page.evaluate(() => [...document.querySelectorAll('main#contenu li[data-row-key]')].map((li) => li.dataset.rowKey));
  const entered = await page.evaluate(
    async ({ start, end, steps }) => {
      const main = document.querySelector('main#contenu');
      const entries = {};
      const observer = new MutationObserver((records) => {
        for (const record of records) {
          for (const node of record.addedNodes) {
            const key = node instanceof HTMLElement ? node.dataset.rowKey : undefined;
            if (key !== undefined) entries[key] = (entries[key] ?? 0) + 1;
          }
        }
      });
      observer.observe(main, { childList: true, subtree: true });
      const span = main.scrollHeight - main.clientHeight;
      for (let step = 0; step <= steps; step += 1) {
        main.scrollTop = span * (start + ((end - start) * step) / steps);
        await new Promise((done) => requestAnimationFrame(done));
      }
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      observer.disconnect();
      return entries;
    },
    { start: from, end: to, steps: SCROLL_STEPS },
  );
  const after = await settledCounts();
  const delta = Object.fromEntries(Object.keys(after).map((name) => [name, after[name] - (before[name] ?? 0)]).filter(([, cost]) => cost > 0));
  return { delta, entered, mountedBefore };
};

await page.goto(`${served.base}/c/${CONVERSATION}`, { waitUntil: 'load' });
await page.waitForSelector('main#contenu li[data-row-key]');
check(await chooseReadingMode(page, /Script/), 'la lecture Script est choisie');
const opened = await settledCounts();
check((opened.ThreadScreen ?? 0) > 0, `les compteurs du banc sont vivants (${opened.ThreadScreen ?? 0} rendus à l'ouverture)`);

for (const [way, from, to] of [['en remontant', 1, 0], ['en redescendant', 0, 1]]) {
  const { delta, entered, mountedBefore } = await costOfScrolling(from, to);
  const rows = Object.entries(delta).filter(([name]) => name.startsWith('row:'));
  const wasted = rows.filter(([name, cost]) => cost > (entered[name.slice(4)] ?? 0));
  check(Object.keys(entered).length > 0, `${way}, la fenêtre glisse (${Object.keys(entered).length} rangées entrées, ${mountedBefore.length} montées au départ)`);
  check(delta.messages === undefined, `${way}, la liste des messages garde son identité (${delta.messages ?? 0} changement)`);
  check(wasted.length === 0, `${way}, une rangée ne rend qu'à son entrée dans la fenêtre (${rows.length} rangées rendues, en trop : ${JSON.stringify(wasted.slice(0, 5))})`);
  console.log(`        ${way} : ${delta.ThreadScreen ?? 0} rendus de l'écran pour ${SCROLL_STEPS} pas`);
}

check(await chooseReadingMode(page, /Résumé/), 'la lecture Résumé est choisie');
await page.waitForSelector('main#contenu [data-summary]');
/* Un écran BAS : le Résumé de ce corpus tient sur un téléphone entier, et ce qui ne défile pas ne prouve rien. */
await page.setViewportSize({ width: 390, height: 360 });
const scrollable = await page
  .waitForFunction(() => {
    const main = document.querySelector('main#contenu');
    return main.scrollHeight - main.clientHeight;
  }, null, { timeout: 5000 })
  .then((handle) => handle.jsonValue(), () => 0);
check(scrollable > 0, `le Résumé défile (${scrollable} px)`);
const summary = await costOfScrolling(0, 1);
check((summary.delta.ThreadScreen ?? 0) === 0, `en Résumé, défiler ne re-rend pas l'écran (${summary.delta.ThreadScreen ?? 0} rendu)`);

await browser.close();
served.close();
await rm(OUT, { recursive: true, force: true });

if (failures.length > 0) {
  console.error(`\n  ${failures.length} défaut(s) — le défilement du fil rend plus que ce qui entre à l'écran.\n`);
  process.exit(1);
}
console.log('\n  Le défilement du fil ne rend que ce qui entre à l’écran.\n');
