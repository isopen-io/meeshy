#!/usr/bin/env node
/**
 * LE FIL PRINCIPAL SUR LA PAGE D'UN UTILISATEUR (#25254) — un BANC, pas un gate.
 *
 * Sur le `dist` construit (source fixtures), dans Chromium, processeur ralenti
 * (`CPU_RATE`, 4 par défaut : l'ordre de grandeur d'un téléphone moyen face à
 * un portable), il mesure trois gestes :
 *
 *  1. OUVRIR `/u/kwame-mensah` depuis la liste, dans l'application (pas un
 *     rechargement : c'est le geste du lecteur qui touche un nom) ;
 *  2. passer à la face « Actions » ;
 *  3. revenir à la « Vitrine ».
 *
 * Pour chacun : le délai jusqu'à ce que le geste se VOIE, les longues images
 * (`long-animation-frame` > 50 ms) et leur temps bloquant (au-delà de 50 ms).
 * Un profil CPU (CDP) par geste ; ses temps propres sont agrégés par fonction
 * et ramenés aux SOURCES quand le `dist` porte ses cartes
 * (`bunx vite build --sourcemap`). `DUMP=<préfixe>` écrit les profils bruts
 * (`<préfixe>-<geste>-<passe>.cpuprofile`, lisibles dans les DevTools).
 *
 * Chiffres, matériel et commande : `.amsf/benchmarks/web-page-utilisateur-fil-principal.md`.
 *
 * AVANT / APRÈS SOUS LA MÊME CHARGE : `DISTS=dist-avant,dist-apres` sert plusieurs
 * constructions et les ALTERNE passe par passe, dans le même navigateur — une
 * machine partagée qui s'emballe pendant la mesure pèse alors sur les deux.
 *
 *   bunx vite build --sourcemap && RUNS=7 node scripts/measure-profile-main-thread.mjs
 *   RUNS=7 DISTS=dist-avant,dist-apres TOP=0 node scripts/measure-profile-main-thread.mjs
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { launchChromium } from './lib/browser.mjs';
import { startDistServer } from './lib/gate-server.mjs';

const APP = new URL('../', import.meta.url).pathname;
const DISTS = (process.env.DISTS ?? 'dist').split(',').map((name) => name.trim()).filter((name) => name !== '');
const RUNS = Number(process.env.RUNS ?? 5);
const CPU_RATE = Number(process.env.CPU_RATE ?? 4);
const TOP = Number(process.env.TOP ?? 25);
const HANDLE = process.env.HANDLE ?? 'kwame-mensah';

const servers = await Promise.all(
  DISTS.map(async (name) => ({ name, dir: join(APP, name, '/'), served: await startDistServer(join(APP, name, '/'), { serviceWorker: false }) })),
);
const browser = await launchChromium();

const RECORDER = () => {
  const record = { loafs: [] };
  window.__profileMainThread = record;
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        record.loafs.push({
          start: entry.startTime,
          duration: entry.duration,
          blocking: entry.blockingDuration ?? Math.max(0, entry.duration - 50),
          scripts: (entry.scripts ?? []).map((s) => `${s.invoker ?? ''} ${Math.round(s.duration)} ms`),
        });
      }
    }).observe({ type: 'long-animation-frame', buffered: true });
  } catch {
    record.unsupported = true;
  }
};

const settle = (page, ms) => page.waitForTimeout(ms);

/** La fenêtre observée après chaque geste : ses longues images y sont comptées. */
const WINDOW_MS = 1500;

/**
 * LA FENÊTRE SE FERME À L'HORLOGE DE LA PAGE, pas à un délai côté Node : le relevé couvre exactement `[début, fin]`
 * quelle que soit la charge de la machine (`fixed-delay-ratchet.test.ts`, #7176).
 */
const observeUntil = async (page, until) => {
  await page.waitForFunction((at) => performance.now() >= at, until, { polling: 50, timeout: WINDOW_MS * 10 });
  return until;
};

const gesture = async (page, act, visible) => {
  const start = await page.evaluate(() => performance.now());
  await act();
  await page.waitForSelector(visible, { state: 'visible', timeout: 15000 });
  const seen = await page.evaluate(
    () =>
      new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve(performance.now())));
      }),
  );
  const end = await observeUntil(page, seen + WINDOW_MS);
  const loafs = await page.evaluate(({ from, to }) => window.__profileMainThread.loafs.filter((l) => l.start >= from && l.start <= to), { from: start, to: end });
  return {
    visibleMs: Math.round(seen - start),
    longFrames: loafs.length,
    worstMs: Math.round(Math.max(0, ...loafs.map((l) => l.duration))),
    blockingMs: Math.round(loafs.reduce((sum, l) => sum + l.blocking, 0)),
    loafs,
  };
};

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const vlq = (segment) => {
  const values = [];
  let value = 0;
  let shift = 0;
  for (const char of segment) {
    const digit = B64.indexOf(char);
    value += (digit & 31) << shift;
    if (digit & 32) shift += 5;
    else {
      values.push(value & 1 ? -(value >>> 1) : value >>> 1);
      value = 0;
      shift = 0;
    }
  }
  return values;
};

/** Une carte décodée : par ligne générée, les segments [colonne, source, ligne, nom] (absolus), triés par colonne. */
const decodeMap = (raw) => {
  const state = [0, 0, 0, 0];
  const lines = raw.mappings.split(';').map((line) => {
    let column = 0;
    return line
      .split(',')
      .filter((segment) => segment !== '')
      .map((segment) => {
        const [dc, ds, dl, , dn] = vlq(segment);
        column += dc;
        if (ds === undefined) return null;
        state[0] += ds;
        state[1] += dl;
        if (dn !== undefined) state[3] += dn;
        return { column, source: raw.sources[state[0]], line: state[1] + 1, name: dn === undefined ? null : raw.names[state[3]] };
      })
      .filter((segment) => segment !== null);
  });
  return {
    originalPositionFor: ({ line, column }) => {
      const segments = lines[line - 1] ?? [];
      const hit = segments.filter((segment) => segment.column <= column).pop() ?? segments[0];
      return hit ?? { source: null, line: null, name: null };
    },
  };
};

const consumers = new Map();
const consumerFor = (server, url) => {
  if (consumers.has(url)) return consumers.get(url);
  const file = join(server.dir, new URL(url).pathname);
  const map = `${file}.map`;
  const consumer = existsSync(map) ? decodeMap(JSON.parse(readFileSync(map, 'utf8'))) : null;
  consumers.set(url, consumer);
  return consumer;
};

const frameName = (server, frame) => {
  if (!frame.url.startsWith(server.served.base)) return `${frame.functionName || '(anonyme)'} ${frame.url.split('/').pop() || '(natif)'}`;
  const consumer = consumerFor(server, frame.url);
  if (consumer === null) return `${frame.functionName || '(anonyme)'} ${frame.url.split('/').pop()}:${frame.lineNumber + 1}`;
  const original = consumer.originalPositionFor({ line: frame.lineNumber + 1, column: frame.columnNumber });
  const source = (original.source ?? '?').replace(/^.*?\/(src|node_modules)\//, '$1/');
  return `${frame.functionName || original.name || '(anonyme)'} ${source}:${original.line}`;
};

const selfTimes = (server, profile) => {
  const byId = new Map(profile.nodes.map((node) => [node.id, node]));
  const totals = new Map();
  const deltas = profile.timeDeltas;
  profile.samples.forEach((id, index) => {
    const node = byId.get(id);
    const key = frameName(server, node.callFrame);
    totals.set(key, (totals.get(key) ?? 0) + (deltas[index] ?? 0) / 1000);
  });
  return totals;
};

const runs = new Map(servers.map((server) => [server.name, []]));
const aggregates = new Map();

const pass = async (server, run) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  await page.addInitScript(RECORDER);
  const cdp = await context.newCDPSession(page);
  await page.goto(`${server.served.base}/`, { waitUntil: 'load' });
  await page.waitForLoadState('networkidle');
  await settle(page, 1500);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU_RATE });
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
  const profiled = async (name, act, visible) => {
    await cdp.send('Profiler.start');
    const measured = await gesture(page, act, visible);
    const { profile } = await cdp.send('Profiler.stop');
    if (process.env.DUMP !== undefined) writeFileSync(`${process.env.DUMP}-${server.name}-${name}-${run}.cpuprofile`, JSON.stringify(profile));
    const key = `${server.name} · ${name}`;
    const totals = aggregates.get(key) ?? new Map();
    for (const [frame, ms] of selfTimes(server, profile)) totals.set(frame, (totals.get(frame) ?? 0) + ms);
    aggregates.set(key, totals);
    return measured;
  };

  const open = await profiled(
    'open',
    () =>
      page.evaluate((handle) => {
        history.pushState(null, '', `/u/${handle}`);
        dispatchEvent(new PopStateEvent('popstate'));
      }, HANDLE),
    '[data-user-hero]',
  );
  const toActions = await profiled('actions', () => page.click('[data-profile-face-tab="actions"]'), '[data-profile-face="actions"]');
  const toVitrine = await profiled('vitrine', () => page.click('[data-profile-face-tab="vitrine"]'), '[data-profile-face="vitrine"]');
  await context.close();
  return { open, toActions, toVitrine };
};

for (let run = 0; run < RUNS; run += 1) {
  const order = run % 2 === 0 ? servers : [...servers].reverse();
  for (const server of order) runs.get(server.name)?.push(await pass(server, run));
}

const report = (list, label, pick) => {
  const all = list.map(pick);
  console.log(
    `  ${label.padEnd(18)} visible médiane ${median(all.map((g) => g.visibleMs))} ms · longues images ${median(all.map((g) => g.longFrames))} · pire ${median(all.map((g) => g.worstMs))} ms · bloquant ${median(all.map((g) => g.blockingMs))} ms   [${all.map((g) => g.visibleMs).join(', ')}]`,
  );
};

console.log(`\nPage d'un utilisateur — ${RUNS} passes par construction, alternées, processeur ÷${CPU_RATE}, 390 × 844, /u/${HANDLE}`);
for (const [name, list] of runs) {
  console.log(`\n  ${name}`);
  report(list, 'ouvrir le profil', (r) => r.open);
  report(list, 'face Actions', (r) => r.toActions);
  report(list, 'face Vitrine', (r) => r.toVitrine);
  const worst = list.flatMap((r) => [...r.open.loafs, ...r.toActions.loafs, ...r.toVitrine.loafs]).sort((a, b) => b.duration - a.duration)[0];
  if (worst !== undefined) console.log(`  pire longue image : ${Math.round(worst.duration)} ms — ${worst.scripts.slice(0, 4).join(' · ')}`);
}

for (const [name, totals] of TOP > 0 ? aggregates : []) {
  console.log(`\n  ${name} — temps propre moyen par passe (top ${TOP}) :`);
  const ranked = [...totals.entries()]
    .filter(([key]) => !/^\((idle|program|root)\)/.test(key))
    .sort((a, b) => b[1] - a[1])
    .slice(0, TOP);
  for (const [key, ms] of ranked) console.log(`  ${(ms / RUNS).toFixed(1).padStart(8)} ms  ${key}`);
}

await browser.close();
await Promise.all(servers.map((server) => server.served.close?.()));
process.exit(0);
