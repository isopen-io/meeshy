#!/usr/bin/env node
/**
 * ÉCRIRE NE PERD AUCUNE IMAGE, MÊME QUAND UN PAIR ÉCRIT AUSSI (#22414, suite de #19761 et #17367).
 *
 * La mesure, dans Chromium, sur le `dist` construit (source fixtures), à la taille d'un téléphone et le processeur
 * ralenti comme celui d'un téléphone moyen (`CPU_THROTTLE`, 4 par défaut, par CDP). Sur `/c/c-deploiement`, Amina
 * écrit : la source fixtures renvoie son `typing:start` toutes les trois secondes, comme la passerelle le fait pour
 * un pair qui tape. On attend que sa cellule paraisse, PUIS on écrit soi-même un texte qui passe à la ligne, pendant
 * plus de deux maintiens.
 *
 * Le profil du 2026-12-06 (avant ce gate) nommait trois coûts, chacun un rendu de TOUT l'écran du fil :
 *  · chaque maintien d'Amina remplaçait son entrée dans le magasin de frappe (`use-typists.ts`) ;
 *  · le passage à la ligne faisait grandir le composeur, et la réserve basse passait par un état de l'écran
 *    (`use-thread-insets.ts`) ;
 *  · chaque rangée y reconstruisait son formateur d'heure (`grouping.ts`, `time()`).
 *
 * Ce qui est mesuré :
 *  1. NON-VACUITÉ — la cellule d'Amina est là avant la première touche et pendant toute la frappe ; la fenêtre dure
 *     plus de deux maintiens ; le composeur a grandi (le texte est passé à la ligne) ; chaque caractère est arrivé.
 *  2. AUCUNE LONGUE IMAGE DUE AU SCRIPT PENDANT LA FRAPPE — aucune `long-animation-frame` (≥ 50 ms, Chromium) qui
 *     chevauche la fenêtre de frappe n'y passe `SCRIPT_BUDGET_MS` (30 ms) ou plus en script. Avant ce gate, chaque
 *     maintien d'Amina y passait 40 à 56 ms et chaque passage à la ligne 35 à 47 ms ; une touche en passe 5 à 16.
 *     Le seuil ne regarde que le SCRIPT : le recalcul de style et la peinture d'une longue image varient avec l'hôte
 *     (le passage à la ligne fait recalculer les styles du fil, environ 28 ms au processeur ×4 dans un conteneur sans
 *     GPU), et ils sont RAPPORTÉS.
 *
 * RAPPORTÉ sans faire échouer : les images perdues (`requestAnimationFrame`) pendant la frappe. Sur un agent
 * d'intégration sans GPU, la cadence varie avec l'hôte : `REQUIRE_CADENCE=1` l'exige quand même (aucune image perdue).
 *
 * 3. LE PASSAGE À LA LIGNE NE RECALCULE PAS LE STYLE DU FIL (#22488) — une seconde frappe, processeur libre, sous une
 *    trace `devtools.timeline` : aucun `UpdateLayoutTree` n'y recalcule plus de `RECALC_BUDGET` éléments. Les réserves
 *    basses du défileur (`--thread-pad-bottom`, `--thread-notice-bottom`, `--thread-scroll-button-bottom`) sont des
 *    variables héritées posées sur la racine de l'écran : sans barrière, leur changement recalculait chaque rangée
 *    (258 éléments mesurés le 2026-12-07 sur `dev` `57d3e4e79`). Un NOMBRE d'éléments, pas une durée : il ne varie
 *    pas avec l'hôte. La trace court sur une frappe À PART pour ne pas fausser la mesure des longues images.
 *
 * `DIST=<dossier>` mesure un autre build. `REPORT_ONLY=1` imprime sans échouer. `--self-test` prouve que le gate
 * VOIT un défaut : une touche sur dix bloque le fil principal 60 ms, et le témoin des longues images doit rougir.
 */
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { awaitCondition } from './lib/await-fact.mjs';
import { launchChromium } from './lib/browser.mjs';
import { startDistServer } from './lib/gate-server.mjs';
import { reportFailures } from './lib/ci-annotation.mjs';

const DIST = process.env.DIST ?? join(fileURLToPath(new URL('..', import.meta.url)), 'dist');
const REPORT_ONLY = process.env.REPORT_ONLY === '1';
const REQUIRE_CADENCE = process.env.REQUIRE_CADENCE === '1';
const CPU_THROTTLE = Number(process.env.CPU_THROTTLE ?? '4');
const SELF_TEST = process.argv.includes('--self-test');

const CONVERSATION = 'c-deploiement';
const FRAME_MS = 1000 / 60;
const KEY_DELAY_MS = 70;
const KEEPALIVE_MS = 3000;
const SCRIPT_BUDGET_MS = 30;
const RECALC_BUDGET = 60;
const WRAP_TEXT = ' et nous verrons ensemble la liste des étapes qui restent avant la mise en service';
const TEXT =
  'Bonjour Amina, je reviens vers toi pour la suite du déploiement de demain matin, on se retrouve à neuf heures devant la salle';

const served = await startDistServer(DIST, { serviceWorker: false });
const browser = await launchChromium();

const failures = [];
const expect = (ok, what) => {
  if (!ok) failures.push(what);
  console.log(`  ${ok ? 'ok   ' : 'ECHEC'} ${what}`);
  return ok;
};

/** Le relevé posé dans la page AVANT le premier script de l'app : images, longues images, présence de la cellule. */
const RECORDER = (selfTest) => {
  const record = { frames: [], loafs: [], cellMissing: 0 };
  window.__typingFrames = record;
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
          script: (entry.scripts ?? []).reduce((sum, s) => sum + s.duration, 0),
          scripts: (entry.scripts ?? []).map((s) => `${s.invoker ?? ''} ${Math.round(s.duration)} ms ${s.sourceURL ?? ''}`.trim()),
        });
      }
    }).observe({ type: 'long-animation-frame', buffered: true });
  } catch {
    record.loafUnsupported = true;
  }
  let inputs = 0;
  document.addEventListener(
    'input',
    (event) => {
      if (!(event.target instanceof HTMLTextAreaElement)) return;
      inputs += 1;
      if (document.querySelector('[data-typing-cell]') === null) record.cellMissing += 1;
      if (selfTest && window.__recalcPhase === true) {
        /* le défaut simulé : une variable héritée qui change sur la racine de l'écran à chaque touche */
        document.querySelector('.thread-root')?.style.setProperty('--typing-frames-self-test', `${inputs}px`);
      }
      if (selfTest && window.__recalcPhase !== true && inputs % 10 === 0) {
        const until = performance.now() + 60;
        while (performance.now() < until) {
          /* le défaut simulé : une touche qui bloque le fil principal */
        }
      }
    },
    true,
  );
};

const lostFrames = (frames, from, to) => {
  const inside = frames.filter((t) => t >= from && t <= to);
  const deltas = inside.slice(1).map((t, i) => t - inside[i]);
  return {
    lost: deltas.reduce((sum, d) => sum + Math.max(0, Math.round(d / FRAME_MS) - 1), 0),
    worst: Math.round(Math.max(0, ...deltas) * 10) / 10,
  };
};

/**
 * La seconde frappe, sous trace : le nombre d'éléments de chaque recalcul de style. Le processeur est libre — c'est
 * un compte, pas une durée — et le champ repart vide pour que le texte passe à la ligne de nouveau.
 *
 * Chaque attente est un FAIT (#7176) : le composeur revenu à une ligne avant la trace, puis grandi après la seconde
 * frappe. Sans passage à la ligne, la seconde attente expire et `grew` reste faux : le témoin de non-vacuité rougit.
 */
async function measureRecalc(page, cdp, field, singleLine) {
  const handle = await field.elementHandle();
  await field.fill('');
  await page.keyboard.type('Une seconde ligne', { delay: 5 });
  await awaitCondition(page, ([el, height]) => el.getBoundingClientRect().height <= height + 0.5, [handle, singleLine]);
  await page.evaluate(() => {
    window.__recalcPhase = true;
  });
  const threadElements = await page.evaluate(() => document.querySelector('.thread-root')?.querySelectorAll('*').length ?? 0);
  const events = [];
  const collect = (data) => events.push(...data.value);
  cdp.on('Tracing.dataCollected', collect);
  await cdp.send('Tracing.start', { categories: 'devtools.timeline', transferMode: 'ReportEvents' });
  const before = await field.evaluate((el) => el.getBoundingClientRect().height);
  await page.keyboard.type(WRAP_TEXT, { delay: 30 });
  await awaitCondition(page, ([el, height]) => el.getBoundingClientRect().height > height, [handle, before]);
  const after = await field.evaluate((el) => el.getBoundingClientRect().height);
  const complete = new Promise((resolve) => cdp.once('Tracing.tracingComplete', resolve));
  await cdp.send('Tracing.end');
  await complete;
  cdp.off('Tracing.dataCollected', collect);
  const counts = events
    .filter((event) => event.name === 'UpdateLayoutTree' && event.ph === 'X')
    .map((event) => Number(event.args?.elementCount ?? 0));
  return { threadElements, recalcs: counts.length, worst: Math.max(0, ...counts), grew: after > before, heights: [Math.round(before), Math.round(after)] };
}

try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, deviceScaleFactor: 1 });
  await context.addInitScript(RECORDER, SELF_TEST);
  const page = await context.newPage();
  await page.goto(`${served.base}/c/${CONVERSATION}`, { waitUntil: 'networkidle' });
  await page.waitForSelector('main li', { timeout: 20_000 });
  const cellShown = await page
    .waitForSelector('[data-typing-cell]', { timeout: KEEPALIVE_MS * 3 })
    .then(() => true)
    .catch(() => false);
  if (!expect(cellShown, "non-vacuité : la cellule d'Amina paraît avant la première touche")) throw new Error('cellule absente');

  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU_THROTTLE });
  console.log(`  processeur ralenti ×${CPU_THROTTLE}, 390 × 844`);

  const field = page.getByPlaceholder('Message…');
  await field.click();
  const heightBefore = await field.evaluate((el) => el.getBoundingClientRect().height);
  const from = await page.evaluate(() => performance.now());
  await page.keyboard.type(TEXT, { delay: KEY_DELAY_MS });
  const to = await page.evaluate(() => performance.now());
  const heightAfter = await field.evaluate((el) => el.getBoundingClientRect().height);
  const typed = await field.inputValue();
  const record = await page.evaluate(() => window.__typingFrames);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });

  expect(to - from > 2 * KEEPALIVE_MS, `la frappe dure plus de deux maintiens d'Amina (${Math.round(to - from)} ms)`);
  expect(record.cellMissing === 0, `la cellule d'Amina reste là pendant toute la frappe (${record.cellMissing} touche(s) sans elle)`);
  expect(heightAfter > heightBefore, `le texte passe à la ligne : le composeur grandit (${Math.round(heightBefore)} → ${Math.round(heightAfter)} px)`);
  expect(typed === TEXT, 'chaque caractère tapé arrive dans la zone de saisie');

  if (record.loafUnsupported) console.log('  note  long-animation-frame indisponible sur ce Chromium : seule la cadence est relevée');
  const describe = (list) => list.map((l) => `${Math.round(l.duration)} ms dont ${Math.round(l.script)} ms de script [${l.scripts.join(' | ')}]`).join(', ');
  const long = record.loafs.filter((l) => l.start < to && l.start + l.duration > from);
  const scripted = long.filter((l) => l.script >= SCRIPT_BUDGET_MS);
  expect(
    scripted.length === 0,
    `aucune longue image due au script (≥ ${SCRIPT_BUDGET_MS} ms) pendant la frappe${scripted.length === 0 ? '' : ` — ${describe(scripted)}`}`,
  );
  if (long.length > scripted.length) console.log(`  note  longues images de rendu seul : ${describe(long.filter((l) => l.script < SCRIPT_BUDGET_MS))}`);

  const cadence = lostFrames(record.frames, from, to);
  console.log(`  cadence  frappe de ${Math.round(to - from)} ms : ${cadence.lost} image(s) perdue(s), pire écart ${cadence.worst} ms`);
  if (REQUIRE_CADENCE) expect(cadence.lost === 0, 'la frappe ne perd aucune image');

  const recalc = await measureRecalc(page, cdp, field, heightBefore);
  console.log(`  style  ${recalc.threadElements} éléments dans l'écran du fil ; ${recalc.recalcs} recalcul(s) pendant la frappe, au plus ${recalc.worst} éléments`);
  expect(recalc.grew, `non-vacuité : la seconde frappe passe à la ligne (${recalc.heights.join(' → ')} px)`);
  expect(recalc.threadElements > RECALC_BUDGET * 2, `non-vacuité : le fil compte bien plus d'éléments que le budget (${recalc.threadElements})`);
  expect(
    recalc.worst <= RECALC_BUDGET,
    `le passage à la ligne ne recalcule pas le style du fil : au plus ${RECALC_BUDGET} éléments par recalcul (${recalc.worst})`,
  );
  await context.close();
} catch (error) {
  failures.push(`le gate s'est arrêté : ${error instanceof Error ? error.message : String(error)}`);
} finally {
  await browser.close();
  await served.close();
}

if (SELF_TEST) {
  const caught = failures.some((f) => f.includes('longue image due au script')) && failures.some((f) => f.includes('ne recalcule pas le style du fil'));
  console.log(
    caught
      ? '\n  check-typing-frames --self-test : vert — le gate voit la touche qui bloque le fil principal et la variable qui recalcule tout le fil.'
      : '\n  check-typing-frames --self-test : ROUGE — un défaut simulé est passé inaperçu.',
  );
  process.exit(caught ? 0 : 1);
}

if (failures.length > 0) {
  console.error(`\n  check-typing-frames : ${failures.length} échec(s)`);
  reportFailures({ gate: 'check-typing-frames', failures, bullet: '-' });
  if (!REPORT_ONLY) process.exit(1);
} else {
  console.log("\n  check-typing-frames : vert — on écrit sans longue image pendant qu'un pair écrit, et le texte passe à la ligne.");
}
