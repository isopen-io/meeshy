/**
 * LE FILET DE MES MESSAGES, MESURÉ DANS UN NAVIGATEUR (#25144, #26599).
 *
 * Les témoins de `focal-row-own-marker.test.tsx` lisent le STYLE posé sur le
 * filet — `inset-block-start`, `inset-block-end`, `inline-size`. Ils ne disent
 * pas ce que le navigateur en fait : une rangée est posée par une translation
 * à la hauteur MESURÉE de la précédente, et c'est là que se creuse, ou non, la
 * rayure claire entre deux morceaux d'un même filet. La décision porteur dit
 * « continu sur toute la suite », et seule une mesure sur la page réelle peut
 * le certifier.
 *
 * LE CORPUS : `m2` puis `m3`, deux messages de MOI à une minute d'écart, entre
 * `m1` (Amina) et `m4` (Kwame) — une suite de deux rangées, la tête puis la
 * queue (`src/lib/api/fixtures.ts`). C'est la plus petite suite qui a une
 * jonction à mesurer.
 *
 * CE QUI SE MESURE, Script ET Focal (les respirations diffèrent : 4 / 8 de
 * tête, `rowRhythm`) :
 *   1. un filet sur chacun de MES messages, aucun sur ceux d'autrui — sans
 *      quoi les mesures suivantes ne diraient rien d'un filet qui n'existe pas ;
 *   2. 2,5 px de large, collé au bord d'attaque de la rangée, peint de l'ACCENT
 *      (la valeur que résout `var(--accent)` sur la rangée, jamais un littéral
 *      recopié ici), décoratif (`aria-hidden`, `pointer-events: none`) ;
 *   3. la TÊTE commence APRÈS sa respiration de tête, la suite finit au bas de
 *      la queue, marge basse comprise ;
 *   4. entre les deux rangées, AUCUN jour : le bas du filet de la tête rejoint
 *      le haut de celui de la queue, recouvrement d'un pixel au plus ;
 *   5. en lecture de droite à gauche, le filet passe de l'autre côté avec la
 *      rangée (propriété logique) — mesuré sur la même page, `dir` basculé.
 */
import { rowRhythm } from '@meeshy/shared/utils/row-rhythm';

import { awaitCondition } from './await-fact.mjs';
import { pageAtFrozenInstant } from './instant.mjs';
import { scrollRowIntoView } from './scroll-row.mjs';
import { waitForValueSettled } from './settle-value.mjs';

const THREAD = '/c/c-deploiement';
const HEAD = 'm2';
const TAIL = 'm3';
const OTHERS = ['m1', 'm4'];
/** Le filet mesure 2,5 px (`FocalMetrics.OwnMarker.width`, gardé par `check-curve.mjs`). */
const RAIL_WIDTH = 2.5;
/** Tolérance de mesure : un demi-pixel CSS — les rangées sont posées à la hauteur mesurée, arrondie. */
const EPSILON = 0.6;
/** Le recouvrement voulu entre deux rangées d'une suite vaut un pixel (`OWN_ROW_RAIL_SEAM`). */
const MAX_OVERLAP = 1 + EPSILON;

/**
 * Les boîtes d'un message, lues EN PAGE : la rangée, son filet, et ce que le
 * navigateur en peint. Toute la lecture vit dans le rappel — `evaluate`
 * sérialise la fonction, elle ne partage rien avec ce module.
 */
const readRun = (wanted) => {
  const probeOf = (id) => {
    const row = document.querySelector(`main [data-reading-mode][data-message="${id}"]`);
    if (row === null) return null;
    const rail = row.querySelector('[data-own-rail]');
    const box = (el) => {
      const r = el.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width };
    };
    /* L'ACCENT, tel que la cascade le résout SUR LA RANGÉE : une sonde y pose `var(--accent)` — jamais une teinte écrite ici. */
    const accentProbe = document.createElement('i');
    accentProbe.style.backgroundColor = 'var(--accent)';
    row.appendChild(accentProbe);
    const accent = getComputedStyle(accentProbe).backgroundColor;
    accentProbe.remove();
    const painted = rail === null ? null : getComputedStyle(rail);
    return {
      mode: row.getAttribute('data-reading-mode'),
      row: box(row),
      rail: rail === null ? null : box(rail),
      railCount: row.querySelectorAll('[data-own-rail]').length,
      railColor: painted === null ? null : painted.backgroundColor,
      railPointerEvents: painted === null ? null : painted.pointerEvents,
      railPosition: painted === null ? null : painted.position,
      railAriaHidden: rail === null ? null : rail.getAttribute('aria-hidden'),
      accent,
    };
  };
  return Object.fromEntries(wanted.map((id) => [id, probeOf(id)]));
};

/**
 * LA LECTURE QUI A TENU DEUX FOIS (`settle-value.mjs`) : les rangées sont posées
 * par une translation à la hauteur mesurée de la précédente, et un fil qui vient
 * de monter peut encore se remesurer — une mesure prise au vol compterait un
 * jour qui n'existe plus une image plus tard. Une lecture n'est prête que si
 * toutes les rangées demandées sont montées.
 */
const settledRun = (page, ids) =>
  waitForValueSettled(page, readRun, ids, { pret: (run) => ids.every((id) => run[id] !== null) });

const near = (a, b, tolerance = EPSILON) => Math.abs(a - b) <= tolerance;

export async function checkOwnRowRail({ browser, BASE, setScheme, preferFocal, expect }) {
  for (const mode of ['script', 'focal']) {
    const label = `[${mode}]`;
    const rhythm = rowRhythm(mode);
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'fr-FR' });
    await setScheme(context, 'light');
    if (mode === 'focal') await preferFocal(context);
    const page = await pageAtFrozenInstant(context);
    await page.goto(`${BASE}${THREAD}`, { waitUntil: 'load' });
    await page.waitForSelector('main li');
    /* `m1` est CENTRÉE : l'élection de Focal se pose sur elle, loin de la suite mesurée. */
    await scrollRowIntoView(page, OTHERS[0]);
    const mounted = await awaitCondition(
      page,
      (ids) => ids.every((id) => document.querySelector(`main [data-reading-mode][data-message="${id}"]`) !== null),
      [HEAD, TAIL, ...OTHERS],
    );
    expect(mounted, `${label} la suite de deux messages de moi et ses deux voisins sont montés`);
    if (!mounted) {
      await context.close();
      continue;
    }

    const probes = await settledRun(page, [HEAD, TAIL, ...OTHERS]);
    expect(probes !== undefined, `${label} la suite mesurée tient deux lectures identiques (le fil ne bouge plus)`);
    if (probes === undefined) {
      await context.close();
      continue;
    }
    const head = probes[HEAD];
    const tail = probes[TAIL];

    expect(head.mode === mode && tail.mode === mode, `${label} la rangée mesurée EST une rangée ${mode} (obtenu ${head.mode}/${tail.mode})`);
    expect(
      head.railCount === 1 && tail.railCount === 1,
      `${label} chacun de MES messages porte UN filet (obtenu ${head.railCount} et ${tail.railCount})`,
    );
    expect(
      OTHERS.every((id) => probes[id].railCount === 0),
      `${label} aucun message d'autrui ne porte de filet (obtenu ${OTHERS.map((id) => probes[id].railCount).join(', ')})`,
    );
    if (head.rail === null || tail.rail === null) {
      await context.close();
      continue;
    }

    expect(
      near(head.rail.width, RAIL_WIDTH, 0.05) && near(tail.rail.width, RAIL_WIDTH, 0.05),
      `${label} le filet mesure ${RAIL_WIDTH} px de large (obtenu ${head.rail.width} et ${tail.rail.width})`,
    );
    expect(
      near(head.rail.left, head.row.left, 0.5) && near(tail.rail.left, tail.row.left, 0.5),
      `${label} le filet est collé au bord d'attaque de sa rangée (écart ${(head.rail.left - head.row.left).toFixed(2)} et ${(tail.rail.left - tail.row.left).toFixed(2)})`,
    );
    expect(
      head.railColor === head.accent && tail.railColor === tail.accent && head.accent !== 'rgba(0, 0, 0, 0)',
      `${label} le filet est peint de l'ACCENT que résout var(--accent) sur sa rangée (filet ${head.railColor}, accent ${head.accent})`,
    );
    expect(
      head.railAriaHidden === 'true' && head.railPointerEvents === 'none' && head.railPosition === 'absolute',
      `${label} le filet est un décor hors flux : aria-hidden, pointer-events none, position absolute (obtenu ${head.railAriaHidden}, ${head.railPointerEvents}, ${head.railPosition})`,
    );

    const headOffset = head.rail.top - head.row.top;
    expect(
      near(headOffset, rhythm.groupTopPadding),
      `${label} la TÊTE de suite commence après sa respiration de tête, ${rhythm.groupTopPadding} px sous le haut de la rangée (obtenu ${headOffset.toFixed(2)})`,
    );
    const tailOffset = tail.rail.top - tail.row.top;
    expect(near(tailOffset, 0), `${label} une rangée de CONTINUATION porte son filet dès le haut de la rangée (obtenu ${tailOffset.toFixed(2)})`);
    const tailBottom = tail.row.bottom - tail.rail.bottom;
    expect(near(tailBottom, 0), `${label} la QUEUE de suite finit au bas de sa rangée, marge basse comprise (obtenu ${tailBottom.toFixed(2)})`);

    const joint = tail.rail.top - head.rail.bottom;
    expect(
      joint <= EPSILON / 6 && joint >= -MAX_OVERLAP,
      `${label} aucun jour entre les deux morceaux du filet : le bas du premier rejoint le haut du second, recouvrement d'un pixel au plus (écart ${joint.toFixed(2)})`,
    );

    /* DE DROITE À GAUCHE : le filet suit l'attaque de la rangée — la propriété est logique, la mesure le prouve sur la page. */
    await page.evaluate(() => {
      document.documentElement.dir = 'rtl';
    });
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const mirrored = (await settledRun(page, [HEAD]))?.[HEAD];
    expect(
      mirrored?.rail != null && near(mirrored.rail.right, mirrored.row.right, 0.5) && mirrored.rail.left > mirrored.row.left + 1,
      `${label} en lecture de droite à gauche, le filet passe au bord droit de la rangée (${mirrored?.rail == null ? 'aucune lecture' : `filet ${mirrored.rail.left.toFixed(1)}→${mirrored.rail.right.toFixed(1)}, rangée ${mirrored.row.left.toFixed(1)}→${mirrored.row.right.toFixed(1)}`})`,
    );
    await context.close();
  }
}
