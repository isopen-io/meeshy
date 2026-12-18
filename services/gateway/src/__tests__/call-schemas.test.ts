/**
 * Call Validation Schemas Tests
 * Tests Zod schemas for all call-related Socket.IO events
 */

import {
  socketInitiateCallSchema,
  socketJoinCallSchema,
  socketSignalSchema,
  socketEndCallSchema,
  socketHeartbeatSchema,
  socketQualityReportSchema,
  socketReconnectingSchema,
  socketReconnectedSchema,
  socketTranscriptionSegmentSchema,
  socketTranscriptionActiveSchema,
  socketMediaToggleSchema,
  socketCallBackgroundedSchema,
  socketCallForegroundedSchema,
  socketCallScreenCaptureDetectedSchema,
  socketCallAnalyticsSchema,
} from '../validation/call-schemas';

const validMongoId = '507f1f77bcf86cd799439011';

describe('Call Validation Schemas', () => {
  describe('socketSignalSchema', () => {
    it('validates offer with SDP', () => {
      const result = socketSignalSchema.safeParse({
        callId: validMongoId,
        signal: {
          type: 'offer',
          from: 'user-1',
          to: 'user-2',
          sdp: 'v=0\r\no=- 1234 1 IN IP4 0.0.0.0\r\nm=audio 9 RTP/AVP 0\r\n',
        },
      });
      expect(result.success).toBe(true);
    });

    it('validates ice-restart with SDP', () => {
      const result = socketSignalSchema.safeParse({
        callId: validMongoId,
        signal: {
          type: 'ice-restart',
          from: 'user-1',
          to: 'user-2',
          sdp: 'v=0\r\no=- 5678 2 IN IP4 0.0.0.0\r\nm=audio 9 RTP/AVP 0\r\n',
        },
      });
      expect(result.success).toBe(true);
    });

    it('validates ice-candidate', () => {
      const result = socketSignalSchema.safeParse({
        callId: validMongoId,
        signal: {
          type: 'ice-candidate',
          from: 'user-1',
          to: 'user-2',
          candidate: 'candidate:1 1 udp 2130706431 192.168.1.1 5000 typ host',
        },
      });
      expect(result.success).toBe(true);
    });

    it('rejects offer without SDP', () => {
      const result = socketSignalSchema.safeParse({
        callId: validMongoId,
        signal: {
          type: 'offer',
          from: 'user-1',
          to: 'user-2',
        },
      });
      expect(result.success).toBe(false);
    });

    it('rejects SDP > 50KB', () => {
      const result = socketSignalSchema.safeParse({
        callId: validMongoId,
        signal: {
          type: 'offer',
          from: 'user-1',
          to: 'user-2',
          sdp: 'x'.repeat(51_000),
        },
      });
      expect(result.success).toBe(false);
    });

    it('rejects SDP missing v=0 version field (RFC 4566 structural check)', () => {
      const result = socketSignalSchema.safeParse({
        callId: validMongoId,
        signal: {
          type: 'offer',
          from: 'user-1',
          to: 'user-2',
          sdp: 'm=audio 9 RTP/AVP 0\r\n',
        },
      });
      expect(result.success).toBe(false);
    });

    it('rejects SDP missing m= media line (RFC 4566 structural check)', () => {
      const result = socketSignalSchema.safeParse({
        callId: validMongoId,
        signal: {
          type: 'offer',
          from: 'user-1',
          to: 'user-2',
          sdp: 'v=0\r\no=- 1234 1 IN IP4 0.0.0.0\r\n',
        },
      });
      expect(result.success).toBe(false);
    });

    it('accepts empty string as ICE end-of-candidates marker (RFC 8445 §8.2.1)', () => {
      const result = socketSignalSchema.safeParse({
        callId: validMongoId,
        signal: {
          type: 'ice-candidate',
          from: 'user-1',
          to: 'user-2',
          candidate: '',
        },
      });
      expect(result.success).toBe(true);
    });

    it('rejects ICE candidate missing "candidate:" prefix (RFC 8445)', () => {
      const result = socketSignalSchema.safeParse({
        callId: validMongoId,
        signal: {
          type: 'ice-candidate',
          from: 'user-1',
          to: 'user-2',
          candidate: 'not-a-valid-ice-line',
        },
      });
      expect(result.success).toBe(false);
    });

    it('rejects unknown signal type', () => {
      const result = socketSignalSchema.safeParse({
        callId: validMongoId,
        signal: {
          type: 'unknown-type',
          from: 'user-1',
          to: 'user-2',
          sdp: 'test',
        },
      });
      expect(result.success).toBe(false);
    });

    // Cycle 107 — le schéma est passé d'un objet PLAT gardé par un `.refine` à
    // une union DISCRIMINÉE. Les contraintes d'exécution sont les mêmes (les
    // témoins ci-dessus, écrits contre la forme plate, passent inchangés) ; ce
    // qui change est que chaque membre ne déclare plus que SES champs, donc que
    // Zod RETIRE ceux de l'autre.
    //
    // Ce n'est pas cosmétique : le relais émet `validation.data` et jamais
    // `data`, précisément pour qu'un client ne puisse pas glisser de champs
    // arbitraires dans la charge de signalisation du pair. Un `sdp` accroché à
    // un `ice-candidate` traversait ; il ne traverse plus.
    it('retire le sdp accroché à un ice-candidate (il ne se relaie plus au pair)', () => {
      const result = socketSignalSchema.safeParse({
        callId: validMongoId,
        signal: {
          type: 'ice-candidate',
          from: 'user-1',
          to: 'user-2',
          candidate: 'candidate:1 1 udp 2130706431 192.168.1.1 5000 typ host',
          sdp: 'v=0\r\nm=audio 9 RTP/AVP 0\r\n',
        },
      });
      expect(result.success).toBe(true);
      expect(result.success && result.data.signal).not.toHaveProperty('sdp');
    });

    it('retire les champs ICE accrochés à une offre', () => {
      const result = socketSignalSchema.safeParse({
        callId: validMongoId,
        signal: {
          type: 'offer',
          from: 'user-1',
          to: 'user-2',
          sdp: 'v=0\r\no=- 1234 1 IN IP4 0.0.0.0\r\nm=audio 9 RTP/AVP 0\r\n',
          candidate: 'candidate:1 1 udp 2130706431 192.168.1.1 5000 typ host',
          sdpMLineIndex: 0,
          sdpMid: 'audio',
        },
      });
      expect(result.success).toBe(true);
      const signal = result.success ? result.data.signal : undefined;
      expect(signal).not.toHaveProperty('candidate');
      expect(signal).not.toHaveProperty('sdpMLineIndex');
      expect(signal).not.toHaveProperty('sdpMid');
    });

    it('rejects invalid MongoDB callId', () => {
      const result = socketSignalSchema.safeParse({
        callId: 'not-a-mongo-id',
        signal: {
          type: 'offer',
          from: 'user-1',
          to: 'user-2',
          sdp: 'v=0',
        },
      });
      expect(result.success).toBe(false);
    });

    // §3.5 — the negotiation epoch MUST survive validation. Zod strips
    // undeclared keys by default, which is exactly why a NON-declared field
    // would be lost on the opaque relay. Proving both halves here documents
    // the mechanism and guards against a regression that silently drops the
    // epoch (which would re-open the stale-offer race the field prevents).
    it('preserves negotiationId on offer (not stripped by validation)', () => {
      const result = socketSignalSchema.safeParse({
        callId: validMongoId,
        signal: {
          type: 'offer',
          from: 'user-1',
          to: 'user-2',
          sdp: 'v=0\r\no=- 1234 1 IN IP4 0.0.0.0\r\nm=audio 9 RTP/AVP 0\r\n',
          negotiationId: 7,
        },
      });
      expect(result.success).toBe(true);
      expect(result.success && result.data.signal.negotiationId).toBe(7);
    });

    it('preserves negotiationId on ice-candidate', () => {
      const result = socketSignalSchema.safeParse({
        callId: validMongoId,
        signal: {
          type: 'ice-candidate',
          from: 'user-1',
          to: 'user-2',
          candidate: 'candidate:1 1 udp 2130706431 192.168.1.1 5000 typ host',
          negotiationId: 3,
        },
      });
      expect(result.success).toBe(true);
      expect(result.success && result.data.signal.negotiationId).toBe(3);
    });

    it('accepts a signal without negotiationId (older clients ⇒ epoch absent)', () => {
      const result = socketSignalSchema.safeParse({
        callId: validMongoId,
        signal: {
          type: 'offer',
          from: 'user-1',
          to: 'user-2',
          sdp: 'v=0\r\nm=audio 9 RTP/AVP 0\r\n',
        },
      });
      expect(result.success).toBe(true);
      expect(result.success && result.data.signal.negotiationId).toBeUndefined();
    });

    it('rejects a negative negotiationId', () => {
      const result = socketSignalSchema.safeParse({
        callId: validMongoId,
        signal: {
          type: 'offer',
          from: 'user-1',
          to: 'user-2',
          sdp: 'v=0\r\n',
          negotiationId: -1,
        },
      });
      expect(result.success).toBe(false);
    });

    it('strips an undeclared field (documents the stripping the epoch avoids)', () => {
      const result = socketSignalSchema.safeParse({
        callId: validMongoId,
        signal: {
          type: 'offer',
          from: 'user-1',
          to: 'user-2',
          sdp: 'v=0\r\nm=audio 9 RTP/AVP 0\r\n',
          someUndeclaredField: 'value',
        },
      });
      expect(result.success).toBe(true);
      expect(result.success && (result.data.signal as Record<string, unknown>).someUndeclaredField).toBeUndefined();
    });

    // Calling-stack audit 2026-08-15 — `from`/`to`/`sdpMid` were the only
    // fields in this "strict size limits" schema without a `.max()`, leaving
    // Socket.IO's 1MB default frame size as the sole cap on a relayed field.
    it('rejects an oversized `from` field', () => {
      const result = socketSignalSchema.safeParse({
        callId: validMongoId,
        signal: {
          type: 'ice-candidate',
          from: 'x'.repeat(129),
          to: 'user-2',
          candidate: '',
        },
      });
      expect(result.success).toBe(false);
    });

    it('rejects an oversized `to` field', () => {
      const result = socketSignalSchema.safeParse({
        callId: validMongoId,
        signal: {
          type: 'ice-candidate',
          from: 'user-1',
          to: 'x'.repeat(129),
          candidate: '',
        },
      });
      expect(result.success).toBe(false);
    });

    it('accepts a `from`/`to` at exactly the 128-char boundary', () => {
      const result = socketSignalSchema.safeParse({
        callId: validMongoId,
        signal: {
          type: 'ice-candidate',
          from: 'x'.repeat(128),
          to: 'y'.repeat(128),
          candidate: '',
        },
      });
      expect(result.success).toBe(true);
    });

    it('rejects an oversized `sdpMid` field', () => {
      const result = socketSignalSchema.safeParse({
        callId: validMongoId,
        signal: {
          type: 'ice-candidate',
          from: 'user-1',
          to: 'user-2',
          candidate: 'candidate:1 1 udp 2130706431 192.168.1.1 5000 typ host',
          sdpMid: 'x'.repeat(257),
        },
      });
      expect(result.success).toBe(false);
    });
  });

  describe('socketHeartbeatSchema', () => {
    it('validates valid heartbeat', () => {
      const result = socketHeartbeatSchema.safeParse({ callId: validMongoId });
      expect(result.success).toBe(true);
    });

    it('rejects missing callId', () => {
      const result = socketHeartbeatSchema.safeParse({});
      expect(result.success).toBe(false);
    });
  });

  describe('socketQualityReportSchema', () => {
    it('validates full quality report', () => {
      const result = socketQualityReportSchema.safeParse({
        callId: validMongoId,
        stats: {
          packetLoss: 2.5,
          rtt: 120,
          bitrate: { audio: 64, video: 500 },
          jitter: 15,
        },
      });
      expect(result.success).toBe(true);
    });

    it('validates minimal quality report', () => {
      const result = socketQualityReportSchema.safeParse({
        callId: validMongoId,
        stats: {
          packetLoss: 0,
          rtt: 50,
        },
      });
      expect(result.success).toBe(true);
    });

    it('rejects negative packet loss', () => {
      const result = socketQualityReportSchema.safeParse({
        callId: validMongoId,
        stats: { packetLoss: -1, rtt: 50 },
      });
      expect(result.success).toBe(false);
    });

    it('rejects packet loss > 100', () => {
      const result = socketQualityReportSchema.safeParse({
        callId: validMongoId,
        stats: { packetLoss: 101, rtt: 50 },
      });
      expect(result.success).toBe(false);
    });

    it('accepts availableOutgoingBitrateBps when present', () => {
      const result = socketQualityReportSchema.safeParse({
        callId: validMongoId,
        stats: { packetLoss: 2.5, rtt: 80, availableOutgoingBitrateBps: 1_500_000 },
      });
      expect(result.success).toBe(true);
    });

    it('rejects negative availableOutgoingBitrateBps', () => {
      const result = socketQualityReportSchema.safeParse({
        callId: validMongoId,
        stats: { packetLoss: 2.5, rtt: 80, availableOutgoingBitrateBps: -1 },
      });
      expect(result.success).toBe(false);
    });
  });

  describe('socketReconnectingSchema', () => {
    it('validates reconnecting event', () => {
      const result = socketReconnectingSchema.safeParse({
        callId: validMongoId,
        participantId: 'part-1',
        attempt: 1,
      });
      expect(result.success).toBe(true);
    });

    it('rejects attempt > 10', () => {
      const result = socketReconnectingSchema.safeParse({
        callId: validMongoId,
        participantId: 'part-1',
        attempt: 11,
      });
      expect(result.success).toBe(false);
    });

    it('rejects attempt < 1', () => {
      const result = socketReconnectingSchema.safeParse({
        callId: validMongoId,
        participantId: 'part-1',
        attempt: 0,
      });
      expect(result.success).toBe(false);
    });
  });

  describe('socketEndCallSchema', () => {
    it('validates end with reason', () => {
      const result = socketEndCallSchema.safeParse({
        callId: validMongoId,
        reason: 'completed',
      });
      expect(result.success).toBe(true);
    });

    it('validates end without reason', () => {
      const result = socketEndCallSchema.safeParse({ callId: validMongoId });
      expect(result.success).toBe(true);
    });

    it('rejects reason > 50 chars', () => {
      const result = socketEndCallSchema.safeParse({
        callId: validMongoId,
        reason: 'x'.repeat(51),
      });
      expect(result.success).toBe(false);
    });

    it('rejects reason with uppercase letters (whitelist: lowercase + underscore only)', () => {
      const result = socketEndCallSchema.safeParse({
        callId: validMongoId,
        reason: 'UserHangup',
      });
      expect(result.success).toBe(false);
    });

    it('rejects reason with special characters that could carry XSS payload', () => {
      const result = socketEndCallSchema.safeParse({
        callId: validMongoId,
        reason: '<script>alert(1)</script>',
      });
      expect(result.success).toBe(false);
    });

    it('accepts known CallEndReason values that match the whitelist', () => {
      const validReasons = ['completed', 'missed', 'failed', 'garbage_collected', 'heartbeat_timeout'];
      for (const reason of validReasons) {
        const result = socketEndCallSchema.safeParse({ callId: validMongoId, reason });
        expect(result.success).toBe(true);
      }
    });
  });

  describe('socketTranscriptionSegmentSchema', () => {
    it('validates transcription segment', () => {
      const result = socketTranscriptionSegmentSchema.safeParse({
        callId: validMongoId,
        segment: {
          text: 'Hello world',
          speakerId: 'user-1',
          startMs: 0,
          endMs: 1500,
          isFinal: true,
          confidence: 0.95,
          language: 'en',
        },
      });
      expect(result.success).toBe(true);
    });

    it('rejects empty text', () => {
      const result = socketTranscriptionSegmentSchema.safeParse({
        callId: validMongoId,
        segment: {
          text: '',
          speakerId: 'user-1',
          startMs: 0,
          endMs: 1000,
          isFinal: false,
          confidence: 0.5,
          language: 'fr',
        },
      });
      expect(result.success).toBe(false);
    });

    it('rejects confidence > 1', () => {
      const result = socketTranscriptionSegmentSchema.safeParse({
        callId: validMongoId,
        segment: {
          text: 'Test',
          speakerId: 'user-1',
          startMs: 0,
          endMs: 500,
          isFinal: true,
          confidence: 1.5,
          language: 'en',
        },
      });
      expect(result.success).toBe(false);
    });

    it('accepts optional journal metadata (id + capturedAtMs)', () => {
      const result = socketTranscriptionSegmentSchema.safeParse({
        callId: validMongoId,
        segment: {
          id: 'f81d4fae-7dec-4b57-b93a-2c675ddac001',
          text: 'Hello world',
          speakerId: 'user-1',
          startMs: 0,
          endMs: 1500,
          isFinal: true,
          confidence: 0.95,
          language: 'en',
          capturedAtMs: 1765650000000,
        },
      });
      expect(result.success).toBe(true);
    });

    it('rejects an oversized segment id', () => {
      const result = socketTranscriptionSegmentSchema.safeParse({
        callId: validMongoId,
        segment: {
          id: 'x'.repeat(65),
          text: 'Hello world',
          speakerId: 'user-1',
          startMs: 0,
          endMs: 1500,
          isFinal: true,
          confidence: 0.95,
          language: 'en',
        },
      });
      expect(result.success).toBe(false);
    });

    it('rejects a negative capturedAtMs', () => {
      const result = socketTranscriptionSegmentSchema.safeParse({
        callId: validMongoId,
        segment: {
          text: 'Hello world',
          speakerId: 'user-1',
          startMs: 0,
          endMs: 1500,
          isFinal: true,
          confidence: 0.95,
          language: 'en',
          capturedAtMs: -1,
        },
      });
      expect(result.success).toBe(false);
    });

    it('validates a transcription-active presence signal', () => {
      const result = socketTranscriptionActiveSchema.safeParse({
        callId: validMongoId,
        active: true,
      });
      expect(result.success).toBe(true);
    });

    it('rejects a transcription-active signal with a non-boolean active flag', () => {
      const result = socketTranscriptionActiveSchema.safeParse({
        callId: validMongoId,
        active: 'yes',
      });
      expect(result.success).toBe(false);
    });

    it('strips a client-supplied speakerDisplayName (server-stamped only)', () => {
      const result = socketTranscriptionSegmentSchema.safeParse({
        callId: validMongoId,
        segment: {
          text: 'Hello world',
          speakerId: 'user-1',
          speakerDisplayName: 'Spoofed Name',
          startMs: 0,
          endMs: 1500,
          isFinal: true,
          confidence: 0.95,
          language: 'en',
        },
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.segment).not.toHaveProperty('speakerDisplayName');
      }
    });

    // Un segment temporel ne peut PAS finir avant d'avoir commencé — même
    // classe d'invariant numérique que `nonnegative` sur les bornes, et
    // parité stricte avec `transcriptionSegmentSchema` du package partagé
    // (`packages/shared/utils/attachment-validators.ts`, durci itération 234).
    // Ce schéma est le seul gate d'un chemin qui, en aval, PERSISTE le
    // segment dans `Transcription`, l'envoie au traducteur (ZMQ) et le
    // diffuse à TOUS les participants de l'appel — une borne temporelle
    // renversée voyage jusque dans l'overlay de sous-titres et dans le
    // replay `GET /calls/:callId/transcript`, sans indice d'origine.
    it('rejects a segment whose endMs is strictly less than startMs', () => {
      const result = socketTranscriptionSegmentSchema.safeParse({
        callId: validMongoId,
        segment: {
          text: 'Hello world',
          speakerId: 'user-1',
          startMs: 1500,
          endMs: 500,
          isFinal: true,
          confidence: 0.95,
          language: 'en',
        },
      });
      expect(result.success).toBe(false);
    });

    // Bornes ÉGALES admises — segment ponctuel (zero-duration marker),
    // même classe de sanité numérique que `nonnegative` et miroir strict
    // de la refine posée sur `transcriptionSegmentSchema` (itération 234).
    it('accepts a zero-duration segment where endMs equals startMs', () => {
      const result = socketTranscriptionSegmentSchema.safeParse({
        callId: validMongoId,
        segment: {
          text: 'Hi',
          speakerId: 'user-1',
          startMs: 1500,
          endMs: 1500,
          isFinal: true,
          confidence: 0.95,
          language: 'en',
        },
      });
      expect(result.success).toBe(true);
    });
  });
});

describe('socketCallBackgroundedSchema', () => {
  const validMongoId2 = '507f1f77bcf86cd799439011';
  const validParticipantId = '507f1f77bcf86cd799439012';

  it('validates with required fields', () => {
    const result = socketCallBackgroundedSchema.safeParse({
      callId: validMongoId2,
      participantId: validParticipantId,
    });
    expect(result.success).toBe(true);
  });

  it('rejects missing participantId', () => {
    const result = socketCallBackgroundedSchema.safeParse({
      callId: validMongoId2,
    });
    expect(result.success).toBe(false);
  });

  it('rejects invalid callId', () => {
    const result = socketCallBackgroundedSchema.safeParse({
      callId: 'not-a-mongo-id',
      participantId: validParticipantId,
    });
    expect(result.success).toBe(false);
  });

  it('rejects empty participantId', () => {
    const result = socketCallBackgroundedSchema.safeParse({
      callId: validMongoId2,
      participantId: '',
    });
    expect(result.success).toBe(false);
  });
});

describe('socketCallForegroundedSchema', () => {
  const validMongoId2 = '507f1f77bcf86cd799439011';
  const validParticipantId = '507f1f77bcf86cd799439012';

  it('validates with required fields', () => {
    const result = socketCallForegroundedSchema.safeParse({
      callId: validMongoId2,
      participantId: validParticipantId,
    });
    expect(result.success).toBe(true);
  });

  it('rejects missing participantId', () => {
    const result = socketCallForegroundedSchema.safeParse({
      callId: validMongoId2,
    });
    expect(result.success).toBe(false);
  });

  it('rejects invalid callId', () => {
    const result = socketCallForegroundedSchema.safeParse({
      callId: 'short',
      participantId: validParticipantId,
    });
    expect(result.success).toBe(false);
  });
});

describe('socketCallScreenCaptureDetectedSchema', () => {
  const validMongoId2 = '507f1f77bcf86cd799439011';
  const validParticipantId = '507f1f77bcf86cd799439012';

  it('validates isCapturing: true', () => {
    const result = socketCallScreenCaptureDetectedSchema.safeParse({
      callId: validMongoId2,
      participantId: validParticipantId,
      isCapturing: true,
    });
    expect(result.success).toBe(true);
  });

  it('validates isCapturing: false', () => {
    const result = socketCallScreenCaptureDetectedSchema.safeParse({
      callId: validMongoId2,
      participantId: validParticipantId,
      isCapturing: false,
    });
    expect(result.success).toBe(true);
  });

  it('rejects missing isCapturing', () => {
    const result = socketCallScreenCaptureDetectedSchema.safeParse({
      callId: validMongoId2,
      participantId: validParticipantId,
    });
    expect(result.success).toBe(false);
  });

  it('rejects non-boolean isCapturing', () => {
    const result = socketCallScreenCaptureDetectedSchema.safeParse({
      callId: validMongoId2,
      participantId: validParticipantId,
      isCapturing: 'yes',
    });
    expect(result.success).toBe(false);
  });

  it('rejects missing participantId', () => {
    const result = socketCallScreenCaptureDetectedSchema.safeParse({
      callId: validMongoId2,
      isCapturing: true,
    });
    expect(result.success).toBe(false);
  });

  it('accepts kind "screenshot" and "recording" (#16665)', () => {
    for (const kind of ['screenshot', 'recording'] as const) {
      const result = socketCallScreenCaptureDetectedSchema.safeParse({
        callId: validMongoId2,
        participantId: validParticipantId,
        isCapturing: true,
        kind,
      });
      expect(result.success && result.data.kind).toBe(kind);
    }
  });

  it('accepts an unknown kind, which the handler reads as a recording (#16665)', () => {
    const result = socketCallScreenCaptureDetectedSchema.safeParse({
      callId: validMongoId2,
      participantId: validParticipantId,
      isCapturing: true,
      kind: 'selfie',
    });
    expect(result.success).toBe(true);
  });

  it('rejects an oversized kind (#16665)', () => {
    const result = socketCallScreenCaptureDetectedSchema.safeParse({
      callId: validMongoId2,
      participantId: validParticipantId,
      isCapturing: true,
      kind: 'x'.repeat(33),
    });
    expect(result.success).toBe(false);
  });
});

describe('socketCallAnalyticsSchema', () => {
  const validMongoId3 = '507f1f77bcf86cd799439099';
  const validPayload = {
    callId: validMongoId3,
    setupTimeMs: 1250,
    durationSeconds: 65.4,
    reconnectionCount: 0,
    networkTransitions: 1,
    averageRtt: 42.5,
    averagePacketLoss: 0.3,
    maxPacketLoss: 2.1,
    codec: 'opus',
    effectsUsed: ['voiceCoder'],
    filtersUsed: false,
    transcriptionUsed: true,
    qualityDistribution: { excellent: 0.8, good: 0.15, fair: 0.05, poor: 0.0 },
    platform: 'ios',
    deviceModel: 'iPhone',
    isVideo: false,
    endReason: 'local',
  };

  it('accepts a valid complete payload', () => {
    expect(socketCallAnalyticsSchema.safeParse(validPayload).success).toBe(true);
  });

  it('accepts setupTimeMs of -1 (setup incomplete — call never connected)', () => {
    const result = socketCallAnalyticsSchema.safeParse({ ...validPayload, setupTimeMs: -1 });
    expect(result.success).toBe(true);
  });

  // setupTimeMs inclut le temps de sonnerie (humain) — negotiationTimeMs
  // isole answer→connected (la partie technique WebRTC seule). Optionnel :
  // les anciens builds iOS ne l'envoient pas.
  it('accepts the optional negotiationTimeMs field', () => {
    const result = socketCallAnalyticsSchema.safeParse({ ...validPayload, negotiationTimeMs: 850 });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.negotiationTimeMs).toBe(850);
  });

  it('accepts a payload WITHOUT negotiationTimeMs (older iOS builds)', () => {
    const result = socketCallAnalyticsSchema.safeParse(validPayload);
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.negotiationTimeMs).toBeUndefined();
  });

  it('accepts negotiationTimeMs of -1 (never connected / anchor missing)', () => {
    const result = socketCallAnalyticsSchema.safeParse({ ...validPayload, negotiationTimeMs: -1 });
    expect(result.success).toBe(true);
  });

  // #12236 — décroché → premier paquet média reçu. Optionnel : les clients
  // d'avant ne l'envoient pas ; -1 = aucun média reçu.
  it('keeps the optional firstMediaTimeMs field (was stripped before #12236)', () => {
    const result = socketCallAnalyticsSchema.safeParse({ ...validPayload, firstMediaTimeMs: 1200 });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.firstMediaTimeMs).toBe(1200);
  });

  it('accepts a payload WITHOUT firstMediaTimeMs, and its -1 sentinel', () => {
    expect(socketCallAnalyticsSchema.safeParse(validPayload).success).toBe(true);
    expect(socketCallAnalyticsSchema.safeParse({ ...validPayload, firstMediaTimeMs: -1 }).success).toBe(true);
  });

  it('rejects a fractional firstMediaTimeMs', () => {
    expect(socketCallAnalyticsSchema.safeParse({ ...validPayload, firstMediaTimeMs: 12.5 }).success).toBe(false);
  });

  it('accepts empty effectsUsed array', () => {
    const result = socketCallAnalyticsSchema.safeParse({ ...validPayload, effectsUsed: [] });
    expect(result.success).toBe(true);
  });

  it('rejects invalid callId (not a mongo ObjectId)', () => {
    const result = socketCallAnalyticsSchema.safeParse({ ...validPayload, callId: 'bad-id' });
    expect(result.success).toBe(false);
  });

  it('rejects negative durationSeconds', () => {
    const result = socketCallAnalyticsSchema.safeParse({ ...validPayload, durationSeconds: -1 });
    expect(result.success).toBe(false);
  });

  it('rejects qualityDistribution with out-of-range fractions', () => {
    const result = socketCallAnalyticsSchema.safeParse({
      ...validPayload,
      qualityDistribution: { excellent: 1.5, good: 0.0, fair: 0.0, poor: 0.0 },
    });
    expect(result.success).toBe(false);
  });

  it('rejects missing qualityDistribution fields', () => {
    const result = socketCallAnalyticsSchema.safeParse({
      ...validPayload,
      qualityDistribution: { excellent: 1.0 },
    });
    expect(result.success).toBe(false);
  });

  it('rejects non-boolean filtersUsed', () => {
    const result = socketCallAnalyticsSchema.safeParse({ ...validPayload, filtersUsed: 'yes' });
    expect(result.success).toBe(false);
  });

  it('rejects missing callId', () => {
    const { callId: _, ...rest } = validPayload;
    expect(socketCallAnalyticsSchema.safeParse(rest).success).toBe(false);
  });
});

