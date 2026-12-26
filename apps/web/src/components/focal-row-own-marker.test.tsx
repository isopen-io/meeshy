import { readFileSync } from 'node:fs';

import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { rowRhythm, type RowDensity } from '@meeshy/shared/utils/row-rhythm';

import { amina, message as messageOf, VIEWER_ID } from '@/lib/api/fixtures-base';
import type { Message } from '@/lib/api/types';
import { OWN_ROW_RAIL_WIDTH } from '@/lib/reading-mode/metrics';
import { statusLabel } from '@/lib/view/message-status-label';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { FocalRow } from './focal-row';

/**
 * MES MESSAGES GARDENT LEUR MARQUE DANS LA RANGÉE PLATE (#25144, décision porteur
 * du 2026-12-20).
 *
 * La rangée plate n'a ni bulle ni alignement à droite : sans marque, un fil
 * Script ou Focal ne dit plus lesquels de ses messages sont les miens. Le filet
 * est une barre verticale de 2,5 px à l'attaque de la rangée, dans l'ACCENT de la
 * conversation (`var(--accent)`, jamais une couleur écrite ici), CONTINUE sur
 * toute la suite — elle traverse la marge entre deux rangées d'une même suite,
 * jamais la respiration de TÊTE de suite — et purement décorative.
 *
 * Témoins de STRUCTURE : happy-dom ne met rien en page. La continuité mesurée au
 * pixel (aucune couture entre deux rangées de la suite) est celle du gate
 * navigateur (`check-reading-mode.mjs`).
 *
 * La seconde moitié du fichier garde ce qui accompagne le filet : l'état « pas
 * encore parti » de MON message reste visible au repos, comme sur iOS
 * (`FocalMetaRow.showsDeliveryAtRest`) — le reste de la colonne méta paraît au
 * geste.
 */

const MODES: readonly RowDensity[] = ['script', 'focal'];

const BASE = (patch: Partial<Message> = {}): Message =>
  messageOf({
    id: 'm-own',
    senderId: VIEWER_ID,
    sender: amina,
    content: 'Je passe te prendre à huit heures.',
    originalLanguage: 'fr',
    translations: [],
    createdAt: new Date('2026-09-08T09:00:00.000Z'),
    ...patch,
  });

const RECEIVED = (patch: Partial<Message> = {}): Message => BASE({ id: 'm-received', senderId: 'u-amina', ...patch });

type Props = {
  readonly mode: RowDensity;
  readonly head?: boolean;
  readonly tail?: boolean;
  readonly elected?: boolean;
  readonly expired?: boolean;
  readonly localDelivery?: 'pending' | 'failed';
};

const render = (message: Message, { mode, head = true, tail = true, elected = false, expired = false, localDelivery }: Props): HTMLElement => {
  const host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(
    <FocalRow
      mode={mode}
      place={{ message, head, tail, opensDay: null }}
      languages={['fr', 'en']}
      viewerId={VIEWER_ID}
      ephemeralDeadline={{ state: 'none' }}
      onJumpToMessage={() => {}}
      {...(elected ? { elected: true } : {})}
      {...(expired ? { expired: true } : {})}
      {...(localDelivery === undefined ? {} : { localDelivery })}
    />,
  );
  return host;
};

/** Le `style` d'un élément, lu tel que le HTML le porte : happy-dom ne connaît pas toutes les propriétés logiques. */
const styleOf = (el: Element | null): Record<string, string> =>
  Object.fromEntries(
    (el?.getAttribute('style') ?? '')
      .split(';')
      .map((declaration) => declaration.split(/:(.*)/s))
      .filter(([name, value]) => name !== undefined && value !== undefined && name.trim() !== '')
      .map(([name, value]) => [name!.trim(), value!.trim()]),
  );

const rowOf = (host: HTMLElement): HTMLElement => host.querySelector('[data-message]') as HTMLElement;
const railsOf = (host: HTMLElement): Element[] => Array.from(host.querySelectorAll('[data-own-rail]'));
const px = (value: string | undefined): number => Number.parseFloat(value ?? 'NaN');

describe('FocalRow — le filet de MES messages (#25144)', () => {
  beforeAll(() => {
    ensureHappyDomRegistered();
  });
  afterAll(() => {
    releaseHappyDomIfRegistered();
  });

  for (const mode of MODES) {
    describe(mode, () => {
      test('mon message porte UN filet, celui d’un autre n’en porte aucun', () => {
        expect(railsOf(render(BASE(), { mode }))).toHaveLength(1);
        expect(railsOf(render(RECEIVED(), { mode }))).toHaveLength(0);
      });

      test('le filet est l’ACCENT de la conversation, jamais une couleur écrite', () => {
        const rail = railsOf(render(BASE(), { mode }))[0]!;
        expect(styleOf(rail)['background-color']).toBe('var(--accent)');
        expect(rail.getAttribute('style')).not.toMatch(/#[0-9a-f]{3,8}\b|rgb|hsl/i);
      });

      test('il mesure 2,5 px, à l’attaque de la rangée (propriété LOGIQUE : l’arabe et l’hébreu le posent à droite)', () => {
        const style = styleOf(railsOf(render(BASE(), { mode }))[0]!);
        expect(OWN_ROW_RAIL_WIDTH).toBe(2.5);
        expect(px(style['inline-size'])).toBe(OWN_ROW_RAIL_WIDTH);
        expect(px(style['inset-inline-start'])).toBe(0);
        expect(Object.keys(style)).not.toContain('left');
        expect(Object.keys(style)).not.toContain('width');
      });

      test('il est carré — des bouts arrondis pinceraient la barre à la jonction de deux rangées', () => {
        const style = styleOf(railsOf(render(BASE(), { mode }))[0]!);
        expect(Object.keys(style)).not.toContain('border-radius');
        expect(railsOf(render(BASE(), { mode }))[0]!.className).not.toMatch(/rounded/);
      });

      test('c’est un décor : masqué aux lecteurs d’écran, aucun toucher, aucun rôle, aucun focus', () => {
        const rail = railsOf(render(BASE(), { mode }))[0]!;
        expect(rail.getAttribute('aria-hidden')).toBe('true');
        expect(rail.className).toContain('pointer-events-none');
        expect(rail.hasAttribute('role')).toBe(false);
        expect(rail.hasAttribute('tabindex')).toBe(false);
        expect(rail.querySelector('*')).toBeNull();
        expect(rail.textContent).toBe('');
      });

      test('la rangée devient le repère du filet (`position: relative`) — et seulement elle, quand le message est le mien', () => {
        expect(styleOf(rowOf(render(BASE(), { mode })))['position']).toBe('relative');
        expect(Object.keys(styleOf(rowOf(render(RECEIVED(), { mode }))))).not.toContain('position');
      });

      test('en TÊTE de suite le filet part APRÈS la respiration de tête (`groupTopPadding`), jamais dans elle', () => {
        const style = styleOf(railsOf(render(BASE(), { mode, head: true }))[0]!);
        expect(px(style['inset-block-start'])).toBe(rowRhythm(mode).groupTopPadding);
      });

      test('en CONTINUATION il part du haut de la rangée, marge comprise : il traverse l’écart entre deux messages de la suite', () => {
        const style = styleOf(railsOf(render(BASE(), { mode, head: false }))[0]!);
        expect(px(style['inset-block-start'])).toBe(0);
      });

      test('il va jusqu’au bas de la rangée, marge basse comprise, sur la QUEUE de suite', () => {
        const style = styleOf(railsOf(render(BASE(), { mode, tail: true }))[0]!);
        expect(px(style['inset-block-end'])).toBe(0);
      });

      test('hors queue il déborde d’un cran sur la rangée suivante : aucune couture entre deux rangées de la suite', () => {
        const style = styleOf(railsOf(render(BASE(), { mode, tail: false }))[0]!);
        expect(px(style['inset-block-end'])).toBeLessThan(0);
        expect(px(style['inset-block-end'])).toBeGreaterThanOrEqual(-1);
      });

      test('le message SUPPRIMÉ de la suite garde le sien — son absence ouvrirait un trou dans la barre', () => {
        const deleted = render(BASE({ deletedAt: new Date('2026-09-08T09:05:00.000Z') }), { mode, head: false, tail: false });
        expect(railsOf(deleted)).toHaveLength(1);
        expect(styleOf(rowOf(deleted))['position']).toBe('relative');
        const rail = styleOf(railsOf(deleted)[0]!);
        expect(px(rail['inset-block-start'])).toBe(0);
        expect(px(rail['inset-block-end'])).toBeLessThan(0);
        expect(railsOf(render(RECEIVED({ deletedAt: new Date('2026-09-08T09:05:00.000Z') }), { mode }))).toHaveLength(0);
      });

      test('le message supprimé en TÊTE part, lui aussi, après la respiration de tête', () => {
        const deleted = render(BASE({ deletedAt: new Date('2026-09-08T09:05:00.000Z') }), { mode, head: true });
        expect(px(styleOf(railsOf(deleted)[0]!)['inset-block-start'])).toBe(rowRhythm(mode).groupTopPadding);
      });

      test('un message protégé (flouté) est encore mon message : il porte le filet', () => {
        expect(railsOf(render(BASE({ isBlurred: true }), { mode }))).toHaveLength(1);
      });

      test('la rangée ÉLUE le garde : l’élection ne fait pas disparaître qui parle', () => {
        expect(railsOf(render(BASE(), { mode, elected: true }))).toHaveLength(1);
      });

      test('un avis SYSTÈME n’a pas d’auteur : aucun filet, même signé de moi', () => {
        const notice = BASE({ id: 'm-system', messageType: 'system', messageSource: 'system', content: 'Vous avez rejoint la conversation' });
        const host = render(notice, { mode });
        expect(railsOf(host)).toHaveLength(0);
        expect(Object.keys(styleOf(rowOf(host)))).not.toContain('position');
      });

      test('la rangée d’un éphémère EXPIRÉ ne dessine rien : aucun filet', () => {
        const host = render(BASE(), { mode, expired: true });
        expect(railsOf(host)).toHaveLength(0);
        expect(host.querySelectorAll('[data-own-rail]')).toHaveLength(0);
      });
    });
  }
});

describe('FocalRow — l’état « pas encore parti » de MON message reste visible au repos (#25144)', () => {
  beforeAll(() => {
    ensureHappyDomRegistered();
  });
  afterAll(() => {
    releaseHappyDomIfRegistered();
  });

  const sheet = readFileSync(new URL('../styles/thread-scene.css', import.meta.url).pathname, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const ruleOf = (selector: string): string => {
    const start = sheet.indexOf(`${selector} {`);
    expect(start).toBeGreaterThanOrEqual(0);
    return sheet.slice(start, sheet.indexOf('}', start));
  };

  for (const mode of MODES) {
    describe(mode, () => {
      test('l’horloge d’un envoi en cours vit HORS de `.focal-meta` — cette colonne vaut `opacity: 0` au repos', () => {
        const host = render(BASE(), { mode, localDelivery: 'pending' });
        const pinned = host.querySelector('[data-pending-delivery]');
        expect(pinned).not.toBeNull();
        expect(pinned!.closest('.focal-meta')).toBeNull();
        expect(pinned!.innerHTML).toContain(statusLabel('pending'));
      });

      test('et UNE SEULE fois : la colonne méta ne porte plus l’accusé tant qu’il est épinglé', () => {
        const host = render(BASE(), { mode, localDelivery: 'pending' });
        expect(host.querySelectorAll(`[title="${statusLabel('pending')}"], svg title`).length).toBeLessThanOrEqual(1);
        expect(host.querySelector('.focal-meta')!.querySelector('svg')).toBeNull();
        expect(host.querySelector('.focal-meta time')).not.toBeNull();
      });

      test('elle se pose juste APRÈS l’heure : l’ordre au révélé reste « heure, accusé »', () => {
        const host = render(BASE(), { mode, localDelivery: 'pending' });
        expect(host.querySelector('.focal-meta')!.nextElementSibling).toBe(host.querySelector('[data-pending-delivery]'));
      });

      test('la boîte est un décor : masquée aux lecteurs d’écran, l’état est déjà dans le libellé de la rangée', () => {
        const pinned = render(BASE(), { mode, localDelivery: 'pending' }).querySelector('[data-pending-delivery]')!;
        expect(pinned.getAttribute('aria-hidden')).toBe('true');
      });

      test('une fois parti, l’accusé retourne dans la colonne méta et paraît au geste, comme l’heure', () => {
        const host = render(BASE(), { mode });
        expect(host.querySelector('[data-pending-delivery]')).toBeNull();
        expect(host.querySelector('.focal-meta')!.querySelector('svg')).not.toBeNull();
      });

      test('un message REÇU n’a aucun accusé à épingler', () => {
        expect(render(RECEIVED(), { mode, localDelivery: 'pending' }).querySelector('[data-pending-delivery]')).toBeNull();
      });

      test('un envoi ÉCHOUÉ ne passe pas par là : sa bande « Non envoyé » le dit déjà, hors de la colonne méta', () => {
        const host = render(BASE(), { mode, localDelivery: 'failed' });
        expect(host.querySelector('[data-pending-delivery]')).toBeNull();
        expect(host.querySelector('[data-send-failed]')).not.toBeNull();
      });
    });
  }

  test('sur la rangée ÉLUE la boîte s’efface : le tampon de l’élue porte déjà l’accusé, le doubler serait un second texte', () => {
    expect(ruleOf(`[data-elected='true'] [data-pending-delivery]`)).toContain('visibility: hidden');
  });

  test('la boîte n’hérite d’aucune règle de la colonne méta : au repos elle n’est PAS transparente', () => {
    expect(sheet).not.toMatch(/\[data-pending-delivery\]\s*\{[^}]*opacity:\s*0/);
  });
});
