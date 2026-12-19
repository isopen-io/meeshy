/**
 * T1-T6 — LA BARRE DE LECTURE DE LA VISIONNEUSE (#6359, #9577, #9578), AU NAVIGATEUR.
 * Depuis #9578, la barre COLLE sous la scène et la colonne d'actions flotte
 * SUR la scène, à son bord de fin, sans lui prendre de hauteur (T1 ter).
 * Depuis #9577, la barre ne porte que la piste, d'un bord à l'autre de
 * l'écran ; le muet et « ⋯ » vivent dans la colonne d'actions
 * (`[data-viewer-video-controls]`) et la durée sur la ligne d'informations. Les
 * témoins unitaires (`media-transport.test.tsx`, `media-viewer.test.tsx`)
 * posent la durée et la position à la main ; ici, c'est Chromium qui décode
 * la vraie vidéo de `media-12` (WebM 7 s, `fixtures-media-grid.ts`) et qui dit
 * où en est la lecture.
 *
 * Fichier À PART de `check-media-grid.mjs` : la grille et la barre sont deux
 * lots, et deux sessions y écrivent (#6303 porte la colonne d'actions de la
 * même visionneuse). `expect` et `setScheme` sont REMIS par l'hôte, jamais
 * redéfinis. `waitForRowSettled` vient de `check-media.mjs`.
 */
import { awaitCondition } from './await-fact.mjs';
import { requireRowSettled } from './check-media.mjs';
import { auRepos } from './reach-at-rest.mjs';

const TRIPLE_VIDEO_ID = 'media-12';

async function scrollUntilMounted(page, scroller, id) {
  for (let attempt = 1; attempt <= 40; attempt += 1) {
    const mounted = await page.evaluate((mid) => document.querySelector(`[data-message="${mid}"]`) !== null, id);
    if (mounted) return;
    await scroller.evaluate((el) => {
      el.scrollTop = 0;
    });
    await page.waitForTimeout(150);
  }
}

const viewerVideoState = (page) =>
  page.evaluate(() => {
    const video = document.querySelector('[data-media-viewer] [data-viewer-page] video');
    if (video === null) return null;
    return { currentTime: video.currentTime, duration: video.duration, muted: video.muted, playbackRate: video.playbackRate };
  });

const topCorridorOpacity = (page) =>
  page.evaluate(() => getComputedStyle(document.querySelector('[data-media-viewer] > div')).opacity);

export async function checkViewerVideoTransport({ browser, BASE, expect, setScheme, scheme }) {
  const label = `[transport/${scheme}]`;
  // La barre parle la LANGUE D'INTERFACE (catalogue `media.video.*`), résolue
  // depuis la langue du navigateur : sans locale posée, Chromium dit `en-US`
  // et ses libellés seraient anglais. Les témoins ci-dessous visent le
  // français, donc la locale est FIXÉE, jamais laissée à la machine.
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'fr-FR' });
  await setScheme(context, scheme);
  const page = await context.newPage();
  await page.goto(`${BASE}/c/c-medias`, { waitUntil: 'load' });
  await page.waitForSelector('[data-message]');

  const scroller = page.locator('main#contenu');
  await scrollUntilMounted(page, scroller, TRIPLE_VIDEO_ID);
  await requireRowSettled(page, TRIPLE_VIDEO_ID, expect);
  const row = page.locator(`[data-message="${TRIPLE_VIDEO_ID}"]`);
  await row.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await requireRowSettled(page, TRIPLE_VIDEO_ID, expect);

  // La tuile vidéo ouvre la visionneuse sur un tap HORS de son bouton central
  // (`VideoTile.onExpand`) ; le centre, lui, lit la vidéo sur place. Playwright
  // clique au CENTRE d'un élément par défaut : on vise donc un coin.
  await row.locator('[data-media-tile]').filter({ has: page.locator('video') }).first().click({ position: { x: 10, y: 10 } });
  await page.waitForSelector('[data-media-viewer]');

  // ===== T1 — une fois la vidéo décodée, la piste vit dans le couloir bas, jamais sur le média =====
  const slider = page.locator('[data-viewer-transport-slot] [role="slider"]');
  await slider.waitFor({ state: 'visible', timeout: 8000 });
  expect(
    (await page.locator('[data-media-viewer] [data-viewer-page] [role="slider"]').count()) === 0,
    `${label} la piste n'est jamais posée sur le média`,
  );
  // ===== T1 bis (#9577) — la piste prend toute la largeur de l'écran, au-dessus de la ligne d'informations et de la pellicule =====
  await auRepos(page);
  const geometry = await page.evaluate(() => {
    const rectOf = (selector) => {
      const el = document.querySelector(selector);
      if (el === null) return null;
      const rect = el.getBoundingClientRect();
      return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
    };
    return {
      viewport: window.innerWidth,
      slider: rectOf('[data-viewer-transport-slot] [role="slider"]'),
      info: rectOf('[data-media-viewer] [data-viewer-meta]'),
      strip: rectOf('[data-media-viewer] [data-filmstrip-item]'),
      stage: rectOf('[data-media-viewer] .media-viewer-track-frame'),
      slot: rectOf('[data-viewer-transport-slot]'),
      layer: rectOf('[data-media-viewer]'),
      top: rectOf('[data-viewer-top-bar]'),
      bottom: rectOf('[data-viewer-bottom-bar]'),
      column: rectOf('[data-viewer-stage-rail]'),
      columnButtons: Array.from(document.querySelectorAll('[data-viewer-stage-rail] button')).map((b) => {
        const rect = b.getBoundingClientRect();
        return { width: rect.width, height: rect.height, bottom: rect.bottom };
      }),
      actionsInCorridor: document.querySelectorAll('[data-viewer-bottom-bar] [data-viewer-action]').length,
    };
  });
  expect(
    geometry.slider !== null && geometry.slider.left <= 0.5 && geometry.slider.right >= geometry.viewport - 0.5,
    `${label} la piste va d'un bord à l'autre de l'écran (${JSON.stringify(geometry.slider)} pour ${geometry.viewport})`,
  );
  expect(
    geometry.slider !== null && geometry.stage !== null && geometry.info !== null && geometry.strip !== null &&
      geometry.stage.bottom <= geometry.slider.top + 0.5 && geometry.slider.bottom <= geometry.info.top + 0.5 && geometry.info.bottom <= geometry.strip.top + 0.5,
    `${label} de haut en bas : scène, piste, ligne d'informations, pellicule (${JSON.stringify(geometry)})`,
  );
  // ===== T1 ter (#9578) — la barre COLLE sous la scène ; la colonne d'actions flotte SUR la scène, sans lui prendre de hauteur =====
  expect(
    geometry.slot !== null && geometry.stage !== null && Math.abs(geometry.slot.top - geometry.stage.bottom) <= 1,
    `${label} la barre de progression commence au pixel où la scène finit (scène ${geometry.stage?.bottom}, barre ${geometry.slot?.top})`,
  );
  expect(
    geometry.column !== null && geometry.stage !== null &&
      geometry.column.top >= geometry.stage.top - 0.5 && geometry.column.bottom <= geometry.stage.bottom + 0.5 &&
      geometry.column.right <= geometry.viewport + 0.5,
    `${label} la colonne d'actions est posée SUR la scène, à son bord de fin (${JSON.stringify(geometry.column)} dans ${JSON.stringify(geometry.stage)})`,
  );
  expect(geometry.actionsInCorridor === 0, `${label} aucune action ne vit dans le couloir bas (${geometry.actionsInCorridor})`);
  expect(
    geometry.layer !== null && geometry.top !== null && geometry.bottom !== null && geometry.stage !== null &&
      Math.abs(geometry.stage.bottom - geometry.stage.top - (geometry.bottom.top - geometry.top.bottom)) <= 1,
    `${label} la scène prend toute la hauteur entre les deux couloirs : la colonne ne lui retranche rien (${JSON.stringify({ stage: geometry.stage, top: geometry.top, bottom: geometry.bottom })})`,
  );
  /* `TAP_FLOOR - 0.5`, LA MÊME TOLÉRANCE QU'EN #18607 (#21683). `getBoundingClientRect`
     rend la boîte APRÈS placement : un bouton de 44 px posé à une ordonnée
     fractionnaire se mesure à ±0,00003 px de 44 selon la passe. Mesuré ici sur
     le MÊME arbre, pour le MÊME bouton (le cinquième de la colonne) :
     44.000030517578125 à une exécution, **43.999969482421875** à la suivante —
     les sept autres tombant à 44 exactement. Comparer `>= 44` nu fait donc
     décider un rouge par un tirage au sort, et ce rouge-là DÉCRIT une violation
     d'accessibilité : il envoie chercher une régression de design là où il n'y a
     qu'un arrondi. Une cible réellement trop petite l'est de plusieurs pixels,
     jamais de trois cent-millièmes. Les cinq autres assertions géométriques de
     cette fonction portent déjà cette tolérance.
     #18607 avait mesuré et documenté exactement cela — dans UN fichier, et
     `TAP_FLOOR` est redéclaré par chacun : la règle n'a pas voyagé avec le nom.
     L'inventaire des sites restés nus est dans #21683. */
  const TAP_FLOOR = 44;
  expect(
    geometry.columnButtons.length >= 2 &&
      geometry.columnButtons.every((b) => b.width >= TAP_FLOOR - 0.5 && b.height >= TAP_FLOOR - 0.5) &&
      geometry.slider !== null && geometry.columnButtons.every((b) => b.bottom <= geometry.slider.top + 0.5),
    `${label} les boutons de la colonne gardent leur cible de ${TAP_FLOOR} px au sous-pixel près et ne recouvrent pas la piste (${JSON.stringify(geometry.columnButtons)})`,
  );
  const initial = await viewerVideoState(page);
  expect(
    initial !== null && Number.isFinite(initial.duration) && initial.duration > 6,
    `${label} la vidéo de media-12 a décodé sa durée (${JSON.stringify(initial)})`,
  );

  // ===== T2 — la vidéo avance PENDANT le glissement, pas au relâcher =====
  // La lecture est d'abord ASSURÉE : parcourir ne doit jamais l'arrêter, et le
  // témoin ne peut le dire que si elle jouait avant le geste.
  await page.evaluate(async () => {
    const video = document.querySelector('[data-media-viewer] [data-viewer-page] video');
    video.muted = true;
    if (video.paused) await video.play().catch(() => {});
  });
  const playingBefore = await page.evaluate(() => !document.querySelector('[data-media-viewer] [data-viewer-page] video').paused);
  const box = await slider.boundingBox();
  const middleY = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width * 0.2, middleY);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.8, middleY, { steps: 6 });
  const duringDrag = await viewerVideoState(page);
  const expectedDuring = initial.duration * 0.8;
  expect(
    duringDrag !== null && Math.abs(duringDrag.currentTime - expectedDuring) < 0.8,
    `${label} doigt encore posé à 80 % : la lecture y est déjà (${duringDrag?.currentTime} s, attendu ≈ ${expectedDuring.toFixed(2)} s)`,
  );
  // ===== T2 bis (#21530) — la bulle de la position est CENTRÉE sur la pastille, doigt posé =====
  await awaitCondition(
    page,
    () => {
      const bubble = document.querySelector('[data-media-transport-scrub]');
      return bubble?.getAttribute('data-shown') === 'true' && bubble.getAnimations().every((animation) => animation.playState === 'finished');
    },
    null,
    { timeoutMs: 2000 },
  );
  const scrub = await page.evaluate(() => {
    const centre = (selector) => {
      const rect = document.querySelector(selector)?.getBoundingClientRect();
      return rect === undefined ? null : rect.left + rect.width / 2;
    };
    return { bubble: centre('[data-media-transport-scrub]'), thumb: centre('.media-transport-thumb') };
  });
  expect(
    scrub.bubble !== null && scrub.thumb !== null && Math.abs(scrub.bubble - scrub.thumb) <= 8,
    `${label} la bulle de la position est centrée sur la pastille (bulle ${scrub.bubble}, pastille ${scrub.thumb})`,
  );
  await page.mouse.up();
  expect((await topCorridorOpacity(page)) === '1', `${label} parcourir la piste ne bascule pas le plateau en plein cadre`);
  const playingAfter = await page.evaluate(() => !document.querySelector('[data-media-viewer] [data-viewer-page] video').paused);
  expect(
    playingBefore && playingAfter,
    `${label} une vidéo qui jouait joue encore après le parcours — la piste ne met jamais en pause (avant ${playingBefore}, après ${playingAfter})`,
  );
  // Le muet posé pour garantir la lecture est retiré : T3 part d'une vidéo sonore.
  // `volumechange` arrive dans une tâche à part : on attend que le rail l'ait
  // RELU (son muet n'est plus pressé) — ce qui prouve au passage qu'un
  // changement de son fait hors du rail y est bien reflété.
  await page.evaluate(() => {
    document.querySelector('[data-media-viewer] [data-viewer-page] video').muted = false;
  });
  await page.waitForFunction(
    () => document.querySelector('[data-viewer-video-controls] [data-viewer-action="mute"]')?.getAttribute('aria-pressed') === 'false',
    null,
    { timeout: 3000 },
  );

  // ===== T3 — le muet agit sur la vidéo sans cacher le chrome =====
  const barLabels = await page.evaluate(() => ({
    lang: document.documentElement.lang,
    buttons: Array.from(document.querySelectorAll('[data-viewer-video-controls] button')).map((b) => b.getAttribute('aria-label')),
    barButtons: document.querySelectorAll('[data-viewer-transport-slot] button').length,
  }));
  expect(
    barLabels.buttons.includes('Couper le son') && barLabels.buttons.includes("Plus d'options"),
    `${label} la colonne d'actions porte « Couper le son » et « Plus d'options » en français (${JSON.stringify(barLabels)})`,
  );
  expect(barLabels.barButtons === 0, `${label} la barre de progression ne porte plus aucun bouton (#9577)`);
  await page.locator('[data-viewer-video-controls]').getByRole('button', { name: 'Couper le son' }).click();
  expect((await viewerVideoState(page))?.muted === true, `${label} « Couper le son » coupe réellement la vidéo`);
  expect((await topCorridorOpacity(page)) === '1', `${label} toucher le muet laisse le chrome visible`);

  // ===== T4 — la vitesse se choisit dans le menu « ⋯ » =====
  await page.locator('[data-viewer-video-controls]').getByRole('button', { name: "Plus d'options" }).click();
  await page.getByRole('menuitemradio', { name: '1,5×' }).click();
  expect((await viewerVideoState(page))?.playbackRate === 1.5, `${label} choisir 1,5× règle la vitesse de la vidéo`);
  const menuGone = () =>
    page
      .locator('[data-viewer-video-controls] [role="menu"]')
      .waitFor({ state: 'detached', timeout: 2000 })
      .then(() => true)
      .catch(() => false);
  expect(await menuGone(), `${label} le menu se referme après le choix`);
  expect(
    (await page.locator('[data-viewer-video-controls] [data-viewer-action="more"] [data-viewer-badge]').textContent()) === '1,5×',
    `${label} la vitesse choisie reste dite sur le disque « ⋯ » (#21530)`,
  );

  // ===== T5 — Échap dans le menu referme le menu, jamais la visionneuse =====
  await page.locator('[data-viewer-video-controls]').getByRole('button', { name: "Plus d'options" }).click();
  /* LE MENU EST PROUVÉ OUVERT AVANT ÉCHAP (#21625), et c'est cette ligne qui
     rend les deux témoins suivants capables de tomber. `menuGone()` ATTEND un
     détachement : il est vrai TRIVIALEMENT sur un menu qui ne s'est jamais
     ouvert, parce qu'« il est parti » et « il n'est jamais venu » rendent la
     même réponse. Mesuré en arrêtant en CAPTURE le second clic sur « ⋯ » : sans
     cette ligne, le gate ne rougit pas ici — il fait expirer le `focus()`
     suivant au bout de TRENTE secondes, sous un message (`locator.focus:
     Timeout 30000ms exceeded`) qui ne nomme ni le menu ni la cause, et il
     emporte avec lui les deux assertions de T5 et les cinq de T6, qu'il
     n'évalue plus. Un échec NOMMÉ coûte deux secondes et laisse le reste du
     gate mesurer. */
  const menuRouvert = await page
    .locator('[data-viewer-video-controls] [role="menu"]')
    .waitFor({ state: 'attached', timeout: 2000 })
    .then(() => true)
    .catch(() => false);
  expect(menuRouvert, `${label} le disque « ⋯ » rouvre le menu après un choix de vitesse`);
  /* Les deux témoins d'Échap n'ont de sens que sur un menu OUVERT : les jouer
     sur un menu fermé mesurerait le comportement d'Échap dans la visionneuse,
     qui est de la refermer — c'est-à-dire un rouge JUSTE pour une propriété que
     personne n'a voulu tester, deux assertions plus loin que la cause. */
  if (menuRouvert) {
    await page.getByRole('menuitemradio', { name: '1×' }).focus();
    await page.keyboard.press('Escape');
    expect(await menuGone(), `${label} Échap referme le menu`);
    expect((await page.locator('[data-media-viewer]').count()) === 1, `${label} Échap dans le menu laisse la visionneuse ouverte`);
  }

  // ===== T6 — le double tap latéral (#6369) avance/recule de 10 s, comme iOS =====
  // La vidéo de `media-12` dure ~7 s : le pas de 10 s dépasse toujours la
  // piste, donc chaque bord CLAMPE — la butée seule suffit à prouver le sens
  // du geste, sans dépendre de la position au moment où T6 démarre.
  const stage = page.locator('[data-media-viewer] [data-viewer-page]').filter({ has: page.locator('video') });
  const stageBox = await stage.boundingBox();

  await page.mouse.dblclick(stageBox.x + stageBox.width * 0.1, stageBox.y + stageBox.height / 2);
  await page.waitForTimeout(50);
  const afterBackward = await viewerVideoState(page);
  expect(
    afterBackward !== null && afterBackward.currentTime < 0.5,
    `${label} le double tap au tiers gauche recule, borné à zéro (${afterBackward?.currentTime})`,
  );

  // Le rail d'actions (#12424) flotte SUR le bord de fin de la scène et monte
  // jusqu'à mi-hauteur : un double tap sur l'un de ses boutons n'est pas un
  // double tap sur la scène. Le doigt se pose donc dans le tiers droit, à
  // gauche du rail mesuré — jamais à une fraction fixe de la largeur.
  const railBox = await page.locator('[data-media-viewer] [data-viewer-stage-rail]').boundingBox();
  const rightThirdStart = stageBox.x + (stageBox.width * 2) / 3;
  const rightThirdEnd = railBox === null ? stageBox.x + stageBox.width : railBox.x;
  const forwardX = (rightThirdStart + rightThirdEnd) / 2;
  expect(
    rightThirdEnd - rightThirdStart >= 24,
    `${label} le tiers droit garde une bande libre à gauche du rail pour le double tap (${rightThirdStart} → ${rightThirdEnd})`,
  );
  await page.mouse.dblclick(forwardX, stageBox.y + stageBox.height / 2);
  await page.waitForTimeout(50);
  const afterForward = await viewerVideoState(page);
  expect(
    afterForward !== null && afterForward.currentTime > afterForward.duration - 0.5,
    `${label} le double tap au tiers droit avance, borné à la fin (${afterForward?.currentTime} / ${afterForward?.duration})`,
  );

  // Y loin du centre vertical : le bouton play/pause (64 px, centré) y couvrirait
  // le double tap et le confondrait avec un rejeu de lecture depuis `ended`.
  await page.mouse.dblclick(stageBox.x + stageBox.width * 0.5, stageBox.y + stageBox.height * 0.15);
  await page.waitForTimeout(50);
  const afterCentre = await viewerVideoState(page);
  expect(
    afterCentre !== null && Math.abs(afterCentre.currentTime - afterForward.currentTime) < 0.3,
    `${label} le double tap au centre ne déplace pas la lecture, aucun double tap n'y est armé (${afterCentre?.currentTime} contre ${afterForward.currentTime})`,
  );
  expect((await page.locator('[data-media-viewer]').count()) === 1, `${label} le double tap latéral laisse la visionneuse ouverte`);

  await context.close();
}
