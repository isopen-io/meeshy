/**
 * LA VIDÉO EN PLEIN ÉCRAN, AU NAVIGATEUR (#21530) — ce que les témoins
 * unitaires ne peuvent pas dire : Chromium décode la vraie vidéo de `media-12`
 * (WebM 7 s) et c'est lui qui rend le foyer, la fin de lecture, la reprise à la
 * position, le tampon, le retour, la géométrie d'un menu sur un plateau court,
 * le défilement d'une pellicule de droite à gauche, la pastille qui avance sans
 * saut, la piste au clavier, et le mouvement de la couche (entrée, cadre,
 * sortie) avec sa version réduite. `expect` et `setScheme`
 * sont remis par l'hôte (`check-thread-states.mjs`).
 */
import { awaitCondition } from './await-fact.mjs';
import { requireRowSettled } from './check-media.mjs';
import { auRepos } from './reach-at-rest.mjs';

const VIDEO_MESSAGE_ID = 'media-12';
const VIEWER_VIDEO = '[data-media-viewer] [data-viewer-page]:not([inert]) video';

async function reachMessage(page, expect) {
  await page.waitForSelector('[data-message]');
  const scroller = page.locator('main#contenu');
  /* Vers la rangée, jamais vers le haut du fil : remontée à `scrollTop = 0`, la rangée
     présente au premier rendu (ancré en bas) quitte la fenêtre du virtualiseur. */
  for (let attempt = 1; attempt <= 40; attempt += 1) {
    const centred = await scroller.evaluate((el, id) => {
      const row = document.querySelector(`[data-message="${id}"]`);
      if (row !== null) {
        row.scrollIntoView({ block: 'center' });
        return true;
      }
      el.scrollTop = Math.max(0, el.scrollTop - el.clientHeight / 2);
      return false;
    }, VIDEO_MESSAGE_ID);
    if (await awaitCondition(page, ({ id, wanted }) => wanted && document.querySelector(`[data-message="${id}"]`) !== null, { id: VIDEO_MESSAGE_ID, wanted: centred }, { timeoutMs: 150 })) break;
  }
  await requireRowSettled(page, VIDEO_MESSAGE_ID, expect);
  const row = page.locator(`[data-message="${VIDEO_MESSAGE_ID}"]`);
  await row.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await requireRowSettled(page, VIDEO_MESSAGE_ID, expect);
  return row.locator('[data-media-tile]').filter({ has: page.locator('video') }).first();
}

async function openViewer(page, tile) {
  await tile.click({ position: { x: 10, y: 10 } });
  await page.waitForSelector('[data-media-viewer]');
  await page.waitForFunction((selector) => Number.isFinite(document.querySelector(selector)?.duration), VIEWER_VIDEO, { timeout: 8000 });
}

/* Le fait attendu est celui que le lecteur VOIT : l'élément ET le nom du bouton central, que React pose un rendu plus tard. */
const playsNow = (page, timeoutMs = 4000) =>
  awaitCondition(page, (selector) => document.querySelector(selector)?.paused === false && document.querySelector('[data-viewer-center-toggle]')?.getAttribute('aria-label') === 'Pause', VIEWER_VIDEO, { timeoutMs });
const pausedNow = (page, timeoutMs = 3000) =>
  awaitCondition(page, (selector) => document.querySelector(selector)?.paused === true && document.querySelector('[data-viewer-center-toggle]')?.getAttribute('aria-label') === 'Lire la vidéo', VIEWER_VIDEO, { timeoutMs });

const videoState = (page) =>
  page.evaluate((selector) => {
    const video = document.querySelector(selector);
    return video === null ? null : { currentTime: video.currentTime, duration: video.duration, paused: video.paused, ended: video.ended, muted: video.muted, rate: video.playbackRate };
  }, VIEWER_VIDEO);

const centerLabel = (page) => page.locator('[data-viewer-center-toggle]').getAttribute('aria-label');
const viewerCount = (page) => page.locator('[data-media-viewer]').count();

async function portrait({ browser, BASE, expect, setScheme, scheme, label }) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'fr-FR' });
  await setScheme(context, scheme);
  const page = await context.newPage();
  await page.goto(`${BASE}/c/c-medias`, { waitUntil: 'load' });
  const tile = await reachMessage(page, expect);
  await openViewer(page, tile);

  // ===== V1 — le foyer d'ouverture est la couche : Espace met en pause, puis relance, sans fermer =====
  expect(await page.evaluate(() => document.activeElement?.hasAttribute('data-media-viewer') === true), `${label} à l'ouverture sur une vidéo, le foyer est sur la visionneuse, pas sur la croix`);
  await playsNow(page);
  await page.keyboard.press('Space');
  await pausedNow(page);
  const afterSpace = await videoState(page);
  expect((await viewerCount(page)) === 1 && afterSpace?.paused === true, `${label} Espace, première frappe : la vidéo est en pause et la visionneuse reste ouverte (${JSON.stringify(afterSpace)})`);
  await page.keyboard.press('Space');
  await playsNow(page, 3000);
  expect((await videoState(page))?.paused === false, `${label} Espace de nouveau : la lecture reprend`);

  // ===== V2 — la piste se prend 5 px au-dessus de sa bande, sans basculer le plateau =====
  const bar = await page.locator('.media-transport').boundingBox();
  await page.keyboard.press('Space');
  await page.evaluate((selector) => {
    document.querySelector(selector).currentTime = 0;
  }, VIEWER_VIDEO);
  await page.mouse.move(bar.x + bar.width * 0.7, bar.y - 5);
  await page.mouse.down();
  await awaitCondition(page, () => document.querySelector('[data-media-transport-scrub]')?.getAttribute('data-shown') === 'true', null, { timeoutMs: 2000 });
  const gripped = await videoState(page);
  const bubbleShown = await page.locator('[data-media-transport-scrub]').getAttribute('data-shown');
  await page.mouse.up();
  expect(gripped !== null && Math.abs(gripped.currentTime - gripped.duration * 0.7) < 0.8, `${label} un doigt posé 5 px au-dessus de la bande déplace la lecture (${gripped?.currentTime} s sur ${gripped?.duration})`);
  expect(bubbleShown === 'true', `${label} la bulle de position paraît pendant cette prise`);
  expect((await page.locator('[data-viewer-top-bar]').getAttribute('data-chrome-yields')) === 'shown', `${label} cette prise ne bascule pas le plateau`);

  // ===== V3 — fin de lecture : le bouton reparaît « Lire », la durée est totale, un appui relance depuis le début =====
  await page.evaluate((selector) => {
    const video = document.querySelector(selector);
    video.muted = true;
    video.currentTime = Math.max(0, video.duration - 0.3);
    void video.play().catch(() => {});
  }, VIEWER_VIDEO);
  await awaitCondition(page, (selector) => document.querySelector(selector)?.ended === true, VIEWER_VIDEO, { timeoutMs: 6000 });
  await awaitCondition(page, () => document.querySelector('[data-viewer-center-toggle]')?.getAttribute('aria-label') === 'Lire la vidéo', null, { timeoutMs: 2000 });
  expect((await centerLabel(page)) === 'Lire la vidéo', `${label} à la fin, le bouton central se nomme « Lire la vidéo » (${await centerLabel(page)})`);
  expect((await page.locator('[data-viewer-center-toggle]').getAttribute('data-effaced')) === 'false', `${label} à la fin, le bouton central est visible`);
  expect((await page.locator('[data-viewer-duration="total"]').count()) === 1, `${label} à la fin, la ligne d'informations montre la durée totale`);
  await page.locator('[data-viewer-center-toggle]').click();
  await playsNow(page, 3000);
  const replayed = await videoState(page);
  expect(replayed !== null && replayed.paused === false && replayed.currentTime < 2, `${label} un appui après la fin relance depuis le début (${JSON.stringify(replayed)})`);
  const remaining = await page.locator('[data-viewer-duration="remaining"]').innerText().catch(() => '');
  expect(remaining.includes('−'), `${label} en lecture, le décompte porte « − » (« ${remaining} »)`);
  await page.evaluate((selector) => {
    document.querySelector(selector).muted = false;
  }, VIEWER_VIDEO);

  // ===== V10 — la pastille avance sans saut : sous la seconde elle a quitté 0, et deux relevés à 200 ms diffèrent =====
  const fine = () => page.evaluate(() => Number(document.querySelector('.media-transport-track')?.style.getPropertyValue('--media-transport-progress') ?? 'NaN'));
  await page.keyboard.press('Space');
  await pausedNow(page);
  await page.evaluate((selector) => {
    document.querySelector(selector).currentTime = 0;
  }, VIEWER_VIDEO);
  await awaitCondition(page, () => Number(document.querySelector('.media-transport-track')?.style.getPropertyValue('--media-transport-progress')) === 0, null, { timeoutMs: 2000 });
  await page.keyboard.press('Space');
  await playsNow(page, 3000);
  await awaitCondition(page, (selector) => (document.querySelector(selector)?.currentTime ?? 0) >= 0.4, VIEWER_VIDEO, { timeoutMs: 3000 });
  const early = await page.evaluate((selector) => ({
    time: document.querySelector(selector).currentTime,
    fine: Number(document.querySelector('.media-transport-track').style.getPropertyValue('--media-transport-progress')),
    whole: document.querySelector('.media-transport-track').getAttribute('aria-valuenow'),
    thumb: document.querySelector('.media-transport-thumb').getBoundingClientRect().left,
    track: document.querySelector('.media-transport-track').getBoundingClientRect().left,
  }), VIEWER_VIDEO);
  expect(early.time < 1 ? early.fine > 0 && early.thumb > early.track : early.fine > 0, `${label} sous la seconde, la pastille a déjà quitté 0 (${JSON.stringify(early)})`);
  const firstFine = await fine();
  await page.waitForFunction((before) => Number(document.querySelector('.media-transport-track')?.style.getPropertyValue('--media-transport-progress')) > before, firstFine, { timeout: 200 }).catch(() => {});
  const secondFine = await fine();
  expect(secondFine > firstFine, `${label} en lecture, deux relevés de la pastille à moins de 200 ms d'écart diffèrent (${firstFine} → ${secondFine})`);
  expect((await page.evaluate(() => document.querySelector('.media-transport-thumb').style.left)) === '', `${label} la pastille ne se place plus par « left »`);

  // ===== V10 bis — la position se lit sur la BARRE seule, comme iOS (#21630) : aucun anneau ne la redit =====
  const sayers = await page.evaluate(() =>
    [...document.querySelectorAll('[data-media-viewer] [aria-valuenow]')].map((el) => ({ role: el.getAttribute('role'), name: el.getAttribute('aria-label'), ring: el.closest('[data-kit-progress-ring]') !== null })),
  );
  const rings = await page.evaluate(() => [...document.querySelectorAll('[data-media-viewer] [data-kit-progress-ring]')].filter((ring) => ring.closest('[data-buffering]') === null).length);
  expect(sayers.length === 1 && sayers[0].role === 'slider' && (sayers[0].name ?? '') !== '' && !sayers[0].ring && rings === 0, `${label} en lecture, seule la barre nommée dit la position, aucun anneau hors tampon (${JSON.stringify({ sayers, rings })})`);

  // ===== V11 — à plusieurs pièces, J recule de 10 s et Maj+flèche parcourt la piste, sans paginer =====
  const pieces = await page.locator('[data-media-viewer] [data-filmstrip-item]').count();
  const indexBefore = await page.locator('[data-media-viewer]').getAttribute('data-viewer-index');
  await page.keyboard.press('Space');
  await pausedNow(page);
  await page.evaluate((selector) => {
    document.querySelector(selector).currentTime = 5;
  }, VIEWER_VIDEO);
  await page.keyboard.press('j');
  await awaitCondition(page, (selector) => (document.querySelector(selector)?.currentTime ?? 9) < 0.5, VIEWER_VIDEO, { timeoutMs: 2000 });
  const leapt = await videoState(page);
  expect(pieces > 1 && leapt !== null && leapt.currentTime < 0.5, `${label} à ${pieces} pièces, J recule de 10 s (${leapt?.currentTime} s)`);
  await page.keyboard.press('Shift+ArrowRight');
  await awaitCondition(page, (selector) => (document.querySelector(selector)?.currentTime ?? 0) > 5, VIEWER_VIDEO, { timeoutMs: 2000 });
  expect(((await videoState(page))?.currentTime ?? 0) > 5, `${label} Maj+flèche droite avance sur la piste`);
  expect((await page.locator('[data-media-viewer]').getAttribute('data-viewer-index')) === indexBefore, `${label} ces touches ne tournent pas la page`);
  await page.evaluate((selector) => {
    document.querySelector(selector).currentTime = 1;
  }, VIEWER_VIDEO);

  // ===== V12 — le tap qui bascule le plateau anime le cadre, qui finit dans la boîte du plein cadre =====
  const frameBox = () => page.evaluate(() => {
    const rect = document.querySelector('.media-viewer-track-frame').getBoundingClientRect();
    return { top: Math.round(rect.top), height: Math.round(rect.height) };
  });
  const carded = await frameBox();
  const stage = await page.locator('.media-viewer-track-frame').boundingBox();
  await page.mouse.click(stage.x + stage.width / 2, stage.y + stage.height * 0.25);
  const flipping = await page.evaluate(() => document.querySelector('.media-viewer-track-frame').getAnimations().length);
  expect(flipping > 0, `${label} juste après le tap, le cadre est en mouvement (${flipping} animation)`);
  await awaitCondition(page, () => document.querySelector('.media-viewer-track-frame').getAnimations().length === 0, null, { timeoutMs: 2000 });
  const full = await frameBox();
  expect(full.top === 0 && full.height > carded.height, `${label} à la fin, le cadre occupe le plein cadre (${JSON.stringify(carded)} → ${JSON.stringify(full)})`);
  await page.mouse.click(stage.x + stage.width / 2, stage.y + stage.height * 0.25);
  await awaitCondition(page, () => document.querySelector('[data-viewer-top-bar]')?.getAttribute('data-chrome-yields') === 'shown', null, { timeoutMs: 2000 });

  // ===== V13 — réagir se lit sur le plateau : le badge paraît avec l'émoji choisi =====
  if ((await page.locator('[data-media-viewer] [data-viewer-action="react"]').count()) > 0) {
    await page.locator('[data-media-viewer] [data-viewer-action="react"]').click();
    const first = page.locator('[data-viewer-reactions] [data-viewer-reaction]').first();
    const emoji = await first.getAttribute('data-viewer-reaction');
    await first.click();
    const shownBadge = await awaitCondition(page, (picked) => document.querySelector('[data-media-viewer] [data-viewer-stage] [data-attachment-reactions]')?.textContent?.includes(picked) === true, emoji, { timeoutMs: 1500 });
    expect(shownBadge, `${label} choisir ${emoji} fait paraître le badge de réactions sur le plateau`);
    expect((await page.locator('[data-media-viewer] [data-viewer-action="react"] [data-viewer-contour]').count()) === 1, `${label} le disque « Réagir » garde son contour`);
    const pausedCentre = await page.locator('[data-viewer-center-toggle]').getAttribute('data-effaced');
    expect(pausedCentre === 'false', `${label} en portrait, le bouton central reste visible (${pausedCentre})`);
  }

  // ===== V4 — Échap ferme la visionneuse en fondu ; le retour aussi, sans quitter la conversation =====
  await page.keyboard.press('Escape');
  const leavingNow = await page.evaluate(() => document.querySelector('[data-media-viewer]')?.getAttribute('data-leaving') ?? null);
  expect(leavingNow === 'close', `${label} juste après Échap, la couche est encore montée et sort en fondu (${leavingNow})`);
  await page.waitForSelector('[data-media-viewer]', { state: 'detached', timeout: 3000 }).catch(() => {});
  expect((await viewerCount(page)) === 0, `${label} Échap ferme la visionneuse`);
  await tile.click({ position: { x: 10, y: 10 } });
  await page.waitForSelector('[data-media-viewer]');
  await page.waitForFunction((selector) => (document.querySelector(selector)?.readyState ?? 0) >= 1, VIEWER_VIDEO, { timeout: 8000 });
  expect((await page.locator('[data-media-viewer][data-enters]').count()) === 1, `${label} rouverte depuis la tuile, la couche entre en mouvement`);

  // ===== V14 — glissée vers le bas au-delà du seuil, la scène poursuit sa descente jusqu'au démontage =====
  const drag = await page.locator('.media-viewer-track-frame').boundingBox();
  await page.evaluate(() => {
    const frame = document.querySelector('.media-viewer-track-frame');
    window.__frameCameBack = false;
    window.__frameWatched = false;
    new MutationObserver(() => {
      if (frame.style.transform !== '') window.__frameWatched = true;
      else if (window.__frameWatched && document.body.contains(frame)) window.__frameCameBack = true;
    }).observe(frame, { attributes: true, attributeFilter: ['style'] });
  });
  await page.mouse.move(drag.x + drag.width / 2, drag.y + drag.height * 0.2);
  await page.mouse.down();
  await page.mouse.move(drag.x + drag.width / 2, drag.y + drag.height * 0.2 + 120, { steps: 4 });
  await page.mouse.move(drag.x + drag.width / 2, drag.y + drag.height * 0.2 + 260, { steps: 4 });
  await page.mouse.up();
  const dragged = await page.evaluate(() => ({ leaving: document.querySelector('[data-media-viewer]')?.getAttribute('data-leaving') ?? null, transform: document.querySelector('.media-viewer-track-frame')?.style.transform ?? null }));
  expect(dragged.leaving === 'drag' && /translateY\(/.test(dragged.transform ?? ''), `${label} relâchée au-delà du seuil, la couche sort et la scène descend encore (${JSON.stringify(dragged)})`);
  await page.waitForSelector('[data-media-viewer]', { state: 'detached', timeout: 3000 }).catch(() => {});
  expect((await viewerCount(page)) === 0, `${label} le glissé ferme la visionneuse`);
  expect((await page.evaluate(() => window.__frameWatched === true && window.__frameCameBack === false)), `${label} la scène n'est jamais revenue à sa place avant le démontage`);

  // ===== V5 — reprise : la visionneuse reprend à l'image où la tuile en était, et la retrouve à la réouverture =====
  await tile.locator('[data-video-control="play-pause"]').click();
  await page.waitForFunction(
    (id) => (document.querySelector(`[data-message="${id}"] [data-media-tile] video`)?.currentTime ?? 0) > 1.5,
    VIDEO_MESSAGE_ID,
    { timeout: 8000 },
  ).catch(() => {});
  // ===== V5 bis — les contrôles de tête de la tuile sont le verre du kit : 36 visibles, 44 sous le doigt (#21550) =====
  const head = await page.evaluate((id) =>
    ['expand', 'mute'].map((name) => {
      const control = document.querySelector(`[data-message="${id}"] [data-media-tile] [data-video-control="${name}"]`);
      if (control === null) return { name, missing: true };
      const box = control.getBoundingClientRect();
      const hits = (x, y) => document.elementFromPoint(x, y)?.closest(`[data-video-control="${name}"]`) === control;
      const outside = name === 'expand' ? box.right + 3 : box.left - 3;
      return { name, width: Math.round(box.width), height: Math.round(box.height), kit: control.classList.contains('kit-btn'), slack: hits(outside, box.top + box.height / 2) && hits(box.left + box.width / 2, box.bottom + 3) };
    }),
  VIDEO_MESSAGE_ID);
  expect(head.every((control) => control.kit && control.width === 36 && control.height === 36 && control.slack), `${label} sur la tuile, plein écran et son sont le verre du kit en 36, touchés jusqu'à 44 (${JSON.stringify(head)})`);
  await tile.locator('[data-video-control="expand"]').click();
  await page.waitForSelector('[data-media-viewer]');
  const tileAt = await page.evaluate((id) => document.querySelector(`[data-message="${id}"] [data-media-tile] video`).currentTime, VIDEO_MESSAGE_ID);
  await page.waitForFunction((selector) => (document.querySelector(selector)?.readyState ?? 0) >= 1, VIEWER_VIDEO, { timeout: 8000 });
  await page.keyboard.press('Space');
  await pausedNow(page);
  const resumed = await videoState(page);
  expect(tileAt > 1 && resumed !== null && resumed.currentTime >= tileAt - 0.5 && resumed.currentTime <= tileAt + 1.5, `${label} la visionneuse reprend là où la tuile lisait (tuile ${tileAt} s, visionneuse ${resumed?.currentTime} s)`);
  await page.goBack();
  await page.waitForSelector('[data-media-viewer]', { state: 'detached', timeout: 3000 }).catch(() => {});
  expect((await viewerCount(page)) === 0 && page.url().endsWith('/c/c-medias'), `${label} le retour ferme la visionneuse et laisse la conversation (${page.url()})`);
  await tile.locator('[data-video-control="expand"]').click();
  await page.waitForSelector('[data-media-viewer]');
  await page.waitForFunction((selector) => (document.querySelector(selector)?.readyState ?? 0) >= 1, VIEWER_VIDEO, { timeout: 8000 });
  await page.keyboard.press('Space');
  await pausedNow(page);
  const reopened = await videoState(page);
  expect(reopened !== null && Math.abs(reopened.currentTime - tileAt) <= 1.5, `${label} rouverte, la vidéo tient sa position (${reopened?.currentTime} s pour ${tileAt} s)`);

  // ===== V6 — le muet de la tuile est celui de la visionneuse =====
  await page.locator('[data-viewer-video-controls] [data-viewer-action="mute"]').click();
  await page.keyboard.press('Escape');
  await page.waitForSelector('[data-media-viewer]', { state: 'detached', timeout: 3000 }).catch(() => {});
  expect(await page.evaluate((id) => document.querySelector(`[data-message="${id}"] [data-media-tile] video`).muted, VIDEO_MESSAGE_ID), `${label} le son coupé en plein écran est coupé sur la tuile du fil`);
  await context.close();
}

async function buffering({ browser, BASE, expect, setScheme, scheme, label }) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'fr-FR' });
  await setScheme(context, scheme);
  const page = await context.newPage();
  await page.goto(`${BASE}/c/c-medias`, { waitUntil: 'load' });
  const tile = await reachMessage(page, expect);
  await openViewer(page, tile);

  // ===== V9 — le tampon : la vidéo de la maquette est embarquée (`data:`), donc ses octets sont resservis
  // par une adresse RETENUE 1,5 s. C'est Chromium qui émet `waiting`, puis `playing`. =====
  const bytes = await page.evaluate(async (selector) => {
    const buffer = await (await fetch(document.querySelector(selector).currentSrc)).arrayBuffer();
    return Array.from(new Uint8Array(buffer));
  }, VIEWER_VIDEO);
  await page.route('**/__video-lente.webm', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.fulfill({ status: 200, contentType: 'video/webm', body: Buffer.from(bytes) });
  });
  await page.evaluate((selector) => {
    const video = document.querySelector(selector);
    video.muted = true;
    video.src = '/__video-lente.webm';
    void video.play().catch(() => {});
  }, VIEWER_VIDEO);
  const appeared = await page.waitForSelector('[data-media-viewer] [data-buffering]', { timeout: 1400 }).then(() => true).catch(() => false);
  expect(appeared, `${label} une vidéo dont les octets tardent montre l'anneau de tampon`);
  const ring = await page.evaluate(() => {
    const centre = (selector) => {
      const rect = document.querySelector(selector)?.getBoundingClientRect();
      return rect === undefined ? null : { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    };
    return { ring: centre('[data-media-viewer] [data-buffering]'), button: centre('[data-viewer-center-toggle]') };
  });
  expect(
    ring.ring !== null && ring.button !== null && Math.abs(ring.ring.x - ring.button.x) <= 1 && Math.abs(ring.ring.y - ring.button.y) <= 1,
    `${label} l'anneau de tampon entoure le bouton central (${JSON.stringify(ring)})`,
  );
  const left = await page.waitForSelector('[data-media-viewer] [data-buffering]', { state: 'detached', timeout: 8000 }).then(() => true).catch(() => false);
  expect(left, `${label} l'anneau de tampon part quand l'image arrive`);
  expect((await videoState(page))?.paused === false, `${label} après le tampon, la lecture a repris seule`);
  await context.close();
}

async function shortStage({ browser, BASE, expect, setScheme, scheme, label, viewport }) {
  const context = await browser.newContext({ viewport, locale: 'fr-FR' });
  await setScheme(context, scheme);
  const page = await context.newPage();
  await page.goto(`${BASE}/c/c-medias`, { waitUntil: 'load' });
  const tile = await reachMessage(page, expect);
  await openViewer(page, tile);
  const size = `${viewport.width}×${viewport.height}`;

  // ===== V7 — un seul « ⋯ », dans la colonne ; son menu tient dans la fenêtre et chaque ligne s'atteint =====
  const buttons = page.locator('[data-media-viewer] [data-viewer-menu-button]');
  await buttons.first().waitFor({ state: 'visible', timeout: 4000 });
  await awaitCondition(page, () => document.querySelector('[data-viewer-video-controls] [data-viewer-action="mute"]') !== null && document.querySelector('[data-media-viewer] [data-viewer-action="more"]') !== null, null, { timeoutMs: 4000 });
  expect((await buttons.count()) === 1, `${label} ${size} : un seul « ⋯ » à l'écran (${await buttons.count()})`);
  expect((await page.locator('[data-viewer-top-bar] [data-viewer-menu-button]').count()) === 0, `${label} ${size} : la barre haute ne porte pas de menu sur une vidéo`);
  await buttons.first().click();
  await page.waitForSelector('[data-viewer-menu]');
  await awaitCondition(page, () => document.querySelector('[data-viewer-menu]')?.getAnimations().every((animation) => animation.playState === 'finished') === true, null, { timeoutMs: 2000 });
  await auRepos(page);
  const menu = await page.evaluate(() => {
    const box = document.querySelector('[data-viewer-menu]');
    const rect = box.getBoundingClientRect();
    const items = Array.from(box.querySelectorAll('[data-viewer-menu-item]')).map((item) => {
      const r = item.getBoundingClientRect();
      return { key: item.getAttribute('data-viewer-menu-item'), top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height };
    });
    return { top: rect.top, bottom: rect.bottom, height: window.innerHeight, width: window.innerWidth, scrolls: box.scrollHeight > box.clientHeight + 1, items };
  });
  expect(menu.top >= 0 && menu.bottom <= menu.height, `${label} ${size} : le menu tient dans la fenêtre (${menu.top} → ${menu.bottom} sur ${menu.height})`);
  expect(!menu.scrolls, `${label} ${size} : le menu ne défile pas`);
  expect(
    menu.items.length >= 5 && menu.items.every((item) => item.top >= -0.5 && item.bottom <= menu.height + 0.5 && item.left >= -0.5 && item.right <= menu.width + 0.5),
    `${label} ${size} : chaque entrée du menu est dans la fenêtre sans défilement préalable (${JSON.stringify(menu.items.map((item) => [item.key, Math.round(item.top), Math.round(item.bottom)]))})`,
  );
  expect(menu.items[0]?.key === 'save', `${label} ${size} : le menu commence par Enregistrer (${menu.items.map((item) => item.key).join(', ')})`);
  const chips = menu.items.filter((item) => item.key.startsWith('speed-'));
  expect(chips.length === 5 && chips.every((chip) => Math.abs(chip.top - chips[0].top) < 1 && chip.width >= 43.5 && chip.height >= 43.5), `${label} ${size} : les cinq vitesses tiennent sur une rangée de puces de 44 (${JSON.stringify(chips.map((chip) => [chip.key, Math.round(chip.width), Math.round(chip.top)]))})`);
  await page.locator('[data-viewer-menu-item="speed-1.25"]').click();
  expect((await videoState(page))?.rate === 1.25, `${label} ${size} : une vitesse de la rangée se choisit`);
  await awaitCondition(page, () => document.querySelector('[data-media-viewer] [data-viewer-action="more"] .viewer-disc')?.classList.contains('viewer-disc-pop') === true, null, { timeoutMs: 1500 });
  expect(await page.evaluate(() => document.querySelector('[data-media-viewer] [data-viewer-action="more"] .viewer-disc')?.classList.contains('viewer-disc-pop') === true), `${label} ${size} : le disque « ⋯ » rebondit quand la vitesse change`);

  // ===== V15 — la traînée d'émojis ouverte efface le bouton central : deux verres ne se chevauchent pas =====
  if ((await page.locator('[data-media-viewer] [data-viewer-action="react"]').count()) > 0) {
    await page.evaluate(() => document.querySelector('[data-media-viewer]').focus());
    await page.keyboard.press('Space');
    await pausedNow(page);
    expect((await page.locator('[data-viewer-center-toggle]').getAttribute('data-effaced')) === 'false', `${label} ${size} : en pause, le bouton central est visible`);
    await page.locator('[data-media-viewer] [data-viewer-action="react"]').click();
    await page.waitForSelector('[data-viewer-reactions]');
    await awaitCondition(page, () => getComputedStyle(document.querySelector('[data-viewer-center-toggle]')).opacity === '0', null, { timeoutMs: 1500 });
    const overlap = await page.evaluate(() => {
      const centre = document.querySelector('[data-viewer-center-toggle]');
      const tray = document.querySelector('[data-viewer-reactions]').getBoundingClientRect();
      const box = centre.getBoundingClientRect();
      const crosses = !(tray.right <= box.left || tray.left >= box.right || tray.bottom <= box.top || tray.top >= box.bottom);
      return { crosses, opacity: getComputedStyle(centre).opacity, inert: centre.inert === true };
    });
    expect(overlap.opacity === '0' && overlap.inert, `${label} ${size} : traînée ouverte, le bouton central s'efface, inerte : deux verres ne se recoupent pas (${JSON.stringify(overlap)})`);
    await page.locator('[data-media-viewer] [data-viewer-action="react"]').click();
    await awaitCondition(page, () => document.querySelector('[data-viewer-center-toggle]')?.getAttribute('data-effaced') === 'false', null, { timeoutMs: 1500 });
    expect((await page.locator('[data-viewer-center-toggle]').getAttribute('data-effaced')) === 'false', `${label} ${size} : traînée refermée, le bouton central revient`);
  }
  await context.close();
}

/** Le glissé de la pellicule en cours (#21631) : l'écart de départ et les propriétés animées, ou `null` sans glissé. */
const filmstripGlide = (page) =>
  awaitCondition(page, () => (document.querySelector('[data-media-viewer] [data-filmstrip-reel]')?.getAnimations().length ?? 0) > 0, null, { timeoutMs: 1500 }).then(() =>
    page.evaluate(() => {
      const animation = document.querySelector('[data-media-viewer] [data-filmstrip-reel]')?.getAnimations()[0];
      const frames = animation?.effect?.getKeyframes() ?? [];
      if (frames.length === 0) return null;
      const animated = [...new Set(frames.flatMap((frame) => Object.keys(frame).filter((key) => !['offset', 'easing', 'composite', 'computedOffset'].includes(key))))];
      return { from: String(frames[0].transform ?? ''), animated };
    }),
  );

async function filmstripRecenters({ browser, BASE, expect, setScheme, scheme, label }) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'fr-FR' });
  await setScheme(context, scheme);
  const page = await context.newPage();
  await page.goto(`${BASE}/c/c-medias`, { waitUntil: 'load' });
  const tile = await reachMessage(page, expect);
  await openViewer(page, tile);
  await page.locator('[data-media-viewer] [data-filmstrip-item][aria-current="true"]').waitFor({ state: 'attached', timeout: 4000 });

  // ===== V17 — changer de page fait GLISSER la pellicule vers sa vignette, en transform seul (#21551, #21631) =====
  await page.locator('[data-media-viewer] [data-filmstrip]').evaluate((el) => {
    el.scrollLeft = 0;
  });
  await awaitCondition(page, () => document.querySelector('[data-media-viewer]')?.getAttribute('data-viewer-index') === '0', null, { timeoutMs: 2000 });
  await page.keyboard.press('ArrowRight');
  const glide = await filmstripGlide(page);
  expect(glide !== null && /^translateX\(\d/.test(glide.from) && glide.animated.join() === 'transform', `${label} la pellicule glisse vers la vignette suivante, en transform seul (${JSON.stringify(glide)})`);
  expect((await page.locator('[data-media-viewer]').getAttribute('data-viewer-index')) === '1', `${label} le glissé de la pellicule ne choisit aucune page au passage`);
  await context.close();
}

async function rightToLeft({ browser, BASE, expect, setScheme, scheme, label }) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ar' });
  await setScheme(context, scheme);
  const page = await context.newPage();
  await page.goto(`${BASE}/c/c-medias`, { waitUntil: 'load' });
  const tile = await reachMessage(page, expect);
  await openViewer(page, tile);
  await page.locator('[data-media-viewer] [data-filmstrip-item][aria-current="true"]').waitFor({ state: 'attached', timeout: 4000 });

  // ===== V8 — de droite à gauche, la vignette courante est dans la fenêtre et la pellicule choisit en défilant =====
  const strip = await page.evaluate(() => {
    const current = document.querySelector('[data-media-viewer] [data-filmstrip-item][aria-current="true"]');
    const rect = current?.getBoundingClientRect();
    return { dir: document.documentElement.dir, left: rect?.left, right: rect?.right, width: window.innerWidth, index: document.querySelector('[data-media-viewer]').getAttribute('data-viewer-index') };
  });
  expect(strip.dir === 'rtl', `${label} l'arabe écrit de droite à gauche (${strip.dir})`);
  expect(strip.left !== undefined && strip.left >= 0 && strip.right <= strip.width, `${label} en arabe, la vignette courante est dans la fenêtre (${JSON.stringify(strip)})`);
  await page.locator('[data-media-viewer] [data-filmstrip]').evaluate((el) => {
    el.scrollLeft = 0;
  });
  await page.waitForFunction(() => document.querySelector('[data-media-viewer]')?.getAttribute('data-viewer-index') === '0', null, { timeout: 2000 }).catch(() => {});
  expect((await page.locator('[data-media-viewer]').getAttribute('data-viewer-index')) === '0', `${label} en arabe, ramener la pellicule à son début choisit la première pièce`);
  if (strip.index !== '0') {
    await page.keyboard.press('ArrowLeft');
    const glide = await filmstripGlide(page);
    expect(glide !== null && /^translateX\(-/.test(glide.from), `${label} en arabe, la pellicule glisse dans l'autre sens (${JSON.stringify(glide)})`);
    await awaitCondition(
      page,
      () => {
        const rect = document.querySelector('[data-media-viewer][data-viewer-index="1"] [data-filmstrip-item][aria-current="true"]')?.getBoundingClientRect();
        return rect !== undefined && rect.left >= 0 && rect.right <= window.innerWidth;
      },
      null,
      { timeoutMs: 2000 },
    );
    const back = await page.evaluate(() => {
      const rect = document.querySelector('[data-media-viewer] [data-filmstrip-item][aria-current="true"]')?.getBoundingClientRect();
      return { left: rect?.left, right: rect?.right, width: window.innerWidth };
    });
    expect(back.left !== undefined && back.left >= 0 && back.right <= back.width, `${label} en arabe, la vignette suivante vient sous la tête de lecture (${JSON.stringify(back)})`);
  }
  await context.close();
}

async function reducedMotion({ browser, BASE, expect, setScheme, scheme, label }) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'fr-FR', reducedMotion: 'reduce' });
  await setScheme(context, scheme);
  const page = await context.newPage();
  await page.goto(`${BASE}/c/c-medias`, { waitUntil: 'load' });
  const tile = await reachMessage(page, expect);
  await openViewer(page, tile);

  // ===== V16 — sous « Réduire les animations » : ni entrée, ni cadre animé, et la fermeture est immédiate =====
  expect((await page.locator('[data-media-viewer][data-enters]').count()) === 0, `${label} mouvement réduit : la couche paraît sans entrée animée`);
  const stage = await page.locator('.media-viewer-track-frame').boundingBox();
  await page.mouse.click(stage.x + stage.width / 2, stage.y + stage.height * 0.25);
  expect((await page.evaluate(() => document.querySelector('.media-viewer-track-frame').getAnimations().length)) === 0, `${label} mouvement réduit : le cadre change de boîte sans animation`);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowLeft');
  expect((await page.evaluate(() => document.querySelector('[data-media-viewer] [data-filmstrip-reel]')?.getAnimations().length ?? 0)) === 0, `${label} mouvement réduit : la pellicule change de vignette sans glisser`);
  await page.keyboard.press('Escape');
  expect((await viewerCount(page)) === 0, `${label} mouvement réduit : Échap ferme sans délai`);
  await context.close();
}

export async function checkVideoFullscreen({ browser, BASE, expect, setScheme, scheme }) {
  const label = `[plein écran vidéo/${scheme}]`;
  await portrait({ browser, BASE, expect, setScheme, scheme, label });
  await buffering({ browser, BASE, expect, setScheme, scheme, label });
  await shortStage({ browser, BASE, expect, setScheme, scheme, label, viewport: { width: 844, height: 390 } });
  await shortStage({ browser, BASE, expect, setScheme, scheme, label, viewport: { width: 800, height: 360 } });
  await filmstripRecenters({ browser, BASE, expect, setScheme, scheme, label });
  await rightToLeft({ browser, BASE, expect, setScheme, scheme, label });
  await reducedMotion({ browser, BASE, expect, setScheme, scheme, label });
}
