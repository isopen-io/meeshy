import { describe, expect, test } from 'bun:test';

import type { Attachment, Message } from '@/lib/api/types';
import { mergeTimeline } from '@/lib/grouping';

/**
 * **LA MESSAGERIE SE RANGE SOUS SON APPEL** (#21180) — le vocal laissé après un
 * appel manqué se lit juste sous le résumé de CET appel, même quand un autre
 * message est arrivé entre les deux ; sans résumé dans la fenêtre, il reste à
 * son heure.
 */

const CALL = '65a0c0ffee0000000000abcd';

const msg = (id: string, at: string, extra: Partial<Message> = {}): Message => ({
  id,
  conversationId: 'c1',
  senderId: 'u-caller',
  content: '',
  originalLanguage: 'fr',
  messageType: 'text',
  messageSource: 'user',
  isEdited: false,
  isViewOnce: false,
  viewOnceCount: 0,
  isBlurred: false,
  deliveredCount: 0,
  readCount: 0,
  reactionCount: 0,
  isEncrypted: false,
  translations: [],
  createdAt: new Date(at),
  timestamp: new Date(at),
  ...extra,
});

const callNotice = (id: string, at: string, callId: string): Message =>
  msg(id, at, { messageType: 'system', messageSource: 'system', metadata: { kind: 'call', callId, outcome: 'missed', callType: 'audio' } });

const voice = (id: string, at: string, piece: Partial<Attachment>): Message =>
  msg(id, at, { messageType: 'audio', attachments: [{ id: `${id}-a`, mimeType: 'audio/webm', ...piece } as Attachment] });

describe('la messagerie sous le résumé de son appel (#21180)', () => {
  test('un message arrivé entre l’appel et la messagerie passe après elle', () => {
    const timeline = mergeTimeline(
      [
        callNotice('call', '2026-12-01T10:00:00Z', CALL),
        msg('other', '2026-12-01T10:00:20Z', { senderId: 'u-callee', content: 'Je te rappelle' }),
        voice('vm', '2026-12-01T10:01:30Z', { audioKind: 'voicemail', voicemailCallId: CALL }),
      ],
      [],
    );
    expect(timeline.map((m) => m.id)).toEqual(['call', 'vm', 'other']);
  });

  test('la bulle optimiste se range aussi sous l’appel', () => {
    const timeline = mergeTimeline(
      [callNotice('call', '2026-12-01T10:00:00Z', CALL), msg('other', '2026-12-01T10:00:20Z')],
      [voice('local', '2026-12-01T10:01:30Z', { audioKind: 'voicemail', voicemailCallId: CALL })],
    );
    expect(timeline.map((m) => m.id)).toEqual(['call', 'local', 'other']);
  });

  test('sans le résumé de son appel, ou rétrogradée en vocal, elle reste à son heure', () => {
    const orphan = mergeTimeline([msg('other', '2026-12-01T10:00:20Z'), voice('vm', '2026-12-01T10:01:30Z', { audioKind: 'voicemail', voicemailCallId: CALL })], []);
    expect(orphan.map((m) => m.id)).toEqual(['other', 'vm']);
    const demoted = mergeTimeline(
      [callNotice('call', '2026-12-01T10:00:00Z', CALL), msg('other', '2026-12-01T10:00:20Z'), voice('vm', '2026-12-01T10:01:30Z', { audioKind: 'voice', voicemailCallId: null })],
      [],
    );
    expect(demoted.map((m) => m.id)).toEqual(['call', 'other', 'vm']);
  });
});
