#!/usr/bin/env node
/**
 * LES SOUS-TITRES TRADUITS D'UN APPEL MARCHENT DANS LES DEUX SENS (#8048).
 *
 * Les témoins `bun test` prouvent les LOIS (journal, modes, segment émis,
 * canal) avec des doublures. Aucun ne prouve que ce que le pair DIT s'affiche
 * traduit sur l'écran d'appel, que ce que le lecteur dit PART vers la
 * passerelle sous la forme que son schéma zod accepte, ni que la transcription
 * gravée se relit dans la bulle du fil. Ce gate le mesure dans un navigateur
 * réel, sur le `dist` construit (source fixtures), avec le PAIR qui décroche
 * (`fixtures-call-peer.ts`, une vraie `RTCPeerConnection` dans la page) :
 *
 *  1. un appel se connecte ; le pair ouvre ses sous-titres
 *     (`call:transcription-active`) : le bouton CC — rangé derrière le (…) de
 *     la pilule (#8391) — l'annonce (« votre
 *     interlocuteur les lit déjà »), fait 44 × 44, et la voix du lecteur est
 *     transcrite AVANT qu'il ouvre ses propres sous-titres (la parité iOS :
 *     on transcrit dès qu'un pair lit) ;
 *  2. le pair parle (`call:translated-segment`) ; un toucher sur CC : le mode
 *     TRADUIT affiche la traduction, dans une région `aria-live` polie ; un
 *     second : le mode ORIGINAL rend ce qui a été dit ; un troisième : plus
 *     rien ; `call:transcription-active` part à chaque bascule on/off ;
 *  3. le lecteur parle (une `SpeechRecognition` SIMULÉE — la seule part simulée
 *     du gate, un micro ne dicte rien dans un Chromium sans tête) : un
 *     brouillon puis un final. Le final seul part en `call:transcription-segment`,
 *     sous la forme exacte du schéma de la passerelle (texte, locuteur, langue
 *     du Prisme, bornes, confiance ∈ [0, 1]) ; brouillon et final partent sur
 *     le canal de données `transcription` (`transcript-entry`) ;
 *  4. « Journal » (#8579), dans la rangée « L'appel » (44 × 44), ouvre À LA
 *     PLACE des rangées tout ce qui a été dit, dans l'ordre : la phrase
 *     servie, son original SEULEMENT sous la phrase touchée (#17340) et l'heure
 *     dans l'appel à droite de sa ligne (#17517) ; le bandeau se retire le temps de le
 *     lire. Le journal SURVIT aux sous-titres coupés et à l'appel réduit ;
 *  5. au raccroché, `bye` part sur le canal et `call:analytics` dit
 *     `transcriptionUsed: true` ;
 *  6. dans le fil, la bulle de l'appel terminé déplie sa transcription gravée
 *     (`GET /calls/:callId/transcript`) : la ligne du pair traduite par le
 *     Prisme du lecteur, la sienne telle quelle, l'original quand aucune
 *     traduction ne sert — puis « Voir l'original » ;
 *     La fiche d'un appel fini (`/call/:callId`) la relit aussi ; celle d'un
 *     appel manqué n'en a pas (#8579) ;
 *  7. SANS reconnaissance vocale (Firefox, la coque Android) : l'écran le dit,
 *     les sous-titres du pair arrivent quand même, rien ne part ;
 *  8. aucune erreur de page.
 *
 * `CAPTURE_DIR=<dossier>` écrit les captures de recette.
 */
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

import { allumeLaTraductionAutomatique } from './lib/auto-translation.mjs';
import { launchChromium } from './lib/browser.mjs';
import { startDistServer } from './lib/gate-server.mjs';
import { auRepos } from './lib/reach-at-rest.mjs';

const DIST = new URL('../dist/', import.meta.url).pathname;
const served = await startDistServer(DIST, { serviceWorker: false });
const BASE = served.base;

const CAPTURE_DIR = process.env.CAPTURE_DIR ?? null;
if (CAPTURE_DIR !== null) await mkdir(CAPTURE_DIR, { recursive: true });

const failures = [];
const check = (ok, what) => {
  if (ok) console.log(`  ok    ${what}`);
  else failures.push(what);
};

const TAP_FLOOR = 44;
const CC = '[data-call-captions]';
const PEER_SAID = 'Hello, can you hear me?';
const PEER_TRANSLATED = 'Bonjour, tu m’entends ?';

const capture = async (page, name) => {
  if (CAPTURE_DIR !== null) await page.screenshot({ path: join(CAPTURE_DIR, `${name}.png`) });
};

const appears = (page, selector, timeout = 8000, state = 'visible') => page.waitForSelector(selector, { timeout, state }).then(() => true, () => false);
const vanishes = (page, selector, timeout = 8000) => page.waitForSelector(selector, { state: 'detached', timeout }).then(() => true, () => false);
const until = async (probe, timeout = 8000) => {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await probe()) return true;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return false;
};

/* Le pair est armé ; la reconnaissance vocale est une doublure que le gate fait parler. */
const ARM_PEER_AND_SPEECH = (withSpeech) => {
  localStorage.setItem('meeshy.fixtures.callPeer', '1');
  /* #25691 — l'accord de transcrire MA voix est retenu par le lecteur (D-270), plus lu du micro : le gate le pose, le lecteur de fixture est `u-viewer`. */
  if (withSpeech) localStorage.setItem('meeshy.call.transcription-consent.u-viewer', '1');
  window.__gateSpeech = { started: 0, aborted: 0, langs: [], current: null };
  if (!withSpeech) {
    Object.defineProperty(window, 'SpeechRecognition', { value: undefined, configurable: true });
    Object.defineProperty(window, 'webkitSpeechRecognition', { value: undefined, configurable: true });
    return;
  }
  class GateRecognition {
    constructor() {
      this.lang = '';
      this.continuous = false;
      this.interimResults = false;
      this.onresult = null;
      this.onerror = null;
      this.onend = null;
    }
    start() {
      window.__gateSpeech.started += 1;
      window.__gateSpeech.langs.push(this.lang);
      window.__gateSpeech.current = this;
    }
    abort() {
      window.__gateSpeech.aborted += 1;
      if (window.__gateSpeech.current === this) window.__gateSpeech.current = null;
    }
    stop() {
      this.abort();
    }
  }
  Object.defineProperty(window, 'SpeechRecognition', { value: GateRecognition, configurable: true });
  Object.defineProperty(window, 'webkitSpeechRecognition', { value: GateRecognition, configurable: true });
  window.__gateSay = (transcript, isFinal) => {
    const recognition = window.__gateSpeech.current;
    if (recognition === null || typeof recognition.onresult !== 'function') return false;
    const result = Object.assign([{ transcript, confidence: 0.87 }], { isFinal });
    recognition.onresult({ resultIndex: 0, results: [result] });
    return true;
  };
};

const peer = (page, fn, arg) => page.evaluate(([name, value]) => window.__meeshyFixtureCallPeer?.[name]?.(value), [fn, arg]);
const peerTranscripts = (page, event) => page.evaluate((name) => (window.__meeshyFixtureCallPeer?.transcripts ?? []).filter((entry) => entry.event === name).map((entry) => entry.payload), event);
const peerChannel = (page) =>
  page.evaluate(() =>
    (window.__meeshyFixtureCallPeer?.channelMessages ?? []).map((raw) => {
      try {
        return JSON.parse(raw);
      } catch {
        return null;
      }
    }),
  );
const peerReports = (page, event) => page.evaluate((name) => (window.__meeshyFixtureCallPeer?.reports ?? []).filter((report) => report.event === name).map((report) => report.payload), event);
const lineTexts = (page) => page.$$eval('[data-call-caption]', (lines) => lines.map((line) => line.textContent ?? ''));
const tapSize = async (locator) => {
  const box = await locator.boundingBox();
  return { ok: box !== null && box.width >= TAP_FLOOR && box.height >= TAP_FLOOR, size: box && [Math.round(box.width), Math.round(box.height)] };
};

/** La bascule « Voir l'original » refond ses lignes (`useTranscriptSwapFade`) : la capture attend que ce fondu soit FINI, jamais un délai. */
const swapSettled = (page) => page.waitForFunction(() => [...document.querySelectorAll('[data-call-transcript-swap]')].every((line) => line.getAnimations().every((animation) => animation.playState !== 'running')), undefined, { timeout: 3000 }).then(() => true, () => false);
/** Les rails glissent (300 ms) : on mesure et on touche posés, jamais en route (#17327). */
const railsSettled = (page) => auRepos(page, { selecteur: '[data-call-screen]' });

/**
 * Les actions vivent derrière le (…) de la pilule (#8391), qui les déplie.
 * En vidéo, aucune attente n'efface les commandes (#8988) : seul un toucher
 * sur la scène les range — jamais les sous-titres.
 */
const openActions = async (page) => {
  await appears(page, '[data-call-chrome="shown"]');
  const more = page.locator('[data-call-more]');
  if ((await more.getAttribute('aria-expanded')) !== 'true') await more.click();
  await appears(page, '[data-call-rails="shown"], [data-call-actions]');
  await railsSettled(page);
};

/**
 * (…) ouvert GARDE les sous-titres (#24206) ; refermer les actions les laisse seuls au-dessus de la rangée de base.
 */
const closeActions = async (page) => {
  const more = page.locator('[data-call-more]');
  if ((await more.getAttribute('aria-expanded')) === 'true') await more.click();
  await appears(page, '[data-call-controls]');
  await page.waitForFunction(() => document.querySelector('[data-call-screen]')?.getAttribute('data-call-layer') === 'idle', undefined, { timeout: 3000 }).catch(() => undefined);
};

const startConnectedCall = async (page) => {
  await page.goto(`${BASE}/chats`, { waitUntil: 'load' });
  await page.waitForSelector('[data-row] a');
  const first = await page.$eval('[data-row]', (el) => el.getAttribute('data-row'));
  await page.click(`[data-row="${first}"] a`);
  await page.waitForURL(`**/c/${first}`);
  await page.click('[data-thread-call="menu"]');
  await page.getByRole('menuitem', { name: 'Appel vidéo' }).click();
  return appears(page, '[data-call-screen="connected"]', 15_000);
};

/** La forme que `callTranscriptionSegmentSchema` (passerelle) accepte, relue ici champ par champ. */
const segmentProblems = (payload, callId) => {
  const segment = payload?.segment ?? {};
  const problems = [];
  if (payload?.callId !== callId) problems.push(`callId ${payload?.callId}`);
  if (typeof segment.text !== 'string' || segment.text.length < 1 || segment.text.length > 5000) problems.push('text');
  if (typeof segment.speakerId !== 'string' || segment.speakerId === '') problems.push('speakerId');
  if (!Number.isInteger(segment.startMs) || !Number.isInteger(segment.endMs) || segment.startMs < 0 || segment.startMs > segment.endMs) problems.push(`bornes ${segment.startMs}..${segment.endMs}`);
  if (typeof segment.isFinal !== 'boolean') problems.push('isFinal');
  if (typeof segment.confidence !== 'number' || segment.confidence < 0 || segment.confidence > 1) problems.push('confidence');
  if (typeof segment.language !== 'string' || segment.language.length < 2 || segment.language.length > 10) problems.push('language');
  if (segment.id !== undefined && (typeof segment.id !== 'string' || segment.id.length > 64)) problems.push('id');
  return problems;
};

const browser = await launchChromium({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
try {
  for (const [width, height, withSpeech] of [
    [390, 844, true],
    [320, 568, false],
  ]) {
    const label = `${width}×${height}${withSpeech ? '' : ' sans reconnaissance vocale'}`;
    const context = await browser.newContext({ viewport: { width, height }, locale: 'fr-FR', colorScheme: process.env.CAPTURE_SCHEME === 'dark' ? 'dark' : 'light', permissions: ['camera', 'microphone'] });
    await context.addInitScript(ARM_PEER_AND_SPEECH, withSpeech);
    await allumeLaTraductionAutomatique(context, BASE);
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));

    try {
      // ------------------------------------------------ 1. le pair ouvre ses sous-titres
      check(await startConnectedCall(page), `${label} : l'appel se connecte au pair`);
      await openActions(page);
      check(await appears(page, CC), `${label} : le bouton des sous-titres est sur l'écran d'appel connecté`);
      const cc = page.locator(CC);
      const ccSize = await tapSize(cc);
      check(ccSize.ok, `${label} : le bouton CC fait au moins ${TAP_FLOOR} (${JSON.stringify(ccSize.size)})`);
      const callId = await page.evaluate(() => window.__meeshyFixtureCallPeer?.callId() ?? null);
      check(typeof callId === 'string' && callId !== '', `${label} : le pair a rejoint l'appel (${callId})`);
      await peer(page, 'transcribing', true);
      check(
        await until(async () => (await cc.getAttribute('aria-label')) === 'Afficher les sous-titres — votre interlocuteur les lit déjà'),
        `${label} : le pair lit ses sous-titres — le bouton l'annonce (« ${await cc.getAttribute('aria-label')} »)`,
      );
      if (withSpeech) {
        check(await until(() => page.evaluate(() => window.__gateSpeech.current !== null)), `${label} : un pair lit — la voix du lecteur est transcrite avant qu'il ouvre ses sous-titres`);
        const langs = await page.evaluate(() => window.__gateSpeech.langs);
        check(langs[0] === 'fr', `${label} : la reconnaissance écoute dans la langue du Prisme du lecteur (${JSON.stringify(langs)})`);
      }

      // ------------------------------------------------ 2. le pair parle, trois modes
      await peer(page, 'speak', { id: 'n-1', text: PEER_SAID, translatedText: PEER_TRANSLATED });
      await openActions(page);
      await cc.click();
      check(await appears(page, '[data-call-control-pill] [data-call-captions-panel="translated"]'), `${label} : (…) ouvert, la zone des sous-titres paraît aussitôt, sans second toucher (#24206)`);
      await railsSettled(page);
      const covered = await page.evaluate(() => {
        const zone = document.querySelector('[data-call-control-pill] [data-call-captions-panel]')?.getBoundingClientRect();
        return [...document.querySelectorAll('[data-call-rail]')].map((rail) => rail.getBoundingClientRect()).filter((rail) => zone !== undefined && rail.left < zone.right && rail.right > zone.left && rail.top < zone.bottom && rail.bottom > zone.top).map((rail) => [Math.round(rail.left), Math.round(rail.bottom), Math.round(zone.top)]);
      });
      check(covered.length === 0, `${label} : (…) ouvert, aucun rail ne recouvre les sous-titres (${JSON.stringify(covered)})`);
      await capture(page, `menu-ouvert-${width}x${height}`);
      await closeActions(page);
      check(await appears(page, '[data-call-control-pill] [data-call-captions-panel="translated"]'), `${label} : un toucher ouvre les sous-titres TRADUITS, DANS la pilule`);
      check(await until(async () => (await lineTexts(page)).some((line) => line.includes(PEER_TRANSLATED))), `${label} : la parole du pair s'affiche TRADUITE (${JSON.stringify(await lineTexts(page))})`);
      check((await page.$('[data-call-caption-lines][aria-live="polite"]')) !== null, `${label} : les sous-titres sont une région aria-live POLIE`);
      check((await page.$eval('[data-call-caption="peer"] [dir="auto"]', (el) => el.getAttribute('dir')).catch(() => null)) === 'auto', `${label} : le texte d'une ligne porte dir="auto" (RTL)`);
      await capture(page, `traduits-${width}x${height}`);
      await openActions(page);
      await cc.click();
      await closeActions(page);
      check(await appears(page, '[data-call-captions-panel="original"]'), `${label} : un second toucher passe en langue d'ORIGINE`);
      check(await until(async () => (await lineTexts(page)).some((line) => line.includes(PEER_SAID))), `${label} : le mode original rend ce qui a été dit (${JSON.stringify(await lineTexts(page))})`);
      await openActions(page);
      await cc.click();
      await closeActions(page);
      check(await vanishes(page, '[data-call-captions-panel]'), `${label} : un troisième toucher les masque`);
      await openActions(page);
      await cc.click();
      await closeActions(page);
      check(await appears(page, '[data-call-captions-panel="translated"]'), `${label} : un quatrième les rouvre, traduits`);
      const actives = (await peerTranscripts(page, 'call:transcription-active')).filter((payload) => payload?.callId === callId).map((payload) => payload.active);
      check(JSON.stringify(actives) === JSON.stringify([true, false, true]), `${label} : call:transcription-active part à chaque bascule on/off (${JSON.stringify(actives)})`);

      if (withSpeech) {
        // ------------------------------------------------ 3. le lecteur parle
        const said = await page.evaluate(() => window.__gateSay('Oui je', false) && window.__gateSay('Oui je t’entends très bien', true));
        check(said, `${label} : la reconnaissance simulée rend un brouillon puis un final`);
        check(await until(async () => (await peerTranscripts(page, 'call:transcription-segment')).length > 0), `${label} : un call:transcription-segment part vers la passerelle`);
        const segments = await peerTranscripts(page, 'call:transcription-segment');
        check(segments.length === 1 && segments[0]?.segment?.isFinal === true, `${label} : seul le FINAL part au socket, jamais le brouillon (${segments.length})`);
        const problems = segmentProblems(segments[0], callId);
        check(problems.length === 0, `${label} : le segment a la forme du schéma de la passerelle (${JSON.stringify(problems)})`);
        check(segments[0]?.segment?.text === 'Oui je t’entends très bien' && segments[0]?.segment?.language === 'fr' && segments[0]?.segment?.confidence === 0.87, `${label} : texte, langue et confiance sont ceux dits (${JSON.stringify(segments[0]?.segment)})`);
        check(await until(async () => (await peerChannel(page)).filter((message) => message?.type === 'transcript-entry').length >= 2), `${label} : brouillon et final partent sur le canal de données « transcription »`);
        const entries = (await peerChannel(page)).filter((message) => message?.type === 'transcript-entry').map((message) => message.entry);
        check(entries.at(-1)?.isFinal === true && entries.at(-1)?.text === 'Oui je t’entends très bien' && entries.at(-1)?.callId === callId && entries.at(-1)?.speakerId === segments[0]?.segment?.speakerId, `${label} : l'entrée du canal a la forme iOS (${JSON.stringify(entries.at(-1))})`);
        check(await appears(page, '[data-call-caption="mine"]'), `${label} : la parole du lecteur s'affiche dans ses sous-titres`);
        check(await appears(page, '[data-call-captions-note="listening"]'), `${label} : l'écran dit que la voix est transcrite`);
      } else {
        check(await appears(page, '[data-call-captions-note="unsupported"]'), `${label} : sans reconnaissance vocale, l'écran le dit`);
        check((await peerTranscripts(page, 'call:transcription-segment')).length === 0, `${label} : sans reconnaissance vocale, rien ne part`);
      }

      // ------------------------------------------------ 4. le journal (#8579)
      const expected = withSpeech ? ['peer', 'mine'] : ['peer'];
      const journalEntries = () => page.$$eval('[data-call-journal-entry]', (items) => items.map((item) => item.getAttribute('data-call-journal-entry')));
      /* #19670 : le journal n'est plus une action du (…) — sa seule porte est « Journal » au pied des sous-titres allumés. */
      const openJournal = async () => {
        await closeActions(page);
        await page.click('[data-call-control-pill] [data-call-captions-journal]');
        return appears(page, '[data-call-journal-panel]');
      };
      await openActions(page);
      check((await page.$('[data-call-control="journal"]')) === null, `${label} : le rail « L'appel » ne porte pas « Journal »`);
      const callRow = await page.$$eval('[data-call-rail="call"] button', (buttons) => buttons.map((button) => button.getAttribute('data-call-control') ?? (button.hasAttribute('data-call-captions') ? 'captions' : button.hasAttribute('data-call-record') ? 'record' : '')));
      check(JSON.stringify(callRow.filter((key) => key !== 'pip').slice(0, 4)) === JSON.stringify(['captions', 'record', 'invite', 'react']), `${label} : « L'appel » : Sous-titres, Enregistrer, Ajouter, Réagir (${callRow.join(' · ')})`);
      await openJournal();
      check(await appears(page, '[data-call-journal-panel]'), `${label} : « Journal » ouvre le journal`);
      check(await page.waitForFunction(() => document.querySelector('[data-call-row], [data-call-rail]') === null, undefined, { timeout: 3000 }).then(() => true, () => false), `${label} : le journal ne sort aucun rail`);
      check(await vanishes(page, '[data-call-captions-panel]'), `${label} : le bandeau des sous-titres se retire le temps de lire le journal`);
      check(JSON.stringify(await journalEntries()) === JSON.stringify(expected), `${label} : le journal porte les voix dans l'ordre (${JSON.stringify(await journalEntries())})`);
      const peerOf = () =>
        page.$eval('[data-call-journal-entry="peer"]', (entry) => ({
          text: entry.querySelector('[data-call-journal-text]')?.textContent ?? '',
          original: entry.querySelector('[data-call-journal-original]')?.textContent ?? '',
          clock: entry.querySelector('time')?.textContent ?? '',
          clockAfterWho: entry.querySelector('[data-call-journal-who]')?.nextElementSibling === entry.querySelector('time'),
        }));
      const folded = await peerOf();
      check(folded.text === PEER_TRANSLATED && folded.original === '', `${label} : la phrase servie seule, l'original replié (${JSON.stringify(folded)})`);
      check(/^\d+:\d{2}$/.test(folded.clock) && folded.clockAfterWho, `${label} : l'heure dans l'appel, à droite de la ligne méta (${JSON.stringify(folded)})`);
      await page.click('[data-call-journal-entry="peer"] [data-call-journal-line]');
      await page.waitForSelector('[data-call-journal-original]', { timeout: 3000 });
      const peerLine = await peerOf();
      check(peerLine.original === `Original · ${PEER_SAID}`, `${label} : toucher la phrase déplie son original dessous (${JSON.stringify(peerLine)})`);
      const unfoldIn = await page.$eval('[data-call-journal-original]', (element) => getComputedStyle(element).animationName);
      check(unfoldIn === 'call-unfold-in', `${label} : l'original du journal DESCEND de sa phrase, il n'apparaît pas d'un coup (${unfoldIn})`);
      check((await page.$eval('[data-call-journal]', (list) => getComputedStyle(list).overflowY)) === 'auto', `${label} : le journal défile librement`);
      await capture(page, `journal-${width}x${height}`);
      await page.click('[data-call-journal-entry="peer"] [data-call-journal-line]');
      const unfoldOut = await page.$eval('[data-call-journal-original]', (element) => getComputedStyle(element).animationName).catch(() => 'parti sans fondu');
      check(unfoldOut === 'call-unfold-out', `${label} : le second toucher le fait REMONTER en fondu (${unfoldOut})`);
      check(await page.waitForFunction(() => document.querySelector('[data-call-journal-original]') === null, undefined, { timeout: 3000 }).then(() => true, () => false), `${label} : replié, l'original ne laisse rien`);
      // P6.3, P9b.4 (#17928) : la tête d'iOS — « Journal » au bord de tête, la bascule au bord de fin, ni ‹ ni ✕.
      const head = await page.$eval('[data-call-control-pill] [data-call-journal-panel]', (panel) => {
        const title = panel.querySelector('h2')?.getBoundingClientRect();
        const views = panel.querySelector('[data-call-journal-view]')?.getBoundingClientRect();
        const box = panel.getBoundingClientRect();
        return { chrome: panel.querySelectorAll('[data-panel-back], [data-panel-close]').length, titleAtStart: title !== undefined && title.left - box.left < 24, viewsAtEnd: views !== undefined && box.right - views.right < 24, ordered: title !== undefined && views !== undefined && title.right <= views.left };
      });
      check(head.chrome === 0 && head.titleAtStart && head.viewsAtEnd && head.ordered, `${label} : tête du journal « Journal » à gauche, bascule à droite, sans ‹ ni ✕ (${JSON.stringify(head)})`);
      // P9b.3 (#17964) : (…) reste au repos sous le journal ; « Journal » en disque blanc pressé, au pied, le referme.
      const moreAtRest = await page.$eval('[data-call-control-pill] [data-call-more]', (more) => ({ expanded: more.getAttribute('aria-expanded'), white: getComputedStyle(more).backgroundColor === 'rgb(255, 255, 255)' }));
      check(moreAtRest.expanded === 'false' && !moreAtRest.white, `${label} : (…) n'est pas ouvert sous le journal (${JSON.stringify(moreAtRest)})`);
      const closer = page.locator('[data-call-control-pill] [data-call-journal-panel] [data-call-journal-toggle]');
      const closerSize = await tapSize(closer);
      check((await closer.getAttribute('aria-pressed')) === 'true' && closerSize.ok, `${label} : « Journal » au pied du journal, pressé, d'au moins ${TAP_FLOOR} (${JSON.stringify(closerSize.size)})`);
      await closer.click();
      check(await vanishes(page, '[data-call-journal-panel]'), `${label} : retoucher « Journal » referme le journal`);
      check(await page.waitForFunction(() => document.querySelector('[data-call-screen]')?.getAttribute('data-call-layer') === 'idle', undefined, { timeout: 3000 }).then(() => true, () => false), `${label} : et rend la pilule au repos`);

      // ---- 4 bis. le journal DANS la pilule, depuis le pied des sous-titres (#17343, #17346)
      await closeActions(page);
      check(await appears(page, '[data-call-control-pill] [data-call-captions-panel] [data-call-captions-journal]'), `${label} : les sous-titres sont dans la pilule, avec « Journal » à leur pied`);
      const footJournal = await tapSize(page.locator('[data-call-captions-journal]'));
      check(footJournal.ok, `${label} : « Journal » du pied fait au moins ${TAP_FLOOR} (${JSON.stringify(footJournal.size)})`);
      await page.click('[data-call-captions-journal]');
      check(await appears(page, '[data-call-control-pill] [data-call-journal-panel]'), `${label} : « Journal » ouvre tout l'appel DANS la pilule`);
      check(await vanishes(page, '[data-call-captions-panel]'), `${label} : à la place des sous-titres (ils repartent en fondu, #17700)`);
      check(await page.$eval('[data-call-control-pill] [data-call-more]', (more) => more.getBoundingClientRect().bottom > (document.querySelector('[data-call-journal]')?.getBoundingClientRect().bottom ?? 0)), `${label} : au-dessus de la rangée de base, qui reste là`);
      await page.click('[data-call-control-pill] [data-call-more]');
      check(await vanishes(page, '[data-call-journal-panel]'), `${label} : (…) range le journal`);
      check(await appears(page, '[data-call-rails="shown"] [data-call-rail="call"]'), `${label} : les rails sortent`);
      await page.click('[data-call-control-pill] [data-call-more]');
      check(await appears(page, '[data-call-control-pill] [data-call-journal-panel]'), `${label} : refermer les actions rend le journal`);
      await page.click('[data-call-control-pill] [data-call-journal-toggle]');
      check(await appears(page, '[data-call-control-pill] [data-call-captions-panel]'), `${label} : « Journal » en disque blanc rend les sous-titres (#17964)`);
      check(await page.waitForFunction(() => document.activeElement?.hasAttribute('data-call-captions-journal') === true, undefined, { timeout: 3000 }).then(() => true, () => false), `${label} : le focus revient au « Journal » des sous-titres`);

      // ---- 4 ter. sous « Réduire les animations », une option de (…) ne les coupe pas net (#17700, #24206) :
      // la règle générale de la feuille éteint leur fondu CSS, le moteur le rejoue court.
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await openActions(page);
      await page.click('[data-call-control="react"]');
      const reducedOut = await page
        .waitForFunction(
          () => {
            const leaving = document.querySelector('[data-call-pill-text^="captions"][data-leaving]');
            const fade = leaving?.getAnimations().find((animation) => !('animationName' in animation));
            const frames = fade?.effect?.getKeyframes() ?? [];
            return fade === undefined ? null : { duration: fade.effect?.getTiming().duration, opacity: frames.map((frame) => Number(frame.opacity)), moves: frames.some((frame) => frame.transform !== undefined) };
          },
          undefined,
          { timeout: 2000 },
        )
        .then((handle) => handle.jsonValue(), () => null);
      check(reducedOut !== null && reducedOut.opacity.join() === '1,0' && !reducedOut.moves && Number(reducedOut.duration) > 0 && Number(reducedOut.duration) <= 200, `${label} : sous « Réduire les animations », Réagir remplace les sous-titres en fondu COURT, opacité seule (${JSON.stringify(reducedOut)})`);
      check(await vanishes(page, '[data-call-captions-panel]'), `${label} : puis ils ne laissent rien`);
      await page.click('[data-call-control-pill] [data-panel-back]');
      check(await appears(page, '[data-call-control-pill] [data-call-captions-panel]'), `${label} : revenir aux actions les rend, (…) ouvert (#24206)`);
      const reducedIn = await page.$eval('[data-call-control-pill] [data-call-pill-text^="captions"]', (element) => `${getComputedStyle(element).animationName} ${getComputedStyle(element).animationDuration}`).catch(() => null);
      check(reducedIn === 'call-pill-text-in 0.16s', `${label} : et ils reviennent en fondu court de 160 ms, que la règle générale ne coupe plus (loi 17.10, ${reducedIn})`);
      await closeActions(page);
      await page.emulateMedia({ reducedMotion: 'no-preference' });

      await openActions(page);
      await cc.click();
      await openActions(page);
      await cc.click();
      await closeActions(page);
      check(await vanishes(page, '[data-call-captions-panel]'), `${label} : les sous-titres coupés`);
      check((await page.$('[data-call-captions-journal], [data-call-control="journal"]')) === null, `${label} : sous-titres coupés, aucune porte n'ouvre le journal (#19670)`);
      await openActions(page);
      await cc.click();
      await closeActions(page);
      check(await appears(page, '[data-call-captions-panel="translated"]'), `${label} : les sous-titres rallumés`);
      check(await openJournal(), `${label} : le journal se rouvre depuis leur pied`);
      check(JSON.stringify(await journalEntries()) === JSON.stringify(expected), `${label} : il a gardé tout l'appel, sous-titres coupés puis rallumés (${JSON.stringify(await journalEntries())})`);
      await page.keyboard.press('Escape');
      check(await vanishes(page, '[data-call-journal-panel]'), `${label} : Échap ferme le journal`);
      check((await page.$('[data-call-screen="connected"]')) !== null, `${label} : sans réduire l'appel`);

      await page.click('[data-call-screen] button[aria-label="Réduire"]');
      check(await appears(page, '[data-call-bubble]'), `${label} : l'appel vidéo se réduit en vignette (#24161)`);
      await page.click('[data-call-bubble-body]');
      check(await appears(page, '[data-call-screen="connected"]'), `${label} : l'appel revient`);
      check(await openJournal(), `${label} : le journal s'ouvre, l'appel revenu`);
      check(JSON.stringify(await journalEntries()) === JSON.stringify(expected), `${label} : il a gardé tout l'appel, réduit puis rouvert (${JSON.stringify(await journalEntries())})`);
      await page.click('[data-call-control-pill] [data-call-journal-toggle]');
      check(await vanishes(page, '[data-call-journal-panel]'), `${label} : « Journal » en disque blanc ferme le journal (#17964)`);

      if (withSpeech) {
        // ------------------------------------------------ 5. le raccroché
        await openActions(page);
        await page.getByRole('button', { name: 'Raccrocher' }).click();
        check(await appears(page, '[data-call-screen="ended"]'), `${label} : raccrocher termine l'appel`);
        check(await until(async () => (await peerChannel(page)).some((message) => message?.type === 'bye')), `${label} : « bye » part sur le canal de transcription`);
        check(await until(async () => (await peerReports(page, 'call:analytics')).length > 0), `${label} : call:analytics part`);
        const [analytics] = await peerReports(page, 'call:analytics');
        check(analytics?.transcriptionUsed === true, `${label} : call:analytics dit transcriptionUsed (${analytics?.transcriptionUsed})`);
        check(await page.evaluate(() => window.__gateSpeech.current === null && window.__gateSpeech.aborted > 0), `${label} : la reconnaissance vocale est arrêtée`);
      }

      // ------------------------------------------------ 6. la transcription dans la bulle du fil
      await page.goto(`${BASE}/c/c-states`, { waitUntil: 'load' });
      await page.waitForSelector('[data-message]');
      const BUBBLE_TOGGLE = '[data-message="st-call"] [data-call-transcript-toggle]';
      /* Le fil s'ouvre en BAS (le dernier message) et s'y recale le temps de
         mesurer ses lignes : la bulle d'appel est en haut, on y remonte jusqu'à
         ce qu'elle y RESTE une demi-seconde. */
      const reached = await until(async () => {
        await page.evaluate(() => {
          const scroller = document.getElementById('contenu');
          if (scroller !== null) scroller.scrollTop = 0;
        });
        await page.waitForTimeout(500);
        return (await page.$(BUBBLE_TOGGLE)) !== null;
      }, 15_000);
      check(reached, `${label} : la bulle de l'appel terminé propose sa transcription`);
      const open = page.locator(BUBBLE_TOGGLE);
      await open.scrollIntoViewIfNeeded();
      const openSize = await tapSize(open);
      check(openSize.ok, `${label} : « Afficher la transcription » fait au moins ${TAP_FLOOR} (${JSON.stringify(openSize.size)})`);
      check((await open.textContent()) === 'Afficher la transcription', `${label} : la bascule replié dit « Afficher la transcription » (${JSON.stringify(await open.textContent())})`);
      check((await page.$('[data-message="st-call"] [data-call-card] [data-call-transcript-toggle]')) !== null, `${label} : la bascule vit DANS la carte de l'appel`);
      check((await open.getAttribute('aria-expanded')) === 'false', `${label} : repliée par défaut`);
      await open.click();
      check(await appears(page, '[data-call-transcript="lines"]'), `${label} : la transcription gravée se déplie`);
      check((await open.getAttribute('aria-expanded')) === 'true', `${label} : le bouton dit qu'elle est dépliée`);
      const transcript = await page.$$eval('[data-call-transcript-line]', (lines) => lines.map((line) => [line.getAttribute('data-call-transcript-line'), line.querySelector('[dir="auto"]')?.textContent ?? '']));
      check(
        JSON.stringify(transcript) ===
          JSON.stringify([
            ['peer', 'Salut, tu m’entends ?'],
            ['mine', 'Oui, très bien.'],
            ['peer', 'Great, let’s go over the plan.'],
          ]),
        `${label} : le pair traduit par le Prisme, le lecteur tel quel, l'original quand rien ne sert (${JSON.stringify(transcript)})`,
      );
      const unfolded = await page.$$eval('[data-call-transcript-line] [data-call-transcript-original-line]', (rows) => rows.map((row) => row.textContent ?? ''));
      check(unfolded.length === 1 && unfolded[0] === 'Original · Hi, can you hear me?', `${label} : sous la phrase traduite, « Original · … » (${JSON.stringify(unfolded)})`);
      await capture(page, `transcription-${width}x${height}`);
      const foot = await page.$('[data-call-transcript-original]');
      check((await foot.getAttribute('aria-pressed')) === 'false' && (await foot.textContent()) === 'Voir l’original', `${label} : le pied dit « Voir l'original », non pressé`);
      await page.click('[data-call-transcript-original]');
      const originals = await page.$$eval('[data-call-transcript-line] [dir="auto"]', (lines) => lines.map((line) => line.textContent ?? ''));
      check(originals[0] === 'Hi, can you hear me?', `${label} : « Voir l'original » met ce qui a été dit EN TÊTE (${JSON.stringify(originals[0])})`);
      const inverted = await page.$$eval('[data-call-transcript-line] [data-call-transcript-translated-line]', (rows) => rows.map((row) => row.textContent ?? ''));
      check(inverted.length === 1 && inverted[0] === 'Traduit · Salut, tu m’entends ?', `${label} : et INVERSE les deux lignes, « Traduit · … » dessous, rien ne disparaît (${JSON.stringify(inverted)})`);
      check((await page.$('[data-call-transcript-line] [data-call-transcript-original-line]')) === null, `${label} : « Original · … » a cédé la place à « Traduit · … »`);
      check((await foot.getAttribute('aria-pressed')) === 'true' && (await foot.textContent()) === 'Voir la traduction', `${label} : le pied dit « Voir la traduction », pressé`);
      check(await swapSettled(page), `${label} : le fondu de la bascule se termine avant la capture`);
      await capture(page, `transcription-inversee-${width}x${height}`);
      await page.click('[data-call-transcript-original]');
      const restored = await page.$$eval('[data-call-transcript-line] [data-call-transcript-original-line]', (rows) => rows.map((row) => row.textContent ?? ''));
      check(restored.length === 1 && restored[0] === 'Original · Hi, can you hear me?', `${label} : « Voir la traduction » rend l'état par défaut (${JSON.stringify(restored)})`);
      await open.click();
      check(await vanishes(page, '[data-call-journal-fold]'), `${label} : replier le journal le retire, après son fondu`);
      check((await open.getAttribute('aria-expanded')) === 'false', `${label} : le bouton dit qu'il est replié`);

      // ------------------------------------------------ 6 bis. la transcription dans la fiche d'un appel fini (#8579)
      await page.goto(`${BASE}/call/call-kwame-video`, { waitUntil: 'load' });
      check(await appears(page, '[data-call-detail-transcript="call-kwame-video"] [data-call-transcript="empty"]', 8000, 'attached'), `${label} : la fiche d'un appel fini relit sa transcription`);
      check(!(await page.isVisible('[data-call-detail-transcript] [data-call-transcript-section]')), `${label} : une transcription vide ne montre ni titre ni « Aucune transcription » (#21935)`);
      await page.goto(`${BASE}/call/call-amina-manque`, { waitUntil: 'load' });
      check(await appears(page, '[data-call-detail-status="missed"]'), `${label} : la fiche d'un appel manqué se lit`);
      check((await page.$('[data-call-detail-transcript]')) === null, `${label} : un appel manqué n'a pas de transcription`);
    } catch (error) {
      failures.push(`${label} : ${error instanceof Error ? error.message : String(error)} — erreurs de page ${JSON.stringify(errors)}`);
    }
    check(errors.length === 0, `${label} : aucune erreur de page — ${JSON.stringify(errors)}`);
    await context.close();
  }
} finally {
  await browser.close();
  served.close();
}

if (failures.length > 0) {
  console.error(`\n  ${failures.length} invariant(s) rompu(s) :`);
  for (const f of failures) console.error(`    · ${f}`);
  process.exit(1);
}
console.log('\n  Les sous-titres d’un appel marchent dans les deux sens : le pair se lit traduit, le lecteur part transcrit, la transcription se relit dans le fil.\n');
