#!/usr/bin/env node
/**
 * LA PASTILLE DE L'ACTE NE COÛTE AUCUNE IMAGE À LA FRAPPE (#19761, critère de #17367).
 *
 * La mesure, dans Chromium, sur le `dist` construit (source fixtures), à la taille d'un téléphone et le processeur
 * ralenti comme celui d'un téléphone moyen (`CPU_THROTTLE`, 4 par défaut, par CDP). Le gate arme
 * `meeshy.fixtures.actAdvance` (`src/lib/api/game-fixture-act-advance.ts`) : chaque envoi fait avancer le premier acte
 * inachevé, puis la progression se relit comme sur `game:missions-updated`. La pastille paraît donc PENDANT qu'on
 * continue d'écrire, ce qui est le cas réel.
 *
 * Le geste : écrire, envoyer par Entrée, et continuer d'écrire sans pause pendant que la pastille entre, reste et
 * s'efface. Ce qui est mesuré :
 *
 *  1. NON-VACUITÉ — la pastille paraît une fois, `role="status"`, avec « 2 sur 3 » (sinon rien n'est mesuré, et le
 *     gate le dit).
 *  2. AUCUNE LONGUE IMAGE PENDANT SON ENTRÉE — aucune `long-animation-frame` (≥ 50 ms, Chromium) ne chevauche la
 *     fenêtre qui va de l'image d'avant son montage à la fin de son animation d'entrée (220 ms) plus une image.
 *  3. LA FRAPPE NE LA TOUCHE PAS — pendant qu'elle est affichée, aucune mutation de son sous-arbre : la frappe ne la
 *     re-peint pas et le lecteur d'écran ne la relit pas.
 *  4. ELLE NE VOLE PAS LA SAISIE — le focus reste dans la zone de saisie, et chaque caractère tapé pendant qu'elle est
 *     là y arrive.
 *  5. ELLE N'EST ANNONCÉE QU'UNE FOIS — une seule région `role="status"` de l'acte est insérée pour l'envoi.
 *
 * RAPPORTÉ sans faire échouer : les écarts entre images (`requestAnimationFrame`) au-delà de 16,7 ms dans la fenêtre
 * d'entrée, comparés à une fenêtre de même durée pendant la frappe seule, avant l'envoi. Sur un agent d'intégration
 * sans GPU, la cadence d'images varie avec l'hôte : `REQUIRE_CADENCE=1` exige quand même que la fenêtre de la pastille
 * ne perde pas plus d'images que la frappe seule.
 *
 * `DIST=<dossier>` mesure un autre build. `REPORT_ONLY=1` imprime sans échouer. `--self-test` prouve que le gate
 * VOIT un défaut : il bloque le fil principal 120 ms au montage de la pastille et ré-écrit son texte pendant qu'elle est
 * là, puis exige que les deux témoins concernés rougissent (un gate qui ne peut pas tomber ne prouve rien).
 */
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { launchChromium } from './lib/browser.mjs';
import { startDistServer } from './lib/gate-server.mjs';
import { reportFailures } from './lib/ci-annotation.mjs';

const DIST = process.env.DIST ?? join(fileURLToPath(new URL('..', import.meta.url)), 'dist');
const REPORT_ONLY = process.env.REPORT_ONLY === '1';
const REQUIRE_CADENCE = process.env.REQUIRE_CADENCE === '1';
const CPU_THROTTLE = Number(process.env.CPU_THROTTLE ?? '4');
const SELF_TEST = process.argv.includes('--self-test');

const CONVERSATION = 'c-deploiement';
const FLAG = 'meeshy.fixtures.actAdvance';
const FRAME_MS = 1000 / 60;
const ENTRY_MS = 220;
const KEY_DELAY_MS = 70;
const BEFORE_SEND = 'Bonjour, je reviens vers toi ';
const DURING_PILL = 'pour la suite du déploiement de demain matin, on se retrouve à neuf heures';

const served = await startDistServer(DIST, { serviceWorker: false });
const browser = await launchChromium();

const failures = [];
const expect = (ok, what) => {
  if (!ok) failures.push(what);
  console.log(`  ${ok ? 'ok   ' : 'ECHEC'} ${what}`);
  return ok;
};

/** Le relevé posé dans la page AVANT le premier script de l'app : images, longues images, vie de la pastille. */
const RECORDER = (selfTest) => {
  const record = { frames: [], loafs: [], inserted: [], removed: [], pillMutations: 0, focusLost: [] };
  window.__actPill = record;
  const tick = (now) => {
    record.frames.push(now);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        record.loafs.push({
          start: entry.startTime,
          duration: entry.duration,
          scripts: (entry.scripts ?? []).map((s) => `${s.invoker ?? ''} ${s.sourceURL ?? ''}`.trim()),
        });
      }
    }).observe({ type: 'long-animation-frame', buffered: true });
  } catch {
    record.loafUnsupported = true;
  }
  const pillOf = (node) => (node instanceof Element ? (node.matches('[data-act-advance]') ? node : node.querySelector('[data-act-advance]')) : null);
  let watched = null;
  const inner = new MutationObserver((list) => {
    record.pillMutations += list.length;
  });
  new MutationObserver((list) => {
    for (const mutation of list) {
      for (const node of mutation.addedNodes) {
        const pill = pillOf(node);
        if (pill === null) continue;
        /* Depuis #25339, l'acte se dit DANS la pastille de synchronisation : la région `role="status"` est la sienne. */
        const region = pill.closest('[role="status"]');
        record.inserted.push({ at: performance.now(), role: region === null ? pill.getAttribute('role') : 'status', text: pill.textContent ?? '' });
        watched = pill;
        inner.observe(pill, { subtree: true, childList: true, characterData: true, attributes: true });
        if (selfTest) {
          const until = performance.now() + 120;
          while (performance.now() < until) {
            /* le défaut simulé : une pastille qui bloque le fil principal à son montage */
          }
          setTimeout(() => pill.setAttribute('data-self-test', 'repeint'), 300);
        }
      }
      for (const node of mutation.removedNodes) {
        if (pillOf(node) !== null || node === watched) record.removed.push(performance.now());
      }
    }
  }).observe(document, { subtree: true, childList: true });
  document.addEventListener(
    'focusout',
    (event) => {
      if (event.target instanceof HTMLTextAreaElement && watched !== null && watched.isConnected) record.focusLost.push(performance.now());
    },
    true,
  );
};

const gaps = (frames, from, to) => {
  const inside = frames.filter((t) => t >= from && t <= to);
  return inside.slice(1).map((t, i) => t - inside[i]);
};
const lostFrames = (deltas) => deltas.reduce((sum, d) => sum + Math.max(0, Math.round(d / FRAME_MS) - 1), 0);

try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, deviceScaleFactor: 1 });
  await context.addInitScript((flag) => {
    try {
      localStorage.setItem(flag, '1');
    } catch {
      /* navigation privée : le gate le dira par la non-vacuité. */
    }
  }, FLAG);
  await context.addInitScript(RECORDER, SELF_TEST);
  const page = await context.newPage();
  await page.goto(`${served.base}/c/${CONVERSATION}`, { waitUntil: 'networkidle' });
  await page.waitForSelector('main li', { timeout: 20_000 });

  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU_THROTTLE });
  console.log(`  processeur ralenti ×${CPU_THROTTLE}, 390 × 844`);

  const field = page.getByPlaceholder('Message…');
  await field.click();
  const typingFrom = await page.evaluate(() => performance.now());
  await page.keyboard.type(BEFORE_SEND, { delay: KEY_DELAY_MS });
  const typingTo = await page.evaluate(() => performance.now());
  await page.keyboard.press('Enter');
  await page.keyboard.type(DURING_PILL, { delay: KEY_DELAY_MS });
  /* Elle s'efface d'elle-même (2,6 s) : on attend ce FAIT, borné, plutôt qu'un délai. */
  await page.waitForFunction(() => window.__actPill.removed.length > 0, null, { timeout: 10_000 }).catch(() => undefined);

  const record = await page.evaluate(() => window.__actPill);
  const typed = await field.inputValue();
  const focused = await page.evaluate(() => document.activeElement instanceof HTMLTextAreaElement);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });

  const shown = record.inserted[0];
  if (!expect(shown !== undefined, "non-vacuité : la pastille de l'acte paraît après l'envoi, pendant la frappe")) throw new Error('pastille absente');
  expect(shown.role === 'status' && /2/.test(shown.text) && /3/.test(shown.text), `elle se lit comme un statut, « ${shown.text} »`);
  expect(record.inserted.length === 1, `elle n'est annoncée qu'une fois pour l'envoi (${record.inserted.length} insertion(s))`);

  const from = shown.at - FRAME_MS;
  const to = shown.at + ENTRY_MS + FRAME_MS;
  if (record.loafUnsupported) console.log('  note  long-animation-frame indisponible sur ce Chromium : seule la cadence est relevée');
  const long = record.loafs.filter((l) => l.start < to && l.start + l.duration > from);
  expect(
    long.length === 0,
    `aucune longue image (≥ 50 ms) pendant son entrée${long.length === 0 ? '' : ` — ${long.map((l) => `${Math.round(l.duration)} ms [${l.scripts.join(' | ')}]`).join(', ')}`}`,
  );
  expect(record.pillMutations === 0, `la frappe ne la re-peint pas (${record.pillMutations} mutation(s) de son sous-arbre pendant qu'elle est là)`);
  expect(record.focusLost.length === 0 && focused, 'le focus reste dans la zone de saisie pendant qu\'elle paraît');
  expect(typed.endsWith(DURING_PILL), 'chaque caractère tapé pendant qu\'elle est là arrive dans la zone de saisie');

  const pillGaps = gaps(record.frames, from, to);
  const baseFrom = Math.max(typingFrom, typingTo - (to - from));
  const typingGaps = gaps(record.frames, baseFrom, typingTo);
  const pillLost = lostFrames(pillGaps);
  const typingLost = lostFrames(typingGaps);
  const worst = (list) => Math.round(Math.max(0, ...list) * 10) / 10;
  console.log(
    `  cadence  entrée de la pastille : ${pillLost} image(s) perdue(s), pire écart ${worst(pillGaps)} ms · frappe seule : ${typingLost} image(s) perdue(s), pire écart ${worst(typingGaps)} ms`,
  );
  if (REQUIRE_CADENCE) expect(pillLost <= typingLost, "l'entrée de la pastille ne perd pas plus d'images que la frappe seule");
  await context.close();
} catch (error) {
  failures.push(`le gate s'est arrêté : ${error instanceof Error ? error.message : String(error)}`);
} finally {
  await browser.close();
  await served.close();
}

if (SELF_TEST) {
  const caught = ['longue image', 're-peint'].every((needle) => failures.some((f) => f.includes(needle)));
  console.log(caught ? '\n  check-act-pill-frames --self-test : vert — le gate voit la longue image et le re-peint simulés.' : '\n  check-act-pill-frames --self-test : ROUGE — un défaut simulé est passé inaperçu.');
  process.exit(caught ? 0 : 1);
}

if (failures.length > 0) {
  console.error(`\n  check-act-pill-frames : ${failures.length} échec(s)`);
  reportFailures({ gate: 'check-act-pill-frames', failures, bullet: '-' });
  if (!REPORT_ONLY) process.exit(1);
} else {
  console.log("\n  check-act-pill-frames : vert — la pastille de l'acte entre sans longue image, sans voler la saisie, annoncée une fois.");
}
