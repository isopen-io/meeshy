/**
 * LA VIDÉO EN PLEIN ÉCRAN, AU NAVIGATEUR (#21530) — ce que les témoins
 * unitaires ne peuvent pas dire : Chromium décode la vraie vidéo de `media-12`
 * (WebM 7 s) et c'est lui qui rend le foyer, la fin de lecture, la reprise à la
 * position, le tampon, le retour, la géométrie d'un menu sur un plateau court
 * et le défilement d'une pellicule de droite à gauche. `expect` et `setScheme`
 * sont remis par l'hôte (`check-thread-states.mjs`).
 */
import { awaitCondition } from './await-fact.mjs';
import { requireRowSettled } from './check-media.mjs';

const VIDEO_MESSAGE_ID = 'media-12';
const VIEWER_VIDEO = '[data-media-viewer] [data-viewer-page]:not([inert]) video';

async function reachMessage(page, expect) {
  await page.waitForSelector('[data-message]');
  const scroller = page.locator('main#contenu');
  for (let attempt = 1; attempt <= 40; attempt += 1) {
    await scroller.evaluate((el) => {
      el.scrollTop = 0;
    });
    if (await awaitCondition(page, (id) => document.querySelector(`[data-message="${id}"]`) !== null, VIDEO_MESSAGE_ID, { timeoutMs: 150 })) break;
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

  // ===== V4 — Échap ferme la visionneuse ; le retour aussi, sans quitter la conversation =====
  await page.keyboard.press('Escape');
  await page.waitForSelector('[data-media-viewer]', { state: 'detached', timeout: 3000 }).catch(() => {});
  expect((await viewerCount(page)) === 0, `${label} Échap ferme la visionneuse`);

  // ===== V5 — reprise : la visionneuse reprend à l'image où la tuile en était, et la retrouve à la réouverture =====
  await tile.locator('[data-video-control="play-pause"]').click();
  await page.waitForFunction(
    (id) => (document.querySelector(`[data-message="${id}"] [data-media-tile] video`)?.currentTime ?? 0) > 1.5,
    VIDEO_MESSAGE_ID,
    { timeout: 8000 },
  ).catch(() => {});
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
  const menu = await page.evaluate(() => {
    const box = document.querySelector('[data-viewer-menu]');
    const rect = box.getBoundingClientRect();
    const items = Array.from(box.querySelectorAll('[data-viewer-menu-item]')).map((item) => {
      item.scrollIntoView({ block: 'nearest' });
      const r = item.getBoundingClientRect();
      return { key: item.getAttribute('data-viewer-menu-item'), top: r.top, bottom: r.bottom };
    });
    return { top: rect.top, bottom: rect.bottom, height: window.innerHeight, items };
  });
  expect(menu.top >= 0 && menu.bottom <= menu.height, `${label} ${size} : le menu tient dans la fenêtre (${menu.top} → ${menu.bottom} sur ${menu.height})`);
  expect(
    menu.items.length >= 5 && menu.items.every((item) => item.top >= menu.top - 0.5 && item.bottom <= menu.bottom + 0.5),
    `${label} ${size} : chaque ligne du menu s'atteint, après défilement interne si besoin (${JSON.stringify(menu.items)})`,
  );
  expect(menu.items[0]?.key === 'speed-1', `${label} ${size} : le menu commence par les vitesses (${menu.items.map((item) => item.key).join(', ')})`);
  await page.locator('[data-viewer-menu-item="speed-1"]').scrollIntoViewIfNeeded();
  await page.locator('[data-viewer-menu-item="speed-1.25"]').click();
  expect((await videoState(page))?.rate === 1.25, `${label} ${size} : la première vitesse du menu se choisit`);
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

export async function checkVideoFullscreen({ browser, BASE, expect, setScheme, scheme }) {
  const label = `[plein écran vidéo/${scheme}]`;
  await portrait({ browser, BASE, expect, setScheme, scheme, label });
  await buffering({ browser, BASE, expect, setScheme, scheme, label });
  await shortStage({ browser, BASE, expect, setScheme, scheme, label, viewport: { width: 844, height: 390 } });
  await shortStage({ browser, BASE, expect, setScheme, scheme, label, viewport: { width: 800, height: 360 } });
  await rightToLeft({ browser, BASE, expect, setScheme, scheme, label });
}
