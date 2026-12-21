import { describe, expect, test } from 'bun:test';

import type { HttpRequest } from '@/lib/api/http';

import { decodeCallTranscript, loadCallTranscript, transcriptEntries, transcriptLines, transcriptNotes, type CallTranscript } from './call-transcript';

/**
 * LA TRANSCRIPTION D'APRÈS L'APPEL (#8048, G6) — la forme servie par
 * `GET /calls/:callId/transcript`, et ce que le lecteur en LIT : le Prisme
 * descendu rang par rang, jamais la première traduction venue.
 */

const wire = {
  callId: 'call-1',
  conversationId: 'c-1',
  callStartedAt: '2026-09-26T09:00:00.000Z',
  total: 3,
  hasMore: false,
  segments: [
    { id: 't-3', speakerId: 'u-peer', speakerDisplayName: 'Kwame', text: 'Great, let’s go.', language: 'en', confidence: 0.9, capturedAtMs: Date.parse('2026-09-26T09:01:15.000Z'), translations: [{ targetLanguage: 'es', translatedText: 'Genial, vamos.' }] },
    { id: 't-1', speakerId: 'u-peer', speakerDisplayName: 'Kwame', text: 'Hi, can you hear me?', language: 'en', confidence: null, capturedAtMs: Date.parse('2026-09-26T09:00:04.000Z'), translations: [{ targetLanguage: 'es', translatedText: 'Hola' }, { targetLanguage: 'fr', translatedText: 'Salut, tu m’entends ?' }] },
    { id: 't-2', speakerId: 'u-me', speakerDisplayName: null, text: 'Oui, très bien.', language: 'fr', confidence: 0.8, capturedAtMs: Date.parse('2026-09-26T09:00:09.000Z'), translations: [{ targetLanguage: 'en', translatedText: 'Yes, very well.' }] },
    { id: 'vide', speakerId: 'u-peer', text: '  ', language: 'en', capturedAtMs: 0 },
    { pasUnSegment: true },
  ],
  captures: [
    { id: 'cap-2', participantId: null, userId: null, displayName: null, kind: 'call-recording-stopped', offsetMs: 80_000, at: '2026-09-26T09:01:20.000Z' },
    { id: 'cap-1', participantId: 'p-peer', userId: 'u-peer', displayName: 'Kwame', kind: 'screenshot', offsetMs: 10_000, at: '2026-09-26T09:00:10.000Z' },
    { id: 'cap-x', participantId: 'p-peer', userId: 'u-peer', displayName: 'Kwame', kind: 'selfie', offsetMs: 1, at: '2026-09-26T09:00:00.000Z' },
  ],
};

const reader = { viewerId: 'u-me', languages: ['fr', 'en'] } as const;

describe('la transcription d’après l’appel (#8048)', () => {
  test('les lignes suivent l’heure de capture, datées depuis le début de l’appel', () => {
    const transcript = decodeCallTranscript(wire) as CallTranscript;
    expect(transcriptLines(transcript, reader).map((line) => [line.id, line.offsetMs])).toEqual([
      ['t-1', 4_000],
      ['t-2', 9_000],
      ['t-3', 75_000],
    ]);
  });

  test('la parole d’un autre descend le Prisme du lecteur ; la mienne reste la mienne', () => {
    const lines = transcriptLines(decodeCallTranscript(wire) as CallTranscript, reader);
    expect(lines[0]).toMatchObject({ text: 'Salut, tu m’entends ?', language: 'fr', translated: true, original: 'Hi, can you hear me?', speakerName: 'Kwame', mine: false });
    expect(lines[1]).toMatchObject({ text: 'Oui, très bien.', translated: false, mine: true });
  });

  test('sans traduction vers une langue du lecteur, l’ORIGINAL — jamais la première traduction venue ; au rang 2, l’original déjà dans la langue', () => {
    const lines = transcriptLines(decodeCallTranscript(wire) as CallTranscript, reader);
    expect(lines[2]).toMatchObject({ text: 'Great, let’s go.', translated: false, language: 'en' });
    const spanish = transcriptLines(decodeCallTranscript(wire) as CallTranscript, { viewerId: 'u-me', languages: ['de', 'es'] });
    expect(spanish[2]).toMatchObject({ text: 'Genial, vamos.', language: 'es', translated: true });
  });

  test('#16665 — les captures se rangent à leur heure dans l’appel ; une sorte inconnue s’ignore', () => {
    expect(transcriptNotes(decodeCallTranscript(wire) as CallTranscript)).toEqual([
      { id: 'cap-1', kind: 'screenshot', userId: 'u-peer', name: 'Kwame', offsetMs: 10_000 },
      { id: 'cap-2', kind: 'call-recording-stopped', userId: null, name: null, offsetMs: 80_000 },
    ]);
  });

  test('#24130 — les sept gestes servis depuis le 2026-12-16 entrent au journal d’après l’appel ; une sorte inconnue s’ignore toujours', () => {
    const kinds = ['recording-stopped', 'screen-share-started', 'screen-share-stopped', 'audio-off', 'audio-on', 'video-off', 'video-on'] as const;
    const captures = [...kinds.map((kind, index) => ({ id: kind, userId: 'u-peer', displayName: 'Kwame', kind, offsetMs: index * 1_000 })), { id: 'x', kind: 'hand-raised', offsetMs: 9_999 }];
    expect(transcriptNotes(decodeCallTranscript({ ...wire, captures }) as CallTranscript).map((note) => note.kind)).toEqual([...kinds]);
  });

  test('P6.13 — phrases et captures se rangent à la MILLISECONDE ; à heure égale, la phrase d’abord, comme le journal vivant', () => {
    const transcript = decodeCallTranscript({ ...wire, segments: [{ id: 'a', speakerId: 'u-peer', text: 'A', language: 'en', capturedAtMs: Date.parse('2026-09-26T09:00:10.500Z') }, { id: 'b', speakerId: 'u-peer', text: 'B', language: 'en', capturedAtMs: Date.parse('2026-09-26T09:00:10.100Z') }], captures: [{ id: 'same', kind: 'screenshot', offsetMs: 10_500 }, { id: 'early', kind: 'screenshot', offsetMs: 10_900 }, { id: 'first', kind: 'screenshot', offsetMs: 10_050 }] }) as CallTranscript;
    const entries = transcriptEntries(transcriptLines(transcript, reader), transcriptNotes(transcript));
    expect(entries.map((entry) => (entry.type === 'line' ? entry.line.id : entry.note.id))).toEqual(['first', 'b', 'a', 'same', 'early']);
  });

  test('un corps illisible n’est pas une transcription', () => {
    expect(decodeCallTranscript({ segments: 'non' })).toBeNull();
    expect(decodeCallTranscript({ callId: 'c', segments: [] })).toEqual({ callId: 'c', startedAtMs: null, segments: [], captures: [] });
  });

  test('la passerelle est lue au bon chemin ; un refus (403) ou un appel inconnu (404) se lisent « rien », une panne reste une panne', async () => {
    const asked: HttpRequest[] = [];
    const transport = (status: number, data: unknown) => ({
      request: async (request: HttpRequest) => {
        asked.push(request);
        return status === 200 ? { ok: true as const, data } : { ok: false as const, status, error: 'x' };
      },
    });
    const ok = await loadCallTranscript({ source: 'gateway', transport: transport(200, wire) as never }, 'call 1');
    expect(asked[0]).toMatchObject({ method: 'GET', path: '/api/v1/calls/call%201/transcript?limit=100' });
    expect(ok.ok && ok.data?.segments).toHaveLength(3);
    expect(await loadCallTranscript({ source: 'gateway', transport: transport(403, null) as never }, 'c')).toEqual({ ok: true, data: null });
    expect((await loadCallTranscript({ source: 'gateway', transport: transport(500, null) as never }, 'c')).ok).toBe(false);
  });

  const segment = (n: number) => ({ id: `s-${n}`, speakerId: 'u-peer', text: `Line ${n}`, language: 'en', capturedAtMs: n, translations: [] });

  const paged = (pages: readonly (readonly [number, unknown])[]) => {
    const asked: HttpRequest[] = [];
    const transport = {
      request: async (request: HttpRequest) => {
        const [status, data] = pages[asked.length] ?? [500, null];
        asked.push(request);
        return status === 200 ? { ok: true as const, data } : { ok: false as const, status, error: 'x' };
      },
    };
    return { asked, transport };
  };

  const page = (from: number, count: number, hasMore: boolean) => ({ callId: 'call-1', callStartedAt: '2026-09-26T09:00:00.000Z', total: 250, hasMore, segments: Array.from({ length: count }, (_, n) => segment(from + n)) });

  test('TOUT l’appel, page après page : la passerelle sert cent segments à la fois, le journal d’après l’appel les lit tous (#8579)', async () => {
    const { asked, transport } = paged([
      [200, page(0, 100, true)],
      [200, page(100, 100, true)],
      [200, page(200, 50, false)],
    ]);
    const result = await loadCallTranscript({ source: 'gateway', transport: transport as never }, 'call-1');
    expect(asked.map((request) => request.path)).toEqual(['/api/v1/calls/call-1/transcript?limit=100', '/api/v1/calls/call-1/transcript?limit=100&offset=100', '/api/v1/calls/call-1/transcript?limit=100&offset=200']);
    expect(result.ok && result.data?.segments.map((entry) => entry.id)).toEqual(Array.from({ length: 250 }, (_, n) => `s-${n}`));
  });

  test('une page suivante refusée (trop de demandes) garde ce qui est déjà lu', async () => {
    const { transport } = paged([
      [200, page(0, 100, true)],
      [429, null],
    ]);
    const result = await loadCallTranscript({ source: 'gateway', transport: transport as never }, 'call-1');
    expect(result.ok && result.data?.segments).toHaveLength(100);
  });
});
