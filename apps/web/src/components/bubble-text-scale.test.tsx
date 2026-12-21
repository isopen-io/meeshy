import { describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { MESSAGE_EFFECT_FLAGS } from '@meeshy/shared/types/message-effect-flags';
import { withTextScaleStep } from '@meeshy/shared/types/message-text-scale';

import type { Message } from '@/lib/api/types';
import { hasDecorativeEffects } from '@/lib/effects-playback';
import type { PlacedMessage } from '@/lib/grouping';
import { messageTextScaleStyle } from '@/lib/view/message-text-scale';

import { Bubble } from './bubble';
import { FocalRow } from './focal-row';

/**
 * LA BULLE REND LA TAILLE CHOISIE À L'ENVOI (#23153, jumelle de `BubbleContentBuilder` iOS, #23152). Le palier vit
 * dans `effectFlags` (bits 20 à 22) ; la bulle multiplie la taille de texte DU LECTEUR (`--text-bubble`), donc un
 * lecteur qui a agrandi son texte garde son agrandissement. Le palier n'est pas un effet : ni plan d'effet, ni
 * pastille. Les DEUX peaux du fil le rendent (Bulles et Focal) — même message, même taille.
 */
const message = (effectFlags?: number): Message => ({
  id: 'm-scale',
  conversationId: 'c-scale',
  senderId: 'u-amina',
  content: 'Grand texte',
  originalLanguage: 'fr',
  messageType: 'text',
  messageSource: 'user',
  isEdited: false,
  isViewOnce: false,
  maxViewOnceCount: 1,
  viewOnceCount: 0,
  isBlurred: false,
  deliveredCount: 1,
  readCount: 1,
  reactionCount: 0,
  isEncrypted: false,
  createdAt: new Date('2026-12-19T09:00:00.000Z'),
  updatedAt: new Date('2026-12-19T09:00:00.000Z'),
  timestamp: new Date('2026-12-19T09:00:00.000Z'),
  translations: [],
  ...(effectFlags === undefined ? {} : { effectFlags }),
});

const placeOf = (m: Message): PlacedMessage => ({ message: m, head: true, tail: true, opensDay: null });

const bubble = (m: Message) =>
  renderToStaticMarkup(
    <Bubble place={placeOf(m)} languages={['fr']} isGrouped viewerId="u-viewer" ephemeralDeadline={{ state: 'none' }} onJumpToMessage={() => {}} />,
  );

const focal = (m: Message) =>
  renderToStaticMarkup(
    <FocalRow mode="focal" place={placeOf(m)} languages={['fr']} viewerId="u-viewer" ephemeralDeadline={{ state: 'none' }} onJumpToMessage={() => {}} />,
  );

describe('messageTextScaleStyle — le facteur du palier, relatif à la taille du lecteur', () => {
  test('sans palier, aucune taille n’est posée : la classe du corps décide', () => {
    expect(messageTextScaleStyle(undefined)).toEqual({});
    expect(messageTextScaleStyle(0)).toEqual({});
    expect(messageTextScaleStyle(MESSAGE_EFFECT_FLAGS.GLOW)).toEqual({});
  });

  test('chaque palier rend son facteur plein (×0,8 à ×2,5)', () => {
    expect(messageTextScaleStyle(withTextScaleStep(0, -2))).toEqual({ fontSize: 'calc(var(--text-bubble) * 0.8)' });
    expect(messageTextScaleStyle(withTextScaleStep(0, 2))).toEqual({ fontSize: 'calc(var(--text-bubble) * 1.5)' });
    expect(messageTextScaleStyle(withTextScaleStep(MESSAGE_EFFECT_FLAGS.BLURRED, 4))).toEqual({ fontSize: 'calc(var(--text-bubble) * 2.5)' });
  });

  test('le palier n’est pas un effet : aucun plan d’effet ne s’arme', () => {
    expect(hasDecorativeEffects(withTextScaleStep(0, 4))).toBe(false);
  });
});

describe.each([
  ['Bulles', bubble],
  ['Focal', focal],
] as const)('la peau %s', (_, render) => {
  test('rend le texte au palier choisi', () => {
    expect(render(message(withTextScaleStep(0, 3)))).toContain('font-size:calc(var(--text-bubble) * 2)');
  });

  test('un message sans palier garde la taille du lecteur', () => {
    const html = render(message());
    expect(html).toContain('Grand texte');
    expect(html).not.toContain('calc(var(--text-bubble)');
  });
});
