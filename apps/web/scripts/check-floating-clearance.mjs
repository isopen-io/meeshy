/**
 * AUCUN DISQUE FLOTTANT NE RECOUVRE UN TEXTE NI UN CONTRÔLE AU REPOS
 * (#6277, #6133) — le témoin GÉOMÉTRIQUE, dans les deux schémas et aux deux
 * gabarits de la charte (390 × 844, 320 × 568).
 *
 * « AU REPOS » veut dire : l'écran tel qu'il s'ouvre, les deux disques à leur
 * pose PAR DÉFAUT (`"0,0"` / `"1,0"`, contexte neuf donc stockage vide). Un
 * disque que l'utilisateur a DÉPLACÉ se pose où il l'a voulu, au-dessus d'un
 * contenu qui défile — aucune mise en page ne l'évite, iOS pas plus que le web,
 * et c'est précisément pourquoi le disque se déplace (#6215).
 *
 * Ce que le témoin mesure, par `document.elementFromPoint` — jamais par une
 * comparaison de rectangles, qui ne dit pas QUI reçoit le doigt :
 *
 *  1. chaque bloc de TEXTE d'une carte du Flux (feuille portant son propre nœud
 *     texte), à son CENTRE et à ses QUATRE COINS, rend sa propre carte ;
 *  2. chaque CONTRÔLE du chrome (en-tête, portes du plateau, filtres de la
 *     liste) rend lui-même à son centre ;
 *  3. chaque tuile ENTIÈRE de la zone libre du grand plateau (hors du voile
 *     du bout, #21704) garde une CIBLE de 44 × 44 entièrement atteignable, et
 *     son VISAGE — le cercle de l'anneau — ne croise aucun disque ;
 *  4. la rangée d'en-tête NE CÈDE RIEN (#24573) : défilé, le titre reste
 *     peint et annoncé, ses portes restent atteignables, et la bande compacte
 *     se pose dans SA rangée, sous elles — chacune de ses tuiles visibles
 *     atteignable, aucune sous une porte ni sous un disque ; revenu en haut,
 *     la bande se retire. Ce point exigeait l'inverse jusqu'au 2026-12-18 (le
 *     titre effacé derrière une bande montée dans sa fente) ;
 *  5. les cotes du plateau sont celles d'iOS, NOMMÉES en bornes absolues
 *     (#6133) — jamais un rapport entre deux mesures de la même page.
 *
 * Le tout dans les DEUX états du bandeau du haut (#9942, `lib/screen-top.mjs`) :
 * « bannière » — la bannière du joueur PEINTE et le haut réservé qui la
 * COUVRE, le couloir descendu d'autant — et « Jeu masqué » — bandeau vide,
 * rien de réservé. Chaque relevé attend le bandeau ASSIS : pris avant le
 * report de `--top-band`, il confondrait les deux états.
 *
 * GARDES DE VACUITÉ — un témoin d'absence est vert sur une page vide : chaque
 * relevé exige deux disques posés à leur couloir, au moins un texte, un
 * contrôle et une tuile mesurés ; chaque état du bandeau, au moins un relevé.
 *
 * `CAPTURE_DIR=<dossier>` écrit les captures de recette de chaque état.
 */
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

import { launchChromium } from './lib/browser.mjs';
import { startDistServer } from './lib/gate-server.mjs';
import { INSTANT } from './lib/instant.mjs';
import { BANDEAUX, bandeauVerdict, poseBandeau, screenTop, topBandSettled } from './lib/screen-top.mjs';

/** Les cotes d'iOS, nommées une fois. */
const IOS = {
  /** `AvatarContext.storyTray` — `MeeshyAvatar.swift:46`. */
  storyTray: 88,
  /** `AvatarContext.storyTrayCompact` — `MeeshyAvatar.swift:52`. */
  storyTrayCompact: 36,
  /** `ringSize = size + 6` — `MeeshyAvatar.swift:165`. */
  ringOutset: 6,
  /** `StoryRingCell`, `.frame(width: 96)` — `StoryTrayView.swift:289`. */
  grandeCell: 96,
  /** `FloatingButtonSafeZone.top` — `FloatingButtons.swift:57`. */
  floatingTop: 126,
  /** `FreeFloatingButtonsContainer.buttonSize` — `FloatingButtons.swift:108`. */
  floatingButton: 52,
};
const CIBLE = 44;

const DIST = new URL('../dist/', import.meta.url).pathname;
/* Le serveur vit dans `lib/` depuis #6988 : celui qui était écrit ici
   repliait TOUT sur `index.html`, y compris un `/assets/*.js` dont la lecture
   échouait — le navigateur rendait alors « Failed to fetch dynamically imported
   module » pour une panne transitoire, sans aucune trace au journal. */
const served = await startDistServer(DIST, { serviceWorker: false });
const BASE = served.base;

const CAPTURE_DIR = process.env.CAPTURE_DIR ?? null;
if (CAPTURE_DIR !== null) await mkdir(CAPTURE_DIR, { recursive: true });

const browser = await launchChromium();
const failures = [];
const constate = (ok, what) => {
  if (!ok) failures.push(what);
};
const bilan = { textes: 0, points: 0, controles: 0, tuiles: 0 };
const relevesBandeau = new Map(BANDEAUX.map((b) => [b.nom, 0]));

/** Le bandeau ASSIS, puis son verdict dans l'état joué. */
const exigeBandeau = async (page, bandeau, tag) => {
  await topBandSettled(page);
  const mesure = await screenTop(page);
  for (const echec of bandeauVerdict(bandeau, mesure)) failures.push(`${tag} : ${echec}`);
  if (mesure !== null) relevesBandeau.set(bandeau.nom, (relevesBandeau.get(bandeau.nom) ?? 0) + 1);
};

/**
 * LE RELEVÉ, dans la page. `chrome` désigne les contrôles du chrome à mesurer
 * au centre ; les textes sont ceux des cartes du Flux (absents de la liste).
 */
const releve = (page, chrome) =>
  page.evaluate(
    ({ chrome, cible }) => {
      const port = document.getElementById('contenu')?.getBoundingClientRect() ?? null;
      const disques = [...document.querySelectorAll('.floating-disc')].map((d) => {
        const r = d.getBoundingClientRect();
        return { top: r.top, left: r.left, width: r.width };
      });
      /* Le bandeau du haut (#9536) allonge l'encoche de la coquille pendant les
         trente secondes de l'ouverture : le couloir des disques descend d'autant. */
      const hote = document.querySelector('[data-top-band-host]');
      const bande = hote === null ? 0 : Number.parseFloat(getComputedStyle(hote).getPropertyValue('--top-band')) || 0;
      if (port === null) return { port: null, bande, disques, textes: [], controles: [], tuiles: [] };

      const clipTop = Math.max(port.top, 0);
      const clipBottom = Math.min(port.bottom, innerHeight);
      const dansPort = (x, y) => y > clipTop && y < clipBottom && x > 0 && x < innerWidth;
      const coupable = (el) =>
        el === null ? 'rien' : el.closest('.floating-menus') !== null ? 'un disque flottant' : (el.getAttribute('aria-label') ?? el.tagName);
      const nom = (el) => (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 48);
      const touche = (el, x, y) => {
        const hit = document.elementFromPoint(x, y);
        return hit !== null && (hit === el || el.contains(hit));
      };

      /* Le bout du grand plateau est VOILÉ sous le couloir des disques (#21704, `data-rail-veil`) : les tuiles
         qui défilent dessous sont effacées par construction, seule la zone libre compte. */
      const voiles = [...document.querySelectorAll('section:not([inert]) > [data-rail-veil]')].map((v) => v.getBoundingClientRect().left);
      const libreTextes = voiles.length > 0 ? Math.min(...voiles) : innerWidth;
      /* Les textes mesurés : ceux des cartes du Flux ET les libellés du grand
         plateau — un disque qui mange « Votre story » mange un texte. */
      const conteneurs = '[data-feed-card], [data-rail="grande"] [data-rail-tile]';
      const textes = [];
      for (const carte of document.querySelectorAll(conteneurs)) {
        const dansPlateau = carte.closest('[data-rail="grande"]') !== null;
        for (const el of carte.querySelectorAll('*')) {
          if (el.closest('[aria-hidden="true"]') !== null) continue;
          const porteTexte = [...el.childNodes].some((n) => n.nodeType === 3 && (n.textContent ?? '').trim() !== '');
          if (!porteTexte) continue;
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          const i = 2;
          const points = [
            [r.left + r.width / 2, r.top + r.height / 2],
            [r.left + i, r.top + i],
            [r.right - i, r.top + i],
            [r.left + i, r.bottom - i],
            [r.right - i, r.bottom - i],
          ].filter(([x, y]) => dansPort(x, y) && (!dansPlateau || x < libreTextes));
          if (points.length === 0) continue;
          const voles = points
            .map(([x, y]) => ({ x, y, hit: document.elementFromPoint(x, y) }))
            .filter(({ hit }) => hit === null || !carte.contains(hit))
            .map(({ x, y, hit }) => ({ x: Math.round(x), y: Math.round(y), par: coupable(hit) }));
          textes.push({ texte: nom(el), points: points.length, voles });
        }
      }

      const controles = [...document.querySelectorAll(chrome)]
        .filter((el) => el.closest('[inert]') === null && el.closest('.floating-menus') === null)
        .map((el) => {
          const r = el.getBoundingClientRect();
          const x = r.left + r.width / 2;
          const y = r.top + r.height / 2;
          if (!(y > 0 && y < innerHeight && x > 0 && x < innerWidth)) return null;
          return { nom: nom(el), atteint: touche(el, x, y), par: coupable(document.elementFromPoint(x, y)) };
        })
        .filter((c) => c !== null);

      /* Une tuile que le BORD de l'écran ou le VOILE du bout coupe est l'amorce du défilement : un glissé la
         ramène dans la zone libre, elle n'est pas mesurée au repos. Toute tuile entière de la zone libre l'est,
         et son VISAGE — le cercle de l'anneau — ne croise aucun disque (#21704). */
      const croise = (cercle, d) => {
        const px = Math.max(d.left, Math.min(cercle.x, d.left + d.width));
        const py = Math.max(d.top, Math.min(cercle.y, d.top + d.width));
        return (cercle.x - px) ** 2 + (cercle.y - py) ** 2 < cercle.r ** 2;
      };
      const tuiles = [...document.querySelectorAll('[data-rail="grande"] a[data-story-author]')]
        .map((el) => {
          const r = el.getBoundingClientRect();
          if (r.left < 0 || r.right > Math.min(innerWidth, libreTextes)) return null;
          const anneau = el.closest('[data-rail-tile]')?.querySelector('[data-anneau]') ?? el.querySelector('[data-anneau]');
          const a = anneau?.getBoundingClientRect() ?? null;
          const visage = a === null ? null : { x: a.left + a.width / 2, y: a.top + a.height / 2, r: a.width / 2 };
          const visageCouvert = visage !== null && disques.some((d) => croise(visage, d));
          const droite = r.right;
          let trouve = null;
          for (let y = Math.max(r.top, clipTop); y + cible <= Math.min(r.bottom, clipBottom) && trouve === null; y += 4) {
            for (let x = Math.max(r.left, 0); x + cible <= droite && trouve === null; x += 4) {
              const coins = [
                [x + 1, y + 1],
                [x + cible - 1, y + 1],
                [x + 1, y + cible - 1],
                [x + cible - 1, y + cible - 1],
                [x + cible / 2, y + cible / 2],
              ];
              if (coins.every(([a, b]) => touche(el, a, b))) trouve = { x: Math.round(x), y: Math.round(y) };
            }
          }
          return { nom: nom(el), trouve, visage: visage !== null, visageCouvert };
        })
        .filter((t) => t !== null);

      return { bande, port: { top: port.top, bottom: port.bottom }, disques, textes, controles, tuiles };
    },
    { chrome, cible: CIBLE },
  );

const cotes = (page, variant) =>
  page.evaluate((variant) => {
    const li = document.querySelector(`[data-rail="${variant}"] [data-rail-tile]`);
    const anneau = li?.querySelector('[data-anneau]') ?? null;
    const avatar = anneau?.querySelector('.avatar-root') ?? null;
    const rangee = li?.closest('[data-pinned-band]') ?? null;
    const w = (el) => (el === null ? null : Math.round(el.getBoundingClientRect().width * 10) / 10);
    const h = (el) => (el === null ? null : Math.round(el.getBoundingClientRect().height * 10) / 10);
    return { cellule: w(li), anneau: w(anneau), anneauH: h(anneau), avatar: w(avatar), rangeeH: h(rangee) };
  }, variant);

/**
 * LA RANGÉE D'EN-TÊTE, BANDE RÉVÉLÉE (#24573) — qui reçoit le doigt au centre
 * du titre, de chaque porte, et de chaque tuile de la bande entièrement dans
 * la fenêtre. La bande a sa rangée SOUS l'en-tête : elle ne passe plus sous
 * les portes, donc aucune tuile visible ne doit être volée — ni par une
 * porte, ni par un disque flottant, dont le couloir commence plus bas.
 */
const enTeteDefile = (page) =>
  page.evaluate(() => {
    const touche = (el) => {
      const box = el.getBoundingClientRect();
      const dessus = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      return dessus !== null && el.contains(dessus);
    };
    const nom = (el) => el.getAttribute('aria-label') ?? el.textContent?.trim() ?? el.tagName;
    const header = document.querySelector('header');
    const h1 = header?.querySelector('h1') ?? null;
    const band = header?.querySelector('[data-pinned-band]') ?? null;
    const portes = [...(header?.querySelectorAll(':scope > a, :scope > button') ?? [])];
    const tuiles = [...(band?.querySelectorAll('[data-rail-tile] a') ?? [])].filter((a) => {
      const box = a.getBoundingClientRect();
      return box.left >= 0 && box.right <= window.innerWidth;
    });
    const headerRect = header?.getBoundingClientRect() ?? null;
    const disques = [...document.querySelectorAll('.floating-disc')].map((d) => d.getBoundingClientRect().top);
    return {
      h1Opacity: h1 === null ? null : Number(getComputedStyle(h1).opacity),
      h1AriaHidden: h1?.getAttribute('aria-hidden') ?? null,
      h1Touche: h1 === null ? null : touche(h1),
      portes: portes.length,
      portesVolees: portes.filter((porte) => !touche(porte)).map(nom),
      bande: band !== null,
      bandeDansLeTitre: band?.closest('[data-title-slot]') !== null && band !== null,
      /* La boîte de MISE EN PAGE : le mouvement d'entrée décale le rect de quelques pixels. */
      bandeHaut: band === null || headerRect === null ? null : headerRect.top + band.offsetTop,
      bandeBas: band === null || headerRect === null ? null : headerRect.top + band.offsetTop + band.offsetHeight,
      enTeteBas: headerRect?.bottom ?? null,
      tuiles: tuiles.length,
      tuilesVolees: tuiles.filter((tuile) => !touche(tuile)).map(nom),
      premierDisque: disques.length === 0 ? null : Math.min(...disques),
    };
  });

const exigeEnTeteDefile = (tag, etat) => {
  constate(etat.h1Opacity === 1, `${tag} : défilé, le titre n'est plus pleinement opaque (${etat.h1Opacity}) — la rangée d'en-tête ne cède rien`);
  constate(etat.h1AriaHidden === null, `${tag} : défilé, le titre est aria-hidden (${etat.h1AriaHidden})`);
  constate(etat.h1Touche === true, `${tag} : défilé, le centre du titre est recouvert`);
  constate(etat.portes > 0, `${tag} : défilé, aucune porte d'en-tête mesurée`);
  constate(etat.portesVolees.length === 0, `${tag} : défilé, des portes de l'en-tête ne sont plus atteignables — ${JSON.stringify(etat.portesVolees)}`);
  constate(etat.bande, `${tag} : défilé, la bande compacte n'a pas sa rangée (\`[data-pinned-band]\`)`);
  constate(!etat.bandeDansLeTitre, `${tag} : la bande est montée DANS le créneau du titre`);
  constate(
    etat.bandeHaut !== null && etat.enTeteBas !== null && Math.abs(etat.bandeHaut - etat.enTeteBas) <= 1,
    `${tag} : la bande n'est pas collée sous la rangée d'en-tête (${etat.bandeHaut} contre ${etat.enTeteBas})`,
  );
  constate(
    etat.bandeBas !== null && etat.premierDisque !== null && etat.bandeBas <= etat.premierDisque,
    `${tag} : la bande descend dans le couloir des disques flottants (bas ${etat.bandeBas}, premier disque ${etat.premierDisque})`,
  );
  constate(etat.tuiles > 0, `${tag} : défilé, aucune tuile de la bande entièrement visible à mesurer`);
  constate(etat.tuilesVolees.length === 0, `${tag} : des tuiles de la bande ne reçoivent pas le doigt à leur centre — ${JSON.stringify(etat.tuilesVolees)}`);
};

const exigeRepos = (tag, mesure) => {
  constate(mesure.port !== null, `${tag} : le scrollport #contenu est introuvable`);
  constate(
    mesure.disques.length === 2 && mesure.disques.every((d) => Math.round(d.top) === Math.round(IOS.floatingTop + mesure.bande)),
    `${tag} : les deux disques ne sont pas posés au couloir par défaut (${IOS.floatingTop} + bandeau ${mesure.bande}) — ${JSON.stringify(mesure.disques)}`,
  );
  constate(mesure.controles.length > 0, `${tag} : aucun contrôle du chrome mesuré`);
  constate(mesure.tuiles.length > 0, `${tag} : aucune tuile du grand plateau mesurée`);
  for (const c of mesure.controles) {
    constate(c.atteint, `${tag} : le contrôle « ${c.nom} » est recouvert à son centre par ${c.par}`);
  }
  for (const t of mesure.tuiles) {
    constate(t.trouve !== null, `${tag} : la tuile « ${t.nom} » n'offre plus aucune cible de ${CIBLE} × ${CIBLE} atteignable`);
    constate(t.visage, `${tag} : la tuile « ${t.nom} » n'expose pas son anneau (data-anneau)`);
    constate(!t.visageCouvert, `${tag} : un disque flottant recouvre le visage de la tuile « ${t.nom} »`);
  }
  bilan.controles += mesure.controles.length;
  bilan.tuiles += mesure.tuiles.length;
};

const capture = async (page, nom) => {
  if (CAPTURE_DIR !== null) await page.screenshot({ path: join(CAPTURE_DIR, `${nom}.png`) });
};

const defile = async (page, top) => {
  await page.evaluate((v) => document.getElementById('contenu')?.scrollTo({ top: v }), top);
};

const attend = (page, fn) => page.waitForFunction(fn, undefined, { timeout: 3_000 }).then(() => true, () => false);

for (const bandeau of BANDEAUX) for (const scheme of ['light', 'dark']) {
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 320, height: 568 },
  ]) {
    const gabarit = `${bandeau.nom} ${scheme} ${viewport.width}×${viewport.height}`;
    const fichier = `${bandeau.masque ? 'masked.' : ''}${scheme}.${viewport.width}x${viewport.height}`;
    const context = await browser.newContext({ viewport, colorScheme: scheme });
    await poseBandeau(context, bandeau);
    const page = await context.newPage();
    await page.clock.setFixedTime(INSTANT);

    // ------------------------------------------------------------------ le Flux
    await page.goto(`${BASE}/feed`, { waitUntil: 'load' });
    await page.waitForSelector('[data-feed-card]');
    await page.waitForSelector('.floating-disc');
    await exigeBandeau(page, bandeau, `Flux ${gabarit}`);
    await page.waitForTimeout(300);

    const tagFlux = `Flux ${gabarit}`;
    const flux = await releve(page, 'header a, header button, section:has([data-rail="grande"]) a[aria-label]:not([data-story-author])');
    constate(
      (await page.evaluate(() => document.querySelector('#contenu [data-rail="grande"]') !== null)),
      `${tagFlux} : le grand plateau de stories n'ouvre pas le fil (cible targets/feed.*.png)`,
    );
    exigeRepos(tagFlux, flux);
    constate(flux.textes.length > 0, `${tagFlux} : aucun texte de carte mesuré`);
    for (const t of flux.textes) {
      constate(t.voles.length === 0, `${tagFlux} : le texte « ${t.texte} » est recouvert — ${JSON.stringify(t.voles)}`);
      bilan.points += t.points;
    }
    bilan.textes += flux.textes.length;
    const premiereCarte = await page.evaluate(() => document.querySelector('[data-feed-card]')?.getBoundingClientRect().top ?? null);
    constate(
      premiereCarte !== null && premiereCarte >= IOS.floatingTop + flux.bande + IOS.floatingButton - 0.5,
      `${tagFlux} : la première carte commence DANS le couloir des disques (${premiereCarte} < ${IOS.floatingTop + flux.bande + IOS.floatingButton})`,
    );

    const grandeFlux = await cotes(page, 'grande');
    constate(grandeFlux.avatar === IOS.storyTray, `${tagFlux} : l'avatar du grand plateau ne vaut pas .storyTray (${IOS.storyTray}) — ${grandeFlux.avatar}`);
    constate(
      grandeFlux.anneau === IOS.storyTray + IOS.ringOutset,
      `${tagFlux} : l'anneau du grand plateau ne vaut pas ringSize (${IOS.storyTray + IOS.ringOutset}) — ${grandeFlux.anneau}`,
    );
    constate(grandeFlux.cellule === IOS.grandeCell, `${tagFlux} : la cellule du grand plateau ne vaut pas ${IOS.grandeCell} — ${grandeFlux.cellule}`);
    await capture(page, `feed-rest.${fichier}`);

    await defile(page, 600);
    /* repos : ce prédicat AFFIRME que la bande s'est révélée — son résultat part dans `constate`
       ci-dessous, et un échec est un défaut du produit, pas une mesure prise trop tôt. Ce n'est
       donc pas une mise au repos, et il ne passe pas par `auRepos` (#24609, famille 3). */
    const bandePosee = () => {
      const band = document.querySelector('header [data-pinned-band]');
      return (
        band !== null &&
        band.querySelector('[data-rail="pinned"] [data-rail-tile]') !== null &&
        Number(getComputedStyle(band).opacity) === 1 &&
        band.getAnimations().every((animation) => animation.playState === 'finished')
      );
    };
    const bandeVenue = await attend(page, bandePosee);
    constate(bandeVenue, `${tagFlux} : défilé, la bande compacte ne se révèle pas sous l'en-tête`);
    exigeEnTeteDefile(tagFlux, await enTeteDefile(page));
    const pinnedFlux = await cotes(page, 'pinned');
    constate(
      pinnedFlux.avatar === IOS.storyTrayCompact,
      `${tagFlux} : l'avatar de la bande ne vaut pas .storyTrayCompact (${IOS.storyTrayCompact}) — ${pinnedFlux.avatar}`,
    );
    constate(
      pinnedFlux.anneau === IOS.storyTrayCompact + IOS.ringOutset,
      `${tagFlux} : l'anneau de la bande ne vaut pas ${IOS.storyTrayCompact + IOS.ringOutset} — ${pinnedFlux.anneau}`,
    );
    constate(
      pinnedFlux.anneauH !== null && pinnedFlux.rangeeH !== null && pinnedFlux.anneauH <= pinnedFlux.rangeeH,
      `${tagFlux} : l'anneau déborde de la rangée de la bande (${pinnedFlux.anneauH} > ${pinnedFlux.rangeeH})`,
    );
    await capture(page, `feed-scrolled.${fichier}`);

    await defile(page, 0);
    const bandeRetiree = await attend(page, () => {
      const h1 = document.querySelector('header h1');
      return h1 !== null && Number(getComputedStyle(h1).opacity) === 1 && document.querySelector('header [data-pinned-band]') === null;
    });
    constate(bandeRetiree, `${tagFlux} : revenu en haut, la bande ne se retire pas`);

    // --------------------------------------------------------------- la liste
    await page.goto(`${BASE}/chats`, { waitUntil: 'load' });
    await page.waitForSelector('[data-row]');
    await page.waitForSelector('.floating-disc');
    await exigeBandeau(page, bandeau, `Liste ${gabarit}`);
    await page.waitForTimeout(300);

    const tagListe = `Liste ${gabarit}`;
    const liste = await releve(page, 'header a, header button, section:has([data-rail="grande"]) a[aria-label]:not([data-story-author]), nav[data-list-filters] button');
    exigeRepos(tagListe, liste);
    const grandeListe = await cotes(page, 'grande');
    constate(
      grandeListe.avatar === grandeFlux.avatar && grandeListe.cellule === grandeFlux.cellule,
      `${tagListe} : le rail de la liste n'a pas la cote de celui du Flux (${JSON.stringify(grandeListe)} ≠ ${JSON.stringify(grandeFlux)})`,
    );
    await capture(page, `list-rest.${fichier}`);

    await defile(page, 600);
    constate(await attend(page, bandePosee), `${tagListe} : défilé, la bande compacte ne se révèle pas sous l'en-tête`);
    exigeEnTeteDefile(tagListe, await enTeteDefile(page));
    const pinnedListe = await cotes(page, 'pinned');
    constate(
      pinnedListe.avatar === pinnedFlux.avatar && pinnedListe.anneau === pinnedFlux.anneau,
      `${tagListe} : la bande de la liste n'a pas la cote de celle du Flux (${JSON.stringify(pinnedListe)} ≠ ${JSON.stringify(pinnedFlux)})`,
    );
    /* BANDE RÉVÉLÉE, AUCUN DISQUE SUR L'EN-TÊTE DE SECTION COLLANT (#24573).
       La bande repousse de sa hauteur la ligne d'épinglage des en-têtes de
       section ; le couloir des disques descend d'autant (`--float-top` lit
       `--pinned-band-inset`). Resté à 126, il posait le disque de gauche sur
       le libellé et celui de droite sur le chevron — mesuré, trois points sur
       cinq. Un en-tête collé se reconnaît à son bord haut : celui de la bande. */
    const collant = await page.evaluate(() => {
      const band = document.querySelector('header [data-pinned-band]')?.getBoundingClientRect();
      if (band === undefined) return null;
      const colle = [...document.querySelectorAll('[data-sticker]')].find((s) => Math.abs(s.getBoundingClientRect().top - band.bottom) < 1);
      if (colle === undefined) return null;
      const box = colle.getBoundingClientRect();
      const y = box.top + box.height / 2;
      const couverts = [0.05, 0.1, 0.15, 0.2, 0.5, 0.8, 0.85, 0.9, 0.95]
        .map((f) => Math.round(box.left + box.width * f))
        .filter((x) => (document.elementFromPoint(x, y)?.closest('.floating-menus') ?? null) !== null);
      const disques = [...document.querySelectorAll('.floating-disc')].map((d) => Math.round(d.getBoundingClientRect().top));
      return { haut: Math.round(box.top), bas: Math.round(box.bottom), couverts, disques };
    });
    constate(collant !== null, `${tagListe} : défilé, aucun en-tête de section n'est collé sous la bande — le relevé n'a rien mesuré`);
    constate(
      collant === null || collant.couverts.length === 0,
      `${tagListe} : bande révélée, un disque flottant recouvre l'en-tête de section collant (${JSON.stringify(collant)})`,
    );
    constate(
      collant === null || collant.disques.every((haut) => haut >= collant.bas),
      `${tagListe} : bande révélée, un disque garé en haut commence au-dessus du bas de l'en-tête de section collant (${JSON.stringify(collant)})`,
    );
    await capture(page, `list-scrolled.${fichier}`);

    await context.close();
  }
}

await browser.close();
served.close();

for (const [nom, n] of relevesBandeau) constate(n > 0, `état « ${nom} » du bandeau : aucun relevé — l'état n'a pas été joué`);

if (failures.length > 0) {
  console.error(`check-floating-clearance : ${failures.length} échec(s)`);
  for (const f of failures) console.error(`  ✗ ${f}`);
  process.exit(1);
}
console.log(
  `check-floating-clearance : vert — ${bilan.textes} textes de carte (${bilan.points} points), ` +
    `${bilan.controles} contrôles, ${bilan.tuiles} tuiles, ${BANDEAUX.length} états du bandeau × 2 schémas × 2 gabarits, aucun disque au repos sur un texte ni un contrôle.`,
);
