import { beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';

import { Badges, Check, EditedMark } from './message-blocks';

/**
 * T11 (#5936) — `Badges` peint épinglé + transféré, dans l'ordre reçu ;
 * `EditedMark` peint « modifié ». Les deux sont des composants PURS, sans
 * état ni effet — `renderToStaticMarkup` suffit (même patron que
 * `attachment-blocks.test.tsx`).
 */

describe('Badges', () => {
  test('épinglé + transféré, dans cet ordre — l’épingle seule et droite (#7599), teinte dédiée, texte italique', () => {
    const html = renderToStaticMarkup(
      <Badges
        badges={[
          { kind: 'pinned' },
          { kind: 'forwarded', attribution: { kind: 'group', name: 'Salon' } },
        ]}
      />,
    );
    expect(html).toContain('data-badge="pinned"');
    expect(html).not.toContain('rotate(45deg)');
    expect(html).not.toContain('épinglé<');
    expect(html.indexOf('data-badge="pinned"')).toBeLessThan(html.indexOf('data-badge="forwarded"'));
    expect(html).toContain('<em');
    expect(html).toContain('Transféré depuis Salon');
    /* TROIS TEINTES DISTINCTES, PAS L'INDIGO DE MARQUE (revue #5936, défaut
       majeur 9) — épinglé MONO-TEINTE `--ios-pinned` (glyphe ET texte),
       transféré `--color-ios-ink-3` (le cran `textMuted`) : ni l'un ni
       l'autre n'empruntent `--color-day-ink`, le jeton du séparateur de
       JOUR. */
    expect(html).toContain('var(--ios-pinned)');
    expect(html).toContain('var(--color-ios-ink-3)');
    expect(html).not.toContain('var(--color-day-ink)');
    /* `aria-hidden` (revue #5936, défaut majeur 8) — déjà dans `rowLabel`
       (`composeMessageLabel`) : un lecteur d'écran ne doit pas l'entendre
       deux fois. */
    expect(html).toContain('aria-hidden="true"');
  });

  test('« Généré par IA » se lit en toutes lettres, sous la teinte des étiquettes (#24282)', () => {
    const html = renderToStaticMarkup(<Badges badges={[{ kind: 'agentGenerated' }]} />);
    expect(html).toContain('data-badge="agent-generated"');
    expect(html).toContain('Généré par IA');
    expect(html).toContain('var(--color-ios-ink-3)');
  });

  test('[] ⇒ null (aucun nœud)', () => {
    const html = renderToStaticMarkup(<Badges badges={[]} />);
    expect(html).toBe('');
  });

  test('« modifié » n’est PAS peint ici — il a son propre composant', () => {
    const html = renderToStaticMarkup(
      <Badges badges={[{ kind: 'edited', byModerator: false }]} />,
    );
    expect(html).toBe('');
  });
});

describe('EditedMark', () => {
  beforeAll(async () => {
    await loadInterfaceCatalog('fr');
  });

  /* #11375 — la modification d'un tiers se DIT à l'écran, pour tous : le
     crayon seul laisserait croire que l'auteur a écrit ce texte. */
  test('modifié par un modérateur : le crayon ET les mots, visibles de tous', () => {
    const html = renderToStaticMarkup(<EditedMark onBrandBubble={false} byModerator />);
    expect(html).toContain('data-badge="edited-by-moderator"');
    expect(html).toContain('modifié par un modérateur');
  });

  test('modifié par l’auteur : le crayon seul, aucun mot', () => {
    const html = renderToStaticMarkup(<EditedMark onBrandBubble={false} byModerator={false} />);
    expect(html).toContain('data-badge="edited"');
    expect(html).not.toContain('modérateur');
  });

  test('« modifié » : le glyphe crayon SEUL (#7599), masqué du lecteur d’écran (déjà dans rowLabel), teinte selon la SURFACE', () => {
    const onBubble = renderToStaticMarkup(<EditedMark onBrandBubble />);
    expect(onBubble).toContain('data-badge="edited"');
    /* `aria-hidden` (revue #5936, défaut majeur 8), pas `aria-label` — le mot
       est déjà dans `rowLabel` (`composeMessageLabel`), le doubler ferait
       entendre « modifié » deux fois. */
    expect(onBubble).toContain('aria-hidden="true"');
    expect(onBubble).not.toContain('modifié');
    expect(onBubble).toContain('var(--color-meta-mine)');

    /* HORS de la boîte colorée — rangée plate, ou corps NU d'un emoji seul /
       d'un sticker : `white 70%` n'y a plus d'indigo derrière elle
       (revue-correction #5936, `BubbleFooter.compactMetaColor:62-66`). Le
       cran MÉTA (`--color-ios-ink-2` à `META_TEXT_OPACITY`), jamais
       `--color-day-ink` — celui-ci reste le jeton du séparateur de JOUR
       (revue #5936, défaut majeur 9). */
    const offBubble = renderToStaticMarkup(<EditedMark onBrandBubble={false} />);
    expect(offBubble).toContain('var(--color-ios-ink-2)');
    expect(offBubble).not.toContain('var(--color-day-ink)');
    expect(offBubble).not.toContain('var(--color-meta-mine)');
  });
});

/**
 * « LA COCHE OUVRE LA FICHE » (#7352, V4) — `Check` reste un glyphe PUR tant
 * qu'aucun hôte ne lui donne d'effet (loi 4) ; `onOpen` fourni le transforme
 * en un vrai `<button>`, jamais l'inverse. `renderToStaticMarkup` suffit :
 * cette moitié du témoin ne mesure que la FORME du DOM, l'autre moitié
 * (le clic déclenche l'effet) vit dans `bubble-open-detail.test.tsx`, seul
 * fichier de ce lot à monter un DOM interactif.
 */
describe('Check — #7352', () => {
  test('sans `onOpen` : un glyphe NU, jamais un bouton (comportement inchangé)', () => {
    const html = renderToStaticMarkup(<Check status="read" isMine />);
    expect(html).not.toContain('<button');
    expect(html).toContain('role="img"');
  });

  test('avec `onOpen` : un vrai `<button>`, nommé par son EFFET', () => {
    const html = renderToStaticMarkup(<Check status="read" isMine onOpen={() => {}} />);
    expect(html).toContain('<button');
    expect(html).toContain('type="button"');
    expect(html).toContain('aria-label="Voir les détails du message"');
  });

  test('un message REÇU (`isMine={false}`) reste `null` même avec `onOpen` — l’accusé n’a de sens que sur SON PROPRE envoi', () => {
    const html = renderToStaticMarkup(<Check status="read" isMine={false} onOpen={() => {}} />);
    expect(html).toBe('');
  });
});

describe('Check — la coche « lu » se distingue sur ma bulle (#10794)', () => {
  test('sur l’aplat, « lu » pose l’indigo 600 sur une pastille claire', () => {
    const html = renderToStaticMarkup(<Check status="read" isMine onFill />);
    expect(html).toContain('data-read-badge');
    expect(html).toContain('var(--ios-indigo-600)');
  });

  test('« distribué » n’a jamais de pastille : elle est le signe de la lecture', () => {
    expect(renderToStaticMarkup(<Check status="delivered" isMine onFill />)).not.toContain('data-read-badge');
  });

  test('hors aplat, « lu » garde sa teinte de thème, sans pastille', () => {
    const html = renderToStaticMarkup(<Check status="read" isMine />);
    expect(html).not.toContain('data-read-badge');
    expect(html).toContain('var(--color-read)');
  });
});
