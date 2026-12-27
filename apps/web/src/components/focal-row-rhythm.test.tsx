import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { rowRhythm, type RowDensity } from '@meeshy/shared/utils/row-rhythm';

import { amina, message as messageOf, VIEWER_ID } from '@/lib/api/fixtures-base';
import type { Message } from '@/lib/api/types';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { FocalRow } from './focal-row';

/**
 * LE RYTHME VERTICAL DE LA RANGÉE PLATE SE LIT SUR LA DENSITÉ (#25144,
 * décision porteur du 2026-12-20 : « Script = lecture dense, Focal = lecture
 * aérée »).
 *
 * `mode` ne changeait RIEN à la disposition : la densité était calculée par
 * l'hôte (`readingMode`), transmise à la rangée, qui ne la lisait pas — deux
 * lectures, un seul fil resserré. Chaque témoin confronte la rangée RENDUE à la
 * LOI PARTAGÉE (`rowRhythm`, jamais à une cote de ce dépôt) : une rangée qui lit
 * encore une constante en dur rougit en Focal, là seulement où elle diffère.
 *
 * Témoin de STRUCTURE : happy-dom ne met rien en page. La mesure des écarts
 * réels (4 / 6 pt entre deux rangées d'une suite, 8 / 14 pt entre deux suites)
 * est celle du gate navigateur (`check-reading-mode.mjs`).
 */

const MODES: readonly RowDensity[] = ['script', 'focal'];

const BASE = (patch: Partial<Message> = {}): Message =>
  messageOf({
    id: 'm-rhythm',
    senderId: 'u-amina',
    sender: amina,
    content: 'Bonjour, comment vas-tu ?',
    originalLanguage: 'fr',
    translations: [],
    createdAt: new Date('2026-09-08T09:00:00.000Z'),
    ...patch,
  });

const render = (
  message: Message,
  { mode, head = true, tail = true, elected = false }: { readonly mode: RowDensity; readonly head?: boolean; readonly tail?: boolean; readonly elected?: boolean },
): HTMLElement => {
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
    />,
  );
  return host;
};

const px = (el: Element | null, property: string): string => (el as HTMLElement | null)?.style.getPropertyValue(property) ?? '';

const SYSTEM = (): Message => BASE({ id: 'm-system', messageType: 'system', messageSource: 'system', content: 'Amina a rejoint la conversation' });
const DELETED = (): Message => BASE({ id: 'm-deleted', deletedAt: new Date('2026-09-08T09:05:00.000Z') });
const WITH_REACTION = (): Message => BASE({ id: 'm-reaction', reactionSummary: { '👍': 2 } });

describe('FocalRow — la marge verticale et la tête de suite lisent la densité (#25144)', () => {
  beforeAll(() => {
    ensureHappyDomRegistered();
  });
  afterAll(async () => {
    await releaseHappyDomIfRegistered();
  });

  for (const mode of MODES) {
    const { paddingVertical, groupTopPadding } = rowRhythm(mode);

    test(`${mode} : une rangée de continuation porte ${paddingVertical} px en haut et en bas`, () => {
      const row = render(BASE(), { mode, head: false }).querySelector('[data-message]');
      expect(px(row, 'padding-block-start')).toBe(`${paddingVertical}px`);
      expect(px(row, 'padding-block-end')).toBe(`${paddingVertical}px`);
    });

    test(`${mode} : une tête de suite ajoute ${groupTopPadding} px à sa marge haute, la marge basse ne bouge pas`, () => {
      const row = render(BASE(), { mode, head: true }).querySelector('[data-message]');
      expect(px(row, 'padding-block-start')).toBe(`${paddingVertical + groupTopPadding}px`);
      expect(px(row, 'padding-block-end')).toBe(`${paddingVertical}px`);
    });

    test(`${mode} : la rangée SYSTÈME suit le même rythme, tête ou continuation`, () => {
      for (const head of [true, false]) {
        const row = render(SYSTEM(), { mode, head }).querySelector('[data-message]');
        expect({ head, start: px(row, 'padding-block-start'), end: px(row, 'padding-block-end') }).toEqual({
          head,
          start: `${paddingVertical + (head ? groupTopPadding : 0)}px`,
          end: `${paddingVertical}px`,
        });
      }
    });

    test(`${mode} : le tombstone d'un message SUPPRIMÉ suit le même rythme, tête ou continuation`, () => {
      for (const head of [true, false]) {
        const host = render(DELETED(), { mode, head });
        const row = host.querySelector('[data-message]');
        /* `[data-row-band]` n'existe que sur la rangée ordinaire : son absence prouve que c'est bien le tombstone. */
        expect({ head, tombstone: host.querySelector('[data-row-band]') === null, start: px(row, 'padding-block-start'), end: px(row, 'padding-block-end') }).toEqual({
          head,
          tombstone: true,
          start: `${paddingVertical + (head ? groupTopPadding : 0)}px`,
          end: `${paddingVertical}px`,
        });
      }
    });
  }

  test('Script reste dense, mais sa tête de suite passe de 4 à 6 px : le souffle de tête s’ADDITIONNE au pas, comme sur iOS (2 px ailleurs, 2 px en bas)', () => {
    const head = render(BASE(), { mode: 'script', head: true }).querySelector('[data-message]');
    const inRun = render(BASE(), { mode: 'script', head: false }).querySelector('[data-message]');
    expect([px(head, 'padding-block-start'), px(head, 'padding-block-end')]).toEqual(['6px', '2px']);
    expect([px(inRun, 'padding-block-start'), px(inRun, 'padding-block-end')]).toEqual(['2px', '2px']);
  });

  test('Focal est plus haut que Script de la même rangée, tête comme continuation', () => {
    for (const head of [true, false]) {
      const dense = render(BASE(), { mode: 'script', head }).querySelector('[data-message]');
      const aired = render(BASE(), { mode: 'focal', head }).querySelector('[data-message]');
      const total = (row: Element | null) => parseFloat(px(row, 'padding-block-start')) + parseFloat(px(row, 'padding-block-end'));
      expect({ head, aired: total(aired) > total(dense) }).toEqual({ head, aired: true });
    }
  });
});

describe('FocalRow — l’écart entre blocs et la ligne de drapeaux lisent la densité (#25144)', () => {
  beforeAll(() => {
    ensureHappyDomRegistered();
  });
  afterAll(async () => {
    await releaseHappyDomIfRegistered();
  });

  for (const mode of MODES) {
    const { paddingVertical, flagLineTuck } = rowRhythm(mode);

    test(`${mode} : l'identité de la tête laisse ${paddingVertical} px avant le contenu — l'écart entre deux blocs`, () => {
      const identity = render(BASE(), { mode, head: true }).querySelector('[data-identity]');
      expect(px(identity, 'padding-block-end')).toBe(`${paddingVertical}px`);
    });

    test(`${mode} : la ligne basse garde ${paddingVertical + flagLineTuck} px d'air au-dessus d'elle (l'écart entre blocs et ce que la ligne rend)`, () => {
      const line = render(WITH_REACTION(), { mode }).querySelector('[data-row-bottom-line]');
      expect(line).not.toBeNull();
      expect(px(line, 'padding-block-start')).toBe(`${paddingVertical + flagLineTuck}px`);
    });

    test(`${mode} : la rangée élue réserve la MÊME hauteur qu'une ligne basse réelle, sans quoi l'élection la ferait sauter`, () => {
      const host = render(BASE({ id: 'm-elected' }), { mode, elected: true });
      const reserve = host.querySelector('[data-focus-reserve]');
      expect(reserve).not.toBeNull();
      expect(px(reserve?.parentElement ?? null, 'padding-block-start')).toBe(`${paddingVertical + flagLineTuck}px`);
    });
  }

  test('aucun écart vertical de la rangée plate ne reste en classe utilitaire figée : la densité les décide', () => {
    const host = render(WITH_REACTION(), { mode: 'focal', head: true });
    expect(host.querySelector('[data-identity]')?.classList.contains('pb-0.5')).toBe(false);
    expect(host.querySelector('[data-row-bottom-line]')?.classList.contains('pt-1')).toBe(false);
  });
});
