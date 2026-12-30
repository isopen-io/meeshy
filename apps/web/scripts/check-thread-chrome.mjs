#!/usr/bin/env node
/**
 * LE CHROME DU FIL (#5774, travail 3/3) — le témoin d'ACCEPTATION du lot.
 *
 * Il ouvre un navigateur RÉEL sur le `dist` construit et mesure, dans les
 * DEUX schémas, ce qu'aucun test unitaire ne peut voir : des `opacity`
 * calculées, des `pointer-events` effectifs, une position à l'écran, un
 * `scrollTop` après un clic.
 *
 * CE QU'IL MESURE
 *
 * 1. L'ESCAMOTAGE. En Focal, pendant un geste TENU (`touchstart` + `scroll`),
 *    l'en-tête ET le composeur portent `opacity: 0` et `pointer-events: none`,
 *    et reviennent à 1 dans les 300 ms qui suivent `touchend`. En Bulles,
 *    seule la GRAPPE d'actions de l'en-tête s'efface — l'en-tête lui-même et
 *    le composeur restent à 1 (miroir `hidesEntireHeader`, `ConversationView.swift:2094-2105`).
 *
 * 2. UN APPUI N'EST PAS UN TIRAGE (défaut trouvé en revue de ce lot). Un
 *    `touchstart` SANS défilement ne cache RIEN : `isDragging`
 *    (`MessageListViewController.swift:585-592`) ne devient vrai qu'au
 *    franchissement du seuil de panoramique, jamais au contact. Sans cette
 *    mesure, chaque tape sur une bulle faisait clignoter tout le chrome
 *    250 ms — mesuré au navigateur avant correction.
 *
 * 3. LA PILULE DE JOUR COLLANTE. Après un défilement de plus de vingt
 *    rangées : un nœud `role="heading"`, posé au bord bas de l'en-tête plus
 *    la MARGE dérivée (`--day-pill-top`), portant le libellé du jour de la
 *    première rangée VISIBLE, RESTANT visible pendant le geste (« le sticker
 *    de date RESTE », `MessageListViewController.swift:597-605`) et
 *    TRANSPARENT au doigt (`.allowsHitTesting(false)`,
 *    `MessageDayStickyOverlay.swift:69` — sans quoi cette bande pleine
 *    largeur vole le tap de la bulle qui passe dessous).
 *
 * 4. « DÉFILER VERS LE BAS ». Après une remontée de deux hauteurs d'écran :
 *    un bouton de 44 px au moins, atteignable en son centre, dont le clic
 *    pose `scrollTop` à `scrollHeight − clientHeight` (± 1 px) et qui
 *    DISPARAÎT ensuite. Son encre est celle que `--accent-ink` sert, et son
 *    contraste sur la teinte à 85 % de l'accent tient la barre AA (4,5:1) —
 *    l'encre blanche en dur y valait 1,98:1 en schéma clair.
 *
 * 5. HORS REACT. Pendant un geste complet, les DEUX attributs de chrome ne
 *    mutent qu'aux TRANSITIONS (« dédoublonné aux transitions, jamais à
 *    chaque frame », `MessageListViewController.swift:585-611`) : un
 *    `MutationObserver` compte au plus quatre mutations pour un geste, quel
 *    que soit le nombre d'images de défilement.
 *
 * 6. LE BOUTON « REVENIR EN BAS » NE SE REPLIE PAS (#8002). Pendant le même
 *    geste tenu qui escamote en-tête et composeur, remonté loin du bas, le
 *    bouton reste à `opacity: 1` et reçoit le doigt.
 *
 * 7. LE CLAVIER NE PART QUE SUR UN LANCÉ FORT (#26167). Champ du composeur
 *    focalisé (le clavier virtuel est levé) : un geste tactile à vitesse normale
 *    vers les messages ANCIENS garde le focus, un lancé fort le retire au LÂCHER, et
 *    aucun des deux ne replie `data-chrome-header` ni `data-chrome-composer`.
 *    Le geste SUIVANT, clavier fermé, replie comme en 1.
 *
 * CE QU'IL NE MESURE PAS, ET POURQUOI
 *
 * · « recherche ouverte ⇒ rien ne bouge » : aucun état de recherche n'existe
 *   encore côté web (`components/thread-header.tsx`, le bouton n'a pas
 *   d'`onClick` — issue compagnon). La porte `searchOpen` de la loi est
 *   gardée par `src/lib/view/thread-chrome.test.ts` ; ce gate ne peut pas
 *   l'ATTEINDRE, et ne prétend donc pas la mesurer.
 * · Le libellé À COMPTE (« 3 messages non lus, Défiler vers le bas ») : le
 *   compte de `unread-below.ts` ne monte que si un message ARRIVE sous la
 *   fenêtre, ce qu'aucune fixture ne produit (le socket est #5494). Les deux
 *   formes du libellé sont gardées par `thread-chrome.test.ts` ; ici on
 *   mesure le libellé SERVI, à compte nul.
 */
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { launchChromium } from './lib/browser.mjs';
import { startDistServer } from './lib/gate-server.mjs';
import { contrastOf } from './lib/contrast.mjs';
import { awaitCondition } from './lib/await-fact.mjs';
import { auRepos } from './lib/reach-at-rest.mjs';

const APP = fileURLToPath(new URL('..', import.meta.url));
const DIST = join(APP, 'dist');
const CAPTURES = join(APP, '..', '..', '.cache', 'web-v2-workflow', 'rendus');
/* Le serveur vit dans `lib/` depuis #6988 : celui qui était écrit ici
   repliait TOUT sur `index.html`, y compris un `/assets/*.js` dont la lecture
   échouait — le navigateur rendait alors « Failed to fetch dynamically imported
   module » pour une panne transitoire, sans aucune trace au journal. */
const served = await startDistServer(DIST, { serviceWorker: false });
const BASE = served.base;
await mkdir(CAPTURES, { recursive: true });

const failures = [];
const expect = (ok, what) => {
  if (!ok) failures.push(what);
  console.log(`  ${ok ? 'ok   ' : 'ECHEC'} ${what}`);
  return ok;
};

/**
 * LE CORPUS : `c-rattrapage` — le SEUL du jeu qui porte TROIS jours
 * calendaires et assez de rangées pour défiler sur plusieurs écrans
 * (`lib/api/fixtures-catchup.ts`). Il s'ouvrirait en Résumé Vivant
 * (`unreadCount: 26`) : la préférence de mode est donc POSÉE avant la
 * navigation, par la clé que `reading-mode/store.ts:36` lit — jamais par un
 * détour d'interface.
 */
const CONVERSATION = 'c-rattrapage';
const MODE_KEY = `meeshy.reading-mode.u_u-viewer.${CONVERSATION}`;

const browser = await launchChromium();

/** Le geste, en trois primitives — le DOIGT, jamais la molette (§2 ci-dessus). */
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

/**
 * Un lâcher à `velocity` px/s. La page juge la vitesse sur l'horodatage des événements : il est IMPOSÉ ici (un pas
 * toutes les 16 ms), donc le geste est le même sur une machine lente. Une image passe entre deux pas pour que le fil
 * défile vraiment sous le doigt.
 */
const STEP_MS = 16;
const flick = (page, velocity) =>
  page.evaluate(
    async ({ velocity, STEP_MS }) => {
      const el = document.querySelector('main');
      const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));
      const begun = performance.now();
      const distance = (velocity * STEP_MS) / 1000;
      const fire = (type, step) => {
        const t = new Touch({ identifier: 1, target: el, clientX: 100, clientY: 200 + step * distance });
        const down = type === 'touchend' ? [] : [t];
        const event = new TouchEvent(type, { bubbles: true, touches: down, targetTouches: down, changedTouches: [t] });
        Object.defineProperty(event, 'timeStamp', { value: begun + step * STEP_MS });
        el.dispatchEvent(event);
      };
      fire('touchstart', 0);
      for (let step = 1; step <= 6; step += 1) {
        el.scrollTop -= distance;
        fire('touchmove', step);
        await nextFrame();
      }
      const host = document.querySelector('header.thread-header')?.parentElement;
      const during = document.activeElement?.tagName ?? null;
      const folded = host?.dataset.chromeHeader !== undefined || host?.dataset.chromeComposer !== undefined;
      fire('touchend', 6);
      return { during, folded, after: document.activeElement?.tagName ?? null };
    },
    { velocity, STEP_MS },
  );

const chromeState = (page) =>
  page.evaluate(() => {
    const header = document.querySelector('header.thread-header');
    const host = header?.parentElement ?? null;
    const actions = document.querySelector('.thread-header-actions');
    const composer = document.querySelector('.thread-composer-chrome');
    const scrollButton = document.querySelector('.thread-scroll-to-bottom');
    const read = (el) => (el === null ? null : { opacity: getComputedStyle(el).opacity, pointerEvents: getComputedStyle(el).pointerEvents });
    return {
      dataHeader: host?.dataset.chromeHeader ?? null,
      dataComposer: host?.dataset.chromeComposer ?? null,
      header: read(header),
      actions: read(actions),
      composer: read(composer),
      scrollButton: read(scrollButton),
      scrollButtonInert: scrollButton?.hasAttribute('inert') ?? null,
    };
  });

const openThread = async (scheme, { mode = 'focal' } = {}) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    hasTouch: true,
    colorScheme: scheme === 'light' ? 'light' : 'dark',
  });
  await context.addInitScript(
    ({ scheme, key, mode }) => {
      try {
        localStorage.setItem('meeshy.scheme', scheme);
        localStorage.setItem(key, mode);
      } catch {
        /* navigation privée : le repli HTML tient pour la page seule. */
      }
    },
    { scheme, key: MODE_KEY, mode },
  );
  const page = await context.newPage();
  await page.goto(`${BASE}/c/${CONVERSATION}`, { waitUntil: 'networkidle' });
  await page.waitForSelector('main li', { timeout: 20_000 });
  await page.waitForTimeout(900);
  page.__context = context;
  return page;
};
const close = async (page) => {
  await page.close();
  await page.__context.close();
};

/**
 * La carte « index de rangée → libellé du séparateur de JOUR qu'elle porte
 * (`data-day-separator`, jamais celui des non-lus), et sa place dans le fil »
 * du fil ENTIER : le fil se parcourt du haut en bas par demi-écrans, et chaque
 * fenêtre montée verse ses rangées dans la carte. Le virtualiseur ne monte
 * jamais tout le fil à la fois ; c'est la seule façon de connaître l'ouvreur
 * d'un jour dont la rangée n'est plus montée.
 */
const collectDayOpeners = async (page) => {
  const visit = async (step, seen) => {
    const { done, found } = await page.evaluate(() => {
      const m = document.querySelector('main');
      const origin = m.getBoundingClientRect().top - m.scrollTop;
      const found = Object.fromEntries(
        [...document.querySelectorAll('main li[data-index]')].map((li) => [
          li.dataset.index,
          {
            label: li.querySelector(':scope > [data-day-separator] > span')?.textContent ?? null,
            top: li.getBoundingClientRect().top - origin,
            bottom: li.getBoundingClientRect().bottom - origin,
          },
        ]),
      );
      const done = m.scrollTop >= m.scrollHeight - m.clientHeight - 1;
      m.scrollTop += m.clientHeight / 2;
      return { done, found };
    });
    const next = { ...seen, ...found };
    if (done || step >= 60) return next;
    await twoFrames(page);
    return visit(step + 1, next);
  };
  await page.evaluate(() => {
    document.querySelector('main').scrollTop = 0;
  });
  await twoFrames(page);
  return visit(0, {});
};

/** Le virtualiseur monte la fenêtre au défilement, dans l'image qui suit : on attend deux images, jamais un délai. */
const twoFrames = (page) => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));

/**
 * LE BAS DU FIL, d'où partent les gestes de ce gate. `c-rattrapage` s'ouvre SUR son séparateur (D-L2, comme sur
 * l'iPhone), à quatre messages du haut : remonter de là ne défile presque pas, donc ne mesure rien (#26856). Le
 * virtualiseur allonge le contenu à mesure qu'il mesure : on redescend jusqu'à ce que le bas ne bouge plus.
 */
const goToBottom = async (page, tries = 20) => {
  const atBottom = await page.evaluate(() => {
    const m = document.querySelector('main');
    const reached = m.scrollTop > 600 && m.scrollTop >= m.scrollHeight - m.clientHeight - 1;
    m.scrollTop = m.scrollHeight;
    return reached;
  });
  if (atBottom || tries === 0) return atBottom;
  await twoFrames(page);
  return goToBottom(page, tries - 1);
};

for (const scheme of ['light', 'dark']) {
  console.log(`\n--- schéma ${scheme} ---`);

  // ---------------------------------------------------------------------- 0
  // L'OUVERTURE : le séparateur de non-lus se lit au milieu de l'écran (#26856).
  {
    const page = await openThread(scheme);
    const opened = await page.evaluate(() => {
      const separator = document.querySelector('[data-unread-separator]')?.getBoundingClientRect() ?? null;
      const main = document.querySelector('main');
      return {
        top: separator === null ? null : Math.round(separator.top),
        bottom: separator === null ? null : Math.round(separator.bottom),
        header: Math.round(document.querySelector('header.thread-header').getBoundingClientRect().bottom),
        scrollTop: Math.round(main.scrollTop),
        middle: Math.round(main.clientHeight / 2),
      };
    });
    expect(
      opened.scrollTop > 0 && opened.top !== null && opened.top > opened.header && opened.bottom <= opened.middle,
      `${scheme} · le fil s'ouvre sur ses non-lus : séparateur sous l'en-tête, dans la moitié haute (${JSON.stringify(opened)})`,
    );
    await close(page);
  }

  // ------------------------------------------------------------------ 1 + 2
  {
    const page = await openThread(scheme);
    expect(
      (await page.locator('main li [data-reading-mode="focal"]').count()) > 0,
      `${scheme} · le fil est bien en rangée PLATE (Focal) — le corpus du gate`,
    );
    expect(await goToBottom(page), `${scheme} · le geste part du BAS du fil`);

    // --- 2. UN APPUI N'EST PAS UN TIRAGE.
    await touch(page, 'start');
    await page.waitForTimeout(300);
    const tapped = await chromeState(page);
    expect(
      tapped.dataHeader === null && tapped.dataComposer === null && tapped.header.opacity === '1',
      `${scheme} · un APPUI sans défilement ne cache RIEN (${JSON.stringify(tapped.dataHeader)}, opacité ${tapped.header.opacity})`,
    );
    await touch(page, 'end');
    await page.waitForTimeout(200);

    // --- 5. HORS REACT : compter les mutations d'attribut d'un geste ENTIER.
    await page.evaluate(() => {
      const host = document.querySelector('header.thread-header').parentElement;
      window.__chromeMutations = 0;
      window.__chromeObserver = new MutationObserver((records) => {
        window.__chromeMutations += records.length;
      });
      window.__chromeObserver.observe(host, { attributes: true, attributeFilter: ['data-chrome-header', 'data-chrome-composer'] });
    });

    // --- 1. L'ESCAMOTAGE, en Focal.
    await touch(page, 'start');
    for (let i = 0; i < 8; i += 1) {
      await touch(page, 'move', 60);
      await page.waitForTimeout(30);
    }
    await page.waitForTimeout(300);
    const held = await chromeState(page);
    expect(
      held.dataHeader === 'entire' && held.dataComposer === 'hidden',
      `${scheme} · Focal, geste tenu : data-chrome-header="entire" + data-chrome-composer="hidden" (${JSON.stringify([held.dataHeader, held.dataComposer])})`,
    );
    expect(
      held.header.opacity === '0' && held.header.pointerEvents === 'none',
      `${scheme} · Focal, geste tenu : l'en-tête ENTIER est à opacity 0 et pointer-events none (${JSON.stringify(held.header)})`,
    );
    expect(
      held.composer.opacity === '0' && held.composer.pointerEvents === 'none',
      `${scheme} · Focal, geste tenu : le composeur est à opacity 0 et pointer-events none (${JSON.stringify(held.composer)})`,
    );

    // --- 6. #8002 — le bouton « revenir en bas » ne suit PAS le repli.
    expect(
      held.scrollButton !== null &&
        held.scrollButton.opacity === '1' &&
        held.scrollButton.pointerEvents !== 'none' &&
        held.scrollButtonInert === false,
      `${scheme} · geste tenu loin du bas : le bouton « revenir en bas » RESTE visible et joignable (${JSON.stringify([held.scrollButton, held.scrollButtonInert])})`,
    );

    await page.screenshot({ path: join(CAPTURES, `thread-focal-chrome-hidden.${scheme}.png`) });

    await touch(page, 'end');
    await page.waitForTimeout(300);
    const released = await chromeState(page);
    expect(
      released.header.opacity === '1' && released.composer.opacity === '1',
      `${scheme} · 300 ms après touchend, l'en-tête ET le composeur sont revenus à 1 (${JSON.stringify([released.header.opacity, released.composer.opacity])})`,
    );

    const mutations = await page.evaluate(() => {
      window.__chromeObserver.disconnect();
      return window.__chromeMutations;
    });
    expect(
      mutations > 0 && mutations <= 4,
      `${scheme} · le chrome mute AUX TRANSITIONS seulement : ${mutations} mutations pour 8 images de défilement (attendu 1..4)`,
    );

    await close(page);
  }

  // ---------------------------------------------------------------------- 7
  {
    const page = await openThread(scheme);
    /* Chaque geste part du BAS du fil : un `scrollTop` déjà à 0 n'émet aucun
       `scroll`, et le geste ne serait pas un défilement. */
    const toBottom = async () => {
      await page.evaluate(() => {
        const m = document.querySelector('main');
        m.scrollTop = m.scrollHeight;
      });
      await page.waitForFunction(() => document.querySelector('main').scrollTop > 600, null, { timeout: 3000 }).catch(() => {});
    };
    await toBottom();
    await page.locator('[data-composer] textarea').focus();
    const focusedBefore = await page.evaluate(() => document.activeElement?.tagName ?? null);
    expect(focusedBefore === 'TEXTAREA', `${scheme} · le champ du composeur a le focus — le clavier est levé (${focusedBefore})`);

    const slow = await flick(page, 1200);
    expect(slow.after === 'TEXTAREA', `${scheme} · défiler à une vitesse normale vers les anciens LAISSE le clavier (${JSON.stringify(slow)})`);
    await toBottom();

    const strong = await flick(page, 4000);
    expect(
      strong.during === 'TEXTAREA' && strong.after !== 'TEXTAREA',
      `${scheme} · un lancé fort vers les anciens FERME le clavier, au lâcher seulement (${JSON.stringify(strong)})`,
    );
    const first = await chromeState(page);
    expect(
      !slow.folded && !strong.folded && first.dataHeader === null && first.dataComposer === null && first.header.opacity === '1',
      `${scheme} · ces deux gestes ne replient RIEN d'autre (${JSON.stringify([slow.folded, strong.folded, first.dataHeader, first.dataComposer, first.header.opacity])})`,
    );
    await page.screenshot({ path: join(CAPTURES, `thread-keyboard-first.${scheme}.png`) });
    await toBottom();

    await touch(page, 'start');
    for (let i = 0; i < 4; i += 1) {
      await touch(page, 'move', 60);
      await page.waitForTimeout(30);
    }
    await page
      .waitForFunction(() => document.querySelector('header.thread-header')?.parentElement?.dataset.chromeHeader === 'entire', null, { timeout: 3000 })
      .catch(() => {});
    const second = await chromeState(page);
    expect(
      second.dataHeader === 'entire' && second.dataComposer === 'hidden',
      `${scheme} · le geste SUIVANT, clavier fermé, replie le chrome (${JSON.stringify([second.dataHeader, second.dataComposer])})`,
    );
    await touch(page, 'end');
    await close(page);
  }

  // ---------------------------------------------------------------------- 3
  {
    const page = await openThread(scheme);
    /*
      LE LIBELLÉ ATTENDU SE LIT SUR LE FIL ENTIER, pas sur ce que le
      virtualiseur a monté (#24424). L'oracle cherchait le séparateur EN FLUX
      parmi les seules `<li>` présentes : dès que la rangée qui OUVRE le jour
      de la tête visible sort de la fenêtre montée, il rendait `null` pendant
      que la pilule servait le bon jour. Mesuré quand la barre de saisie est
      passée sur une ligne : 50 px de fil en moins, le défilement borné
      s'arrêtait une rangée plus haut, et la tête visible appartenait à « Hier »
      dont l'ouvreur était démonté. Un premier passage relève donc, rangée par
      rangée, le séparateur que porte chaque index — la MÊME carte que
      `dayOpenerIndexOf` remonte — avant toute mesure.
    */
    const openers = await collectDayOpeners(page);
    const days = Object.values(openers)
      .map((row) => row.label)
      .filter((label) => label !== null);
    expect(new Set(days).size >= 2, `${scheme} · le relevé du fil voit au moins deux jours (${JSON.stringify(days)})`);
    await page.evaluate(() => {
      const m = document.querySelector('main');
      m.scrollTop = 0;
    });
    await page.waitForTimeout(300);
    // Redescendre de VINGT rangées (borné par la hauteur du fil : le corpus
    // de fixtures n'en compte pas vingt écrans), pour que la tête visible ne
    // soit plus la première du fil — là où la sticky se tait, à raison : le
    // séparateur EN FLUX est encore à l'écran.
    //
    // LA TÊTE SE POSE AU MILIEU D'UNE RANGÉE QUI N'OUVRE AUCUN JOUR (#24424).
    // La borne « hauteur du fil » dépend de la hauteur de la barre de saisie
    // (le fil réserve sa place sous le dernier message) : à 50 px près, la
    // tête tombait sur la rangée qui ouvre « Aujourd'hui », son séparateur EN
    // FLUX encore visible — la pilule s'y tait À RAISON, et la mesure n'avait
    // plus rien à mesurer. Sous la borne, on prend donc la dernière rangée
    // SANS séparateur précédée d'un ouvreur, et on y pose la tête en son
    // milieu : la position ne dépend plus d'aucune hauteur de chrome.
    const travelled = await page.evaluate((openers) => {
      const m = document.querySelector('main');
      const first = document.querySelector('main li[data-index]');
      const rowHeight = first === null ? 88 : first.getBoundingClientRect().height;
      const bound = Math.min(m.scrollHeight - m.clientHeight, 20 * rowHeight);
      const rows = Object.entries(openers)
        .map(([index, row]) => ({ index: Number(index), ...row }))
        .sort((a, b) => a.index - b.index);
      const landing = rows
        .filter(
          (row, at) =>
            row.label === null &&
            rows.slice(0, at).some((above) => above.label !== null) &&
            (row.top + row.bottom) / 2 <= bound,
        )
        .at(-1);
      m.scrollTop = landing === undefined ? bound : (landing.top + landing.bottom) / 2;
      return { scrollTop: m.scrollTop, clientHeight: m.clientHeight };
    }, openers);
    await page.waitForTimeout(500);
    expect(
      travelled.scrollTop > travelled.clientHeight,
      `${scheme} · le fil a bien défilé de plus d'un écran avant la mesure (${Math.round(travelled.scrollTop)} px)`,
    );

    const pill = await page.evaluate((openers) => {
      const node = document.querySelector('.thread-day-pill');
      if (node === null) return null;
      const heading = node.querySelector('[role="heading"]');
      const rect = node.getBoundingClientRect();
      const main = document.querySelector('main').getBoundingClientRect();
      const host = document.querySelector('header.thread-header').parentElement;
      const centre = document.elementFromPoint(12, Math.round(rect.top + rect.height / 2));
      // LE LIBELLÉ ATTENDU : le dernier séparateur EN FLUX au-dessus ou sur la
      // tête visible — la MÊME question que `updateStickyDayLabel` (:896-957),
      // remontée sur la carte du fil ENTIER relevée avant la mesure.
      const scrollerTop = document.querySelector('main').getBoundingClientRect().top;
      const head = [...document.querySelectorAll('main li[data-index]')]
        .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)
        .find((li) => li.getBoundingClientRect().bottom > scrollerTop);
      const headIndex = head === undefined ? -1 : Number(head.dataset.index);
      const openerIndex = Array.from({ length: headIndex + 1 }, (_, i) => headIndex - i).find(
        (index) => (openers[index]?.label ?? null) !== null,
      );
      const expected = openerIndex === undefined ? null : openers[openerIndex].label;
      return {
        label: heading?.textContent ?? null,
        role: heading?.getAttribute('role') ?? null,
        expected,
        top: rect.top,
        mainTop: main.top,
        headerBottom: document.querySelector('header.thread-header').getBoundingClientRect().bottom,
        pillTopVar: getComputedStyle(host).getPropertyValue('--day-pill-top').trim(),
        pointerEvents: getComputedStyle(node).pointerEvents,
        catchesTheFinger: node.contains(centre),
      };
    }, openers);

    if (expect(pill !== null, `${scheme} · une pilule de jour COLLANTE est montée après vingt rangées`)) {
      expect(pill.role === 'heading', `${scheme} · la pilule collante porte role="heading" (${pill.role})`);
      expect(
        pill.label !== null && pill.label === pill.expected,
        `${scheme} · elle porte le jour de la PREMIÈRE rangée visible (servi « ${pill.label} », attendu « ${pill.expected} »)`,
      );
      /**
       * DEUX assertions, et la PREMIÈRE est la vraie. Comparer la position à
       * la variable qui la produit ne prouve que l'auto-cohérence : les deux
       * bougeraient ensemble. Le FAIT à tenir est GÉOMÉTRIQUE — « la pill
       * démarre SOUS le header » (`MessageDayStickyOverlay.swift:18-20`) :
       * elle touche le bord bas de l'en-tête, à moins d'une marge.
       *
       * LE RÉFÉRENTIEL EST LE BORD BAS DE L'EN-TÊTE, PLUS `main.top` (#6213).
       * Les deux ont coïncidé tant que le défileur COMMENÇAIT sous la bande —
       * `main.top` était alors un raccourci commode pour ce bord, et le fait
       * mesuré était le bon par accident de géométrie. Le défileur couvrant
       * désormais l'écran entier (le chrome FLOTTE au-dessus), `main.top` vaut
       * 0 et ce raccourci mesurait la distance au bord HAUT de l'écran : 60 px,
       * refusés par un seuil qui parlait d'autre chose. La phrase de
       * l'assertion, elle, n'a pas changé d'un mot — c'est le signe qu'elle
       * visait juste et que seul son point de mesure était emprunté.
       */
      const offset = Math.round(pill.top - pill.headerBottom);
      expect(
        offset >= 0 && offset <= 16,
        `${scheme} · elle démarre SOUS l'en-tête, à moins d'une marge : ${offset} px sous son bord bas`,
      );
      /*
        LA COTE DÉRIVÉE SE MESURE DEPUIS LE HAUT DU CADRE (#6213), pas depuis
        le bord bas de l'en-tête : `--day-pill-top` porte désormais
        l'arithmétique iOS ENTIÈRE — encoche + `topOffset`(60) — là où elle
        n'en portait que le troisième terme (`DAY_PILL_MARGIN`, retirée avec la
        divergence qu'elle décrivait). C'est donc `pill.top` qu'on lui oppose,
        pas l'écart au header ; les deux assertions restent DEUX choses
        distinctes — l'une géométrique (« sous la bande »), l'autre de
        dérivation (« la cote iOS, servie »).
      */
      const derived = Number.parseFloat(pill.pillTopVar);
      expect(
        Number.isFinite(derived) && Math.abs(pill.top - derived) <= 1,
        `${scheme} · et la cote DÉRIVÉE la pose depuis le haut du cadre (--day-pill-top = ${pill.pillTopVar}, pilule à ${Math.round(pill.top)})`,
      );
      expect(
        pill.pointerEvents === 'none' && !pill.catchesTheFinger,
        `${scheme} · elle est TRANSPARENTE au doigt sur toute sa bande (pointer-events ${pill.pointerEvents}, attrape ${pill.catchesTheFinger})`,
      );
    }

    // Elle RESTE pendant le geste — c'est le seul chrome qui ne s'escamote pas.
    await touch(page, 'start');
    for (let i = 0; i < 5; i += 1) {
      await touch(page, 'move', 40);
      await page.waitForTimeout(30);
    }
    await page.waitForTimeout(250);
    /* Le doigt tenu la garde révélée (`dayPillRevealed`) : une opacité entre 0
       et 1 est ici un fondu d'ENTRÉE que la machine n'a pas fini de peindre
       (0,77 et 0,81 relevés sous charge), jamais un départ. */
    await awaitCondition(page, () => {
      const node = document.querySelector('.thread-day-pill');
      return node !== null && getComputedStyle(node).opacity === '1';
    });
    const duringGesture = await page.evaluate(() => {
      const node = document.querySelector('.thread-day-pill');
      return node === null ? null : { opacity: getComputedStyle(node).opacity, label: node.textContent };
    });
    expect(
      duringGesture !== null && duringGesture.opacity === '1',
      `${scheme} · la pilule de jour RESTE pendant le geste (${JSON.stringify(duringGesture)}) — l'en-tête, lui, est parti`,
    );
    await touch(page, 'end');
    await close(page);
  }

  // ---------------------------------------------------------------------- 4
  {
    const page = await openThread(scheme);
    expect(await goToBottom(page), `${scheme} · la remontée part du BAS du fil`);
    const twoScreensUp = await page.evaluate(() => {
      const m = document.querySelector('main');
      m.scrollTop -= m.clientHeight * 2;
      return { scrollTop: m.scrollTop, max: m.scrollHeight - m.clientHeight };
    });
    await page.waitForTimeout(500);
    await auRepos(page);

    const button = await page.evaluate(() => {
      const b = document.querySelector('.thread-scroll-to-bottom');
      if (b === null) return null;
      const r = b.getBoundingClientRect();
      const cs = getComputedStyle(b);
      const hit = document.elementFromPoint(Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2));
      return {
        label: b.getAttribute('aria-label'),
        width: r.width,
        height: r.height,
        insetEnd: window.innerWidth - r.right,
        ink: cs.color,
        surface: cs.backgroundColor,
        reachable: b.contains(hit),
        tag: b.tagName,
      };
    });

    if (
      expect(
        button !== null,
        `${scheme} · remonté de deux hauteurs d'écran (${Math.round(twoScreensUp.scrollTop)}/${Math.round(twoScreensUp.max)}), le bouton « revenir en bas » est PRÉSENT`,
      )
    ) {
      expect(button.tag === 'BUTTON', `${scheme} · c'est un <button>, jamais un <div onClick> (${button.tag})`);
      expect(
        button.width >= 44 && button.height >= 44,
        `${scheme} · sa cible fait au moins 44 px (${button.width}×${button.height})`,
      );
      expect(button.reachable, `${scheme} · son centre lui revient — aucun voisin ne le recouvre`);
      expect(
        button.label === 'Défiler vers le bas',
        `${scheme} · son nom accessible est celui de la loi, à compte nul (« ${button.label} »)`,
      );
      const ratio = await contrastOf(page, '.thread-scroll-to-bottom');
      expect(
        ratio !== null && ratio >= 4.5,
        `${scheme} · son encre tient la barre AA sur la teinte de l'accent : ${ratio}:1 (${button.ink} sur ${button.surface})`,
      );
    }

    const landed = await (async () => {
      await page.locator('.thread-scroll-to-bottom').click();
      await page.waitForTimeout(900);
      return page.evaluate(() => {
        const m = document.querySelector('main');
        return {
          scrollTop: m.scrollTop,
          max: m.scrollHeight - m.clientHeight,
          stillThere: document.querySelector('.thread-scroll-to-bottom:not([data-leaving])') !== null,
        };
      });
    })();
    expect(
      Math.abs(landed.scrollTop - landed.max) <= 1,
      `${scheme} · son clic pose scrollTop au BAS EXACT du défileur (${Math.round(landed.scrollTop)} pour un maximum de ${Math.round(landed.max)})`,
    );
    expect(!landed.stillThere, `${scheme} · il se RETIRE une fois le bas atteint`);
    await close(page);
  }

  // ---------------------------------------------- 1 (suite) : le mode BULLES
  {
    const page = await openThread(scheme, { mode: 'bubbles' });
    // La peau Bulles ne pose pas `data-reading-mode` : elle se reconnaît à sa
    // bulle (`.rounded-bubble`), le MÊME témoin que `check-reading-mode.mjs:525`.
    expect(
      (await page.locator('main li .rounded-bubble').count()) > 0,
      `${scheme} · le fil est bien en BULLES pour ce bloc`,
    );
    await touch(page, 'start');
    for (let i = 0; i < 6; i += 1) {
      await touch(page, 'move', 60);
      await page.waitForTimeout(30);
    }
    await page.waitForTimeout(300);
    const held = await chromeState(page);
    expect(
      held.dataHeader === 'actions' && held.dataComposer === null,
      `${scheme} · Bulles, geste tenu : SEULE la grappe d'actions est visée (${JSON.stringify([held.dataHeader, held.dataComposer])})`,
    );
    expect(
      held.actions !== null && held.actions.opacity === '0' && held.actions.pointerEvents === 'none',
      `${scheme} · Bulles : la grappe d'actions s'efface (${JSON.stringify(held.actions)})`,
    );
    expect(
      held.header.opacity === '1' && held.composer.opacity === '1',
      `${scheme} · Bulles : l'en-tête et le composeur RESTENT (${JSON.stringify([held.header.opacity, held.composer.opacity])})`,
    );
    await touch(page, 'end');
    await close(page);
  }

  // ---------------------------------------------------------------------- 6
  /**
   * LA PASTILLE DE LANGUE DU COMPOSEUR (#5828, § 4.9 de la spécification).
   * Sur `c-deploiement` (la conversation que `check-thread-states.mjs`
   * ouvre déjà pour le même genre de mesure — « 0 contrôle sans
   * gestionnaire ») : la pastille existe, tient la cible d'au moins 44×44,
   * ne recouvre ni le champ ni le bouton « + », tient le contraste AA ; un
   * choix dans la feuille la met à jour ET l'envoi suivant porte la langue
   * choisie jusque dans la bulle SERVIE (`lang="en"`) — l'effet mesuré
   * jusqu'au pixel, pas un booléen lu dans le code (leçon du dépôt).
   */
  {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      colorScheme: scheme === 'light' ? 'light' : 'dark',
      /**
       * FRANÇAIS EXPLICITE (#6206) — `spokenLanguageName()` (`lib/view/language-name.ts`)
       * cadre le nom d'une langue dans `document.documentElement.lang`, que le
       * socle i18n d'interface (#6206) résout désormais RÉELLEMENT depuis
       * `navigator.languages` au lieu du littéral `fr` figé d'avant. Sans ce
       * `locale`, Playwright ouvre en `en-US` par défaut : l'assertion
       * ci-dessous (« anglais », pas « English ») dépendait donc d'un
       * accident d'environnement, jamais d'un choix explicite du scénario —
       * ce test suppose un lecteur français partout ailleurs (le titre de la
       * feuille reste « Langue d'écriture », jamais traduit).
       */
      locale: 'fr-FR',
    });
    await context.addInitScript((s) => {
      try {
        localStorage.setItem('meeshy.scheme', s);
      } catch {
        /* navigation privée : le repli HTML tient pour la page seule. */
      }
    }, scheme);
    const page = await context.newPage();
    await page.goto(`${BASE}/c/c-deploiement`, { waitUntil: 'load' });
    await page.waitForSelector('[data-message]');
    await page.waitForTimeout(300);

    const PILL = '[data-composer] button[aria-label^="Langue d’écriture"]';
    /* La pastille vit au bout du champ, au focus et avec un texte (#24424, § A3 ; #26317) : on écrit comme la personne. */
    await page.locator('[data-composer] textarea').fill('Oui');
    await auRepos(page);

    const pillBox = await page.evaluate((sel) => {
      const pill = document.querySelector(sel);
      const textarea = document.querySelector('[data-composer] textarea');
      const plus = document.querySelector('[data-composer] [aria-label="Ouvrir le menu des pièces jointes"]');
      if (pill === null || textarea === null) return null;
      const p = pill.getBoundingClientRect();
      const t = textarea.getBoundingClientRect();
      const plusBox = plus === null ? null : plus.getBoundingClientRect();
      const overlapsPlus =
        plusBox !== null &&
        !(p.right <= plusBox.left || p.left >= plusBox.right || p.bottom <= plusBox.top || p.top >= plusBox.bottom);
      /* LA CAPSULE PEINTE, PAS SEULEMENT LA CIBLE (revue-correction #5828) —
         une capsule plus LARGE que son bouton déborde sans rien changer au
         rectangle du `<button>` : c'est la peinture qui sortait de l'écran
         (chevron coupé, mesuré sur les deux schémas avant correction), et
         `opacity` comme le non-recouvrement du champ la donnaient pour
         « entièrement visible ». On mesure donc la RÉUNION bouton+capsule
         contre le cadre, et le défilement horizontal du document. */
      const painted = [pill, ...pill.querySelectorAll('*')]
        .map((n) => n.getBoundingClientRect())
        .reduce((u, r) => ({ left: Math.min(u.left, r.left), right: Math.max(u.right, r.right) }), {
          left: p.left,
          right: p.right,
        });
      return {
        width: p.width,
        height: p.height,
        left: p.left,
        textareaRight: t.right,
        opacity: getComputedStyle(pill).opacity,
        overlapsPlus,
        paintedLeft: painted.left,
        paintedRight: painted.right,
        viewportWidth: document.documentElement.clientWidth,
        docScrollWidth: document.documentElement.scrollWidth,
      };
    }, PILL);

    if (expect(pillBox !== null, `${scheme} · une pastille de langue existe dans le composeur`)) {
      expect(
        pillBox.width >= 44 && pillBox.height >= 44,
        `${scheme} · sa cible fait au moins 44×44 (${pillBox.width}×${pillBox.height})`,
      );
      expect(Number.parseFloat(pillBox.opacity) === 1, `${scheme} · elle est entièrement visible (opacity ${pillBox.opacity})`);
      expect(
        pillBox.paintedLeft >= 0 && pillBox.paintedRight <= pillBox.viewportWidth,
        `${scheme} · sa CAPSULE PEINTE tient dans le cadre (${Math.round(pillBox.paintedLeft)} → ${Math.round(pillBox.paintedRight)} pour ${pillBox.viewportWidth} px)`,
      );
      expect(
        pillBox.docScrollWidth <= pillBox.viewportWidth,
        `${scheme} · elle ne fait pas défiler la page horizontalement (${pillBox.docScrollWidth} ≤ ${pillBox.viewportWidth})`,
      );
      expect(
        pillBox.left >= pillBox.textareaRight - 0.5,
        `${scheme} · elle ne recouvre pas le texte (sa gauche ${Math.round(pillBox.left)} ≥ la fin du texte ${Math.round(pillBox.textareaRight)})`,
      );
      expect(!pillBox.overlapsPlus, `${scheme} · elle ne chevauche pas le bouton « + »`);

      const ratio = await contrastOf(page, `${PILL} span`);
      expect(ratio !== null && ratio >= 4.5, `${scheme} · son contraste encre/fond tient la barre AA (${ratio}:1)`);
    }

    await page.locator(PILL).click();
    await page.waitForSelector('dialog[open]');
    const dialogTitle = await page.locator('dialog[open] h2').textContent();
    expect(dialogTitle === 'Langue d’écriture', `${scheme} · la feuille est titrée « Langue d’écriture » (« ${dialogTitle} »)`);

    await page.locator('dialog[open] button', { hasText: 'English' }).first().click();
    await page.waitForTimeout(200);
    expect((await page.locator('dialog[open]').count()) === 0, `${scheme} · le dialogue s'est refermé après le choix`);

    const afterChoice = await page.locator('[data-composer-language]').getAttribute('aria-label');
    expect(
      afterChoice === 'Langue d’écriture : anglais',
      `${scheme} · l'aria-label devient « Langue d’écriture : anglais » (« ${afterChoice} »)`,
    );

    await page.locator('[data-composer] textarea').fill('Do you confirm the mockup for tomorrow?');
    await page.keyboard.press('Enter');
    /**
     * ON ATTEND LE FAIT, JAMAIS UN DÉLAI — et par la SSOT du dépôt (#9260,
     * qui appelle `awaitCondition` de #7054).
     *
     * Ce site lisait la langue servie derrière un `waitForTimeout(500)`. Le fil
     * est VIRTUALISÉ — `check-thread-virtualization.mjs` le mesure, `MAX_CELLS
     * = 60` sur un corpus de 500 messages — donc la rangée qu'on vient
     * d'envoyer n'est PAS dans le document à l'instant de l'envoi : elle y
     * entre quand la fenêtre se recalcule et que la liste se recolle au bas.
     * Avant ce moment, `rows[rows.length - 1]` est une rangée de FIXTURE, et
     * les fixtures de rattrapage sont toutes en français
     * (`src/lib/api/fixtures-catchup.ts`, `originalLanguage: 'fr'`). Le pari
     * rendait donc un ROUGE qui accusait le produit quand c'était le runner
     * qui était lent — le sens qui coûte le plus, puisque personne ne peut le
     * reproduire.
     *
     * POURQUOI `awaitCondition` ET PAS UN `waitForFunction` ÉCRIT ICI. La loi
     * existe déjà, avec ses trois raisons mesurées : elle ne LÈVE jamais (un
     * throw dans ce gate devient `uncaughtException` → `process.exit(1)` et
     * jette les témoins déjà verts, cf. `lib/browser.mjs`), son plafond est
     * une constante nommée proportionnée à la charge, et elle sonde par
     * intervalle NUMÉRIQUE plutôt que par `requestAnimationFrame`. Le gate des
     * ÉTATS du fil l'appelle depuis #7054 et un cliquet l'y tient
     * (`lib/no-fixed-delays.test.ts`) ; le gate du CHROME est resté hors de ce
     * périmètre, et c'est tout ce qui lui manquait.
     *
     * LA MESURE NE S'AFFAIBLIT PAS. `awaitCondition` rend un booléen : à
     * l'expiration, on relit la langue RÉELLEMENT servie et on échoue AVEC
     * elle dans le libellé — une vraie dérive du Prisme reste rouge, avec
     * exactement le message d'avant. Attendre son fait n'est pas fermer les
     * yeux ; c'est refuser de trancher avant que le fait ait eu lieu.
     *
     * CE SITE N'EST PAS LES VINGT-DEUX AUTRES `waitForTimeout` DE CE FICHIER,
     * et il faut le dire parce que la plupart sont justes : attendre une
     * TRANSITION (une opacité de chrome qui se stabilise après un geste) n'a
     * AUCUN fait à sonder — le délai EST l'instrument. Attendre un FAIT (une
     * rangée montée, une valeur servie) a une condition. Ne convertir que les
     * seconds, et seulement après avoir mesuré lequel c'est.
     */
    const servedLastLang = () =>
      page.evaluate(() => {
        const rows = document.querySelectorAll('[data-message]');
        const last = rows[rows.length - 1];
        return last?.querySelector('[lang]')?.getAttribute('lang') ?? null;
      });
    const servedInEnglish = await awaitCondition(page, () => {
      const rows = document.querySelectorAll('[data-message]');
      const last = rows[rows.length - 1];
      return last?.querySelector('[lang]')?.getAttribute('lang') === 'en';
    });
    const lastLang = servedInEnglish ? 'en' : await servedLastLang();
    expect(lastLang === 'en', `${scheme} · la DERNIÈRE bulle du fil porte lang="en" (« ${lastLang} »)`);

    await context.close();
  }

  // ---------------------------------------------------------------------- 7
  /**
   * LA BAGUETTE (#24424, § E) — les bascules ont quitté la rangée haute pour le menu de la baguette du champ. On y
   * mesure ce que le témoin unitaire ne voit pas : chaque ligne du menu tient la cible de 44 px ; l'éphémère armé ouvre
   * sa barre d'options, à 8 px du verre, capsules de 44 px ; une ligne ARMÉE tient la barre AA dans chaque schéma ;
   * Apparition est une page du même menu, jamais une feuille.
   */
  {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      colorScheme: scheme === 'light' ? 'light' : 'dark',
    });
    await context.addInitScript((s) => {
      try {
        localStorage.setItem('meeshy.scheme', s);
      } catch {
        /* navigation privée */
      }
    }, scheme);
    const page = await context.newPage();
    await page.goto(`${BASE}/c/c-deploiement`, { waitUntil: 'load' });
    await page.waitForSelector('[data-message]');
    await page.waitForTimeout(300);

    await page.locator('[data-composer-door="wand"]').click();
    await page.waitForSelector('[data-composer-wand-menu="root"]');
    const rowsOf = async () => {
      await auRepos(page);
      return page.evaluate(() =>
        [...document.querySelectorAll('[data-composer-wand-menu] button')].map((b) => {
          const r = b.getBoundingClientRect();
          return { label: b.textContent?.trim() ?? '', height: Math.round(r.height) };
        }),
      );
    };
    const rows = await rowsOf();
    const shortRows = rows.filter((row) => row.height < 44);
    expect(rows.length >= 5 && shortRows.length === 0, `${scheme} · les ${rows.length} lignes du menu de la baguette tiennent 44 px (${shortRows.map((r) => `${r.label} ${r.height}`).join(', ') || 'toutes'})`);
    expect((await page.locator('dialog[open]').count()) === 0, `${scheme} · la baguette n'ouvre AUCUNE feuille`);

    await page.locator('[data-composer-ephemeral]').click();
    await page.waitForSelector('[data-composer-ephemeral-picker]');
    await auRepos(page);
    const picker = await page.evaluate(() => {
      const rail = document.querySelector('[data-composer-ephemeral-picker]');
      const glass = document.querySelector('[data-composer]');
      const r = rail.getBoundingClientRect();
      const g = glass.getBoundingClientRect();
      return {
        inset: { start: Math.round(r.left - g.left), end: Math.round(g.right - r.right) },
        short: [...rail.querySelectorAll('button')].filter((b) => b.getBoundingClientRect().height < 44).length,
      };
    });
    expect(picker.short === 0, `${scheme} · les capsules de durée tiennent 44 px de haut`);
    expect(picker.inset.start === 8 && picker.inset.end === 8, `${scheme} · la barre d'options garde 8 px avec le bord du verre (${JSON.stringify(picker.inset)})`);
    await page.locator('[data-composer-ephemeral-picker] button', { hasText: '1min' }).first().click();
    await page.locator('[data-composer-blur]').click();
    await page.waitForTimeout(150);
    for (const [sel, name] of [
      ['[data-composer-ephemeral]', 'éphémère'],
      ['[data-composer-blur]', 'flou'],
    ]) {
      const checked = await page.locator(sel).getAttribute('aria-checked');
      expect(checked === 'true', `${scheme} · « ${name} » est cochée dans le menu`);
      const ratio = await contrastOf(page, `${sel} span`);
      expect(ratio !== null && ratio >= 4.5, `${scheme} · « ${name} » ARMÉE tient la barre AA (${ratio}:1)`);
    }
    const counted = await page.locator('[data-composer-door="wand"]').getAttribute('data-composer-wand');
    expect(counted === '2', `${scheme} · la baguette compte les deux protections armées (${counted})`);

    await page.locator('[data-wand-page="appearance"]').click();
    await page.waitForSelector('[data-composer-wand-menu="appearance"]');
    await page.locator('[data-wand-effect="confetti"]').click();
    const confetti = await page.locator('[data-wand-effect="confetti"]').getAttribute('aria-checked');
    expect(confetti === 'true', `${scheme} · « Confettis » se coche dans la page Apparition`);
    const chipRatio = await contrastOf(page, '[data-wand-effect="confetti"] span');
    expect(chipRatio !== null && chipRatio >= 4.5, `${scheme} · un effet COCHÉ tient la barre AA (${chipRatio}:1)`);
    await page.screenshot({ path: join(CAPTURES, `thread-composer-wand-menu.${scheme}.png`) });
    await page.keyboard.press('Escape');
    await page.waitForSelector('[data-composer-wand-menu]', { state: 'detached', timeout: 2000 }).catch(() => {});
    expect((await page.locator('[data-composer-wand-menu]').count()) === 0, `${scheme} · Échap referme le menu de la baguette`);

    await context.close();
  }

  // ---------------------------------------------------------------------- 8
  /**
   * LA BARRE TIENT SUR UNE LIGNE (#24424, § A, B, F, J2) — à 390 et à 320 px : aucune rangée d'outils au-dessus,
   * une ligne d'au plus 72 px (44 + marges + bord), chaque porte ENTIÈRE dans le champ et cible de 44 px, aucun débord horizontal ; au
   * focus et avec un texte la pastille de langue se lit entière, et elle seule (#24546, #26317) ; hors focus, un texte long fait monter la
   * baguette au-dessus du (+) ; la ligne n'a aucune porte emoji (iOS #24592) ; un double clic sur
   * « Envoyer » fait UNE bulle et n'ouvre rien sous le doigt (la place d'Envoyer est tenue un instant après l'envoi).
   * Fixtures seules : aucun envoi ne quitte le navigateur.
   */
  for (const width of [390, 320]) {
    const context = await browser.newContext({
      viewport: { width, height: 844 },
      colorScheme: scheme === 'light' ? 'light' : 'dark',
      reducedMotion: 'reduce',
    });
    await context.addInitScript((s) => {
      try {
        localStorage.setItem('meeshy.scheme', s);
      } catch {
        /* navigation privée */
      }
    }, scheme);
    const page = await context.newPage();
    await page.goto(`${BASE}/c/c-deploiement`, { waitUntil: 'load' });
    await page.waitForSelector('[data-composer-line]');
    await page.waitForSelector('[data-message]');

    const measure = async () => {
      await auRepos(page);
      return page.evaluate(() => {
        const line = document.querySelector('[data-composer-line]');
        const field = line.querySelector('[data-composer-field]');
        const fr = field.getBoundingClientRect();
        const visible = [...line.querySelectorAll('button')].filter((b) => {
          const r = b.getBoundingClientRect();
          return r.width > 2 && r.height > 2;
        });
        const nameOf = (b) => b.getAttribute('aria-label') ?? b.textContent?.trim() ?? b.tagName;
        const small = visible.filter((b) => {
          const r = b.getBoundingClientRect();
          return r.width < 43.5 || r.height < 43.5;
        });
        const outside = [...field.querySelectorAll('[data-composer-door], [data-composer-language]')].filter((d) => {
          const r = d.getBoundingClientRect();
          const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return r.left < fr.left - 0.5 || r.right > fr.right + 0.5 || !d.contains(hit);
        });
        return {
          toolbar: document.querySelector('[data-composer-toolbar]') !== null,
          height: Math.round(line.getBoundingClientRect().height),
          small: small.map(nameOf),
          outside: outside.map(nameOf),
          overflow: line.scrollWidth > line.clientWidth + 1 || document.documentElement.scrollWidth > window.innerWidth + 1,
          pill: field.querySelector('[data-composer-language]') !== null,
          raised: document.querySelector('[data-composer-above-add] [data-composer-door="wand"]') !== null,
          emojiDoor: line.querySelector('[data-composer-door="emoji"]') !== null,
        };
      });
    };

    for (const state of ['repos', 'focus', 'texte']) {
      if (state === 'focus') await page.locator('[aria-label="Écrire un message"]').focus();
      if (state === 'texte') await page.locator('[aria-label="Écrire un message"]').fill('Oui');
      const m = await measure();
      const tag = `${scheme} · ${width} px · ${state}`;
      expect(!m.toolbar, `${tag} · aucune rangée d'outils au-dessus de la ligne`);
      expect(m.height <= 72, `${tag} · la barre tient sur UNE ligne de 44 px, marges et bord compris (${m.height} px)`);
      expect(m.small.length === 0, `${tag} · chaque porte de la ligne tient la cible 44×44 (${m.small.join(', ') || 'toutes'})`);
      expect(m.outside.length === 0, `${tag} · chaque porte du champ y tient ENTIÈRE et reçoit le doigt (${m.outside.join(', ') || 'toutes'})`);
      expect(!m.overflow, `${tag} · aucun débord horizontal`);
      expect(m.pill === (state === 'texte'), `${tag} · la pastille de langue ${state === 'texte' ? 'paraît avec un texte' : 'n’est pas là sans texte'}`);
      expect(!m.emojiDoor, `${tag} · la ligne n'a aucune porte emoji, comme iOS (#24592)`);
      await page.screenshot({ path: join(CAPTURES, `thread-composer-line.${width}.${state}.${scheme}.png`) });
    }

    const writer = page.locator('[aria-label="Écrire un message"]');
    await writer.fill('Un texte qui dépasse douze caractères');
    await writer.blur();
    const long = await measure();
    expect(long.raised, `${scheme} · ${width} px · hors focus, un texte long fait monter la baguette au-dessus du (+)`);
    expect(long.small.length === 0 && !long.overflow, `${scheme} · ${width} px · la ligne libérée garde ses cibles et sa largeur`);
    await writer.fill('');
    await writer.blur();

    /* Le second clic tombe sur le logement tenu après l'envoi : on attend la bulle, puis on laisse au plus une seconde
       à une seconde bulle ou à un dialogue pour paraître — une absence ne s'attend pas autrement. */
    const bubbles = () => page.locator('[data-message]').count();
    const before = await bubbles();
    await writer.fill('double clic');
    await page.locator('[aria-label="Envoyer"]').dblclick();
    await page.waitForFunction((n) => document.querySelectorAll('[data-message]').length > n, before, { timeout: 3000 }).catch(() => {});
    const extra = await page
      .waitForFunction(
        (n) => document.querySelectorAll('[data-message]').length > n + 1 || document.querySelector('[role="dialog"], dialog[open], [data-composer-panel]') !== null,
        before,
        { timeout: 1000 },
      )
      .then(
        () => true,
        () => false,
      );
    const after = await bubbles();
    expect(after === before + 1, `${scheme} · ${width} px · double clic sur « Envoyer » ⇒ UNE bulle (${before} → ${after})`);
    expect(!extra, `${scheme} · ${width} px · le second clic du double clic n'envoie ni n'ouvre rien sous le doigt`);

    await context.close();
  }
}

await browser.close();
served.close();

if (failures.length > 0) {
  console.error('\n  LE CHROME DU FIL A DÉRIVÉ (#5774) :\n');
  for (const f of failures) console.error(`    · ${f}`);
  console.error('');
  process.exit(1);
}
console.log(`\n  Le chrome du fil est conforme à ConversationView.swift / MessageDayStickyOverlay.swift / ConversationScrollControlsView.swift (deux schémas).`);
console.log(`  Captures : ${join(CAPTURES, 'thread-focal-chrome-hidden.{light,dark}.png')}`);
