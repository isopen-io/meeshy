import { describe, expect, test } from 'bun:test';

import type { Message, Participant } from '@/lib/api/types';

import { buildLivingSummary, resolveSkeleton, type LivingSummaryViewer } from './assembly';
import { hasNothingToSummarize } from './window';

/**
 * `buildLivingSummary` — miroir des 9 cas de `LivingSummaryViewModelTests.swift`
 * + `FaceRampViewModelTests.swift`, transposés au modèle de vue PUR
 * `LivingSummaryModel` (#5695, étape 7), plus 3 cas de conversion.
 */

const NOW = Date.UTC(2026, 0, 10, 9, 0, 0);
const MIN = 60_000;

const VIEWER: LivingSummaryViewer = { id: 'u-viewer', handle: 'vous', displayName: 'Vous' };

const participant = (partial: Partial<Participant>): Participant =>
  ({
    id: `p-${partial.userId ?? 'x'}`,
    conversationId: 'c1',
    type: 'user',
    role: 'member',
    language: 'fr',
    displayName: 'Quelqu’un',
    permissions: {
      canSendMessages: true,
      canSendFiles: true,
      canSendImages: true,
      canSendVideos: true,
      canSendAudios: true,
      canSendLocations: true,
      canSendLinks: true,
    },
    isActive: true,
    isOnline: false,
    joinedAt: new Date(NOW - 30 * 86_400_000),
    ...partial,
  }) as Participant;

const message = (
  partial: Omit<Partial<Message>, 'createdAt' | 'timestamp'> & {
    readonly id: string;
    readonly senderId: string;
    readonly createdAt: number;
  },
): Message =>
  ({
    conversationId: 'c1',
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
    ...partial,
    createdAt: new Date(partial.createdAt),
    timestamp: new Date(partial.createdAt),
  }) as Message;

const baseInput = (overrides: Partial<Parameters<typeof buildLivingSummary>[0]> = {}) => ({
  messages: [] as readonly Message[],
  viewer: VIEWER,
  participants: [] as readonly Participant[],
  windowCoversUnread: true,
  now: NOW,
  locale: 'fr',
  ...overrides,
});

describe('buildLivingSummary — les neuf cas', () => {
  test('exposesDigestAndFaceRampSynchronously_noAsyncWait', () => {
    const model = buildLivingSummary(baseInput({ messages: [message({ id: 'm1', senderId: 'u1', createdAt: NOW })] }));
    expect(model.digest).toBeDefined();
    expect(model.faceRamp).toBeDefined();
  });

  test('les avis d’arrivée ne comptent ni dans l’en-tête ni dans les épisodes (#26569)', () => {
    const messages = Array.from({ length: 12 }, (_, index) =>
      message({ id: `m${index}`, senderId: index % 2 === 0 ? `nouveau${index}` : 'u1', createdAt: NOW + index * MIN, messageSource: index % 2 === 0 ? 'system' : 'user' }),
    );
    const { digest } = buildLivingSummary(baseInput({ messages }));
    expect(digest.messageCount).toBe(6);
    expect(digest.episodes.flatMap((episode) => episode.messageIds)).toHaveLength(6);
  });

  test('il n’y a rien à résumer quand tous les messages chargés sont des avis (#26569)', () => {
    const notice = message({ id: 'n1', senderId: 'nouveau', createdAt: NOW, messageSource: 'system' });
    const written = message({ id: 'm1', senderId: 'u1', createdAt: NOW });
    expect(hasNothingToSummarize([notice])).toBe(true);
    expect(hasNothingToSummarize([notice, written])).toBe(false);
    expect(hasNothingToSummarize([])).toBe(false);
  });

  test('showsSkeleton_trueWhenEverythingEmpty', () => {
    expect(resolveSkeleton({ digest: { messageCount: 0 }, faceRamp: [], agentSummary: null })).toBe(true);
  });

  test('showsSkeleton_falseWhenDigestHasMessages', () => {
    expect(resolveSkeleton({ digest: { messageCount: 1 }, faceRamp: [], agentSummary: null })).toBe(false);
  });

  test('showsSkeleton_falseWhenFaceRampNonEmptyEvenIfDigestEmpty', () => {
    expect(resolveSkeleton({ digest: { messageCount: 0 }, faceRamp: [{}], agentSummary: null })).toBe(false);
  });

  test('showsSkeleton_falseWhenAgentSummaryPresent', () => {
    expect(resolveSkeleton({ digest: { messageCount: 0 }, faceRamp: [], agentSummary: { text: 'x' } })).toBe(false);
  });

  test('faceRamp_preservesTheOrderProvidedByRanking (Karim, Adam)', () => {
    const model = buildLivingSummary(
      baseInput({
        participants: [
          participant({ userId: 'u-karim', displayName: 'Karim' }),
          participant({ userId: 'u-adam', displayName: 'Adam' }),
        ],
        messages: [
          message({ id: 'm1', senderId: 'u-karim', createdAt: NOW, content: 'Une question ?' }),
          message({ id: 'm2', senderId: 'u-karim', createdAt: NOW + MIN, content: 'Une autre ?' }),
          message({ id: 'm3', senderId: 'u-karim', createdAt: NOW + 2 * MIN, content: 'Encore une ?' }),
          message({ id: 'm4', senderId: 'u-adam', createdAt: NOW + 3 * MIN, content: 'Salut' }),
        ],
      }),
    );
    expect(model.faceRamp.map((e) => e.displayName)).toEqual(['Karim']);
  });

  test('entry_evidenceMessageIds_areExactlyTheMessagesConcerningThisPerson', () => {
    const model = buildLivingSummary(
      baseInput({
        participants: [participant({ userId: 'u-amina', displayName: 'Amina' })],
        messages: [
          message({ id: 'm1', senderId: 'u-viewer', createdAt: NOW }),
          message({ id: 'm2', senderId: 'u-amina', createdAt: NOW + MIN, replyToId: 'm1' }),
        ],
      }),
    );
    expect(model.faceRamp[0]?.evidenceMessageIds).toEqual(['m2']);
  });

  test('emptyFaceRamp_staysEmpty_neverFabricatesAnEntry', () => {
    const model = buildLivingSummary(
      baseInput({ messages: [message({ id: 'm1', senderId: 'u1', createdAt: NOW, content: 'Bonjour' })] }),
    );
    expect(model.faceRamp).toEqual([]);
  });

  test('mentionsViewer_usesSharedMentionParser_withUnicodeBoundaries', () => {
    const marie: LivingSummaryViewer = { id: 'u-marie', handle: 'marie', displayName: 'Marie' };
    const model = buildLivingSummary(
      baseInput({
        viewer: marie,
        participants: [participant({ userId: 'u-other', displayName: 'Autre' })],
        messages: [
          message({ id: 'm1', senderId: 'u-other', createdAt: NOW, content: '@marie-claire, salut.' }),
          message({ id: 'm2', senderId: 'u-other', createdAt: NOW + MIN, content: 'contact@marie.com, ignore-moi.' }),
          message({ id: 'm3', senderId: 'u-other', createdAt: NOW + 2 * MIN, content: 'Coucou @Marie, tu es là.' }),
        ],
      }),
    );
    // `@marie` dans `@marie-claire` NE mentionne PAS `marie` (frontière
    // droite) ; `contact@marie.com` non plus (frontière gauche, adresse
    // e-mail) ; `@Marie` (casse du displayName) OUI — la preuve que
    // l'écart 1 (§1.4) tourne sur le parseur PARTAGÉ, pas une sous-chaîne.
    const mentions = model.digest.awaitingYou.filter((item) => item.kind === 'mention');
    expect(mentions).toHaveLength(1);
    expect(mentions[0]?.evidenceMessageIds).toEqual(['m3']);
  });
});

describe('buildLivingSummary — les trois cas de conversion', () => {
  test('attachmentKinds_deriveFromMimeType_viaSharedGetAttachmentType', () => {
    const attachment = (mimeType: string) =>
      ({
        id: 'a1',
        messageId: 'm1',
        fileName: 'f',
        originalName: 'f',
        mimeType,
        fileSize: 1,
        fileUrl: '',
        uploadedBy: 'u1',
        isAnonymous: false,
        createdAt: new Date(NOW).toISOString(),
        capturedInApp: false,
        isViewOnce: false,
        viewOnceCount: 0,
        isBlurred: false,
        viewedCount: 0,
        downloadedCount: 0,
        consumedCount: 0,
        isForwarded: false,
      }) as Message['attachments'] extends readonly (infer A)[] ? A : never;

    const model = buildLivingSummary(
      baseInput({
        messages: [
          message({ id: 'm1', senderId: 'u1', createdAt: NOW, attachments: [attachment('image/png')] }),
          message({ id: 'm2', senderId: 'u1', createdAt: NOW + MIN, attachments: [attachment('application/pdf')] }),
          message({ id: 'm3', senderId: 'u1', createdAt: NOW + 2 * MIN, attachments: [attachment('audio/mp4')] }),
          message({ id: 'm4', senderId: 'u1', createdAt: NOW + 3 * MIN, attachments: [attachment('video/mp4')] }),
        ],
      }),
    );
    expect(model.digest.media).toEqual({ images: 1, videos: 1, audios: 1, files: 1, locations: 0, links: 0 });
  });

  test('linkCount_countsHttpUrlsInContent', () => {
    const model = buildLivingSummary(
      baseInput({
        messages: [
          message({ id: 'm1', senderId: 'u1', createdAt: NOW, content: 'Voir https://meeshy.me et http://example.com/x' }),
        ],
      }),
    );
    expect(model.digest.media.links).toBe(2);
  });

  test('roster_isDerivedFromMessages_firstSeenOrder_carryingTheServedParticipantNeverAFrozenPresence', () => {
    const amina = participant({ userId: 'u-amina', displayName: 'Amina', isOnline: true });
    const model = buildLivingSummary(
      baseInput({
        participants: [amina],
        messages: [
          message({ id: 'm1', senderId: 'u-amina', createdAt: NOW, content: '@vous, ça va ?' }),
          message({ id: 'm2', senderId: 'u-ghost', createdAt: NOW + MIN, content: 'inconnu' }),
        ],
      }),
    );
    // `u-amina` est connue : le visage porte sa charge REST, que la vue résout
    // VIVANTE (#11412) ; `u-ghost` n'a pas de roster : repli honnête sur son id.
    const [face] = model.faceRamp;
    expect(face?.id).toBe('u-amina');
    expect(face?.participant).toBe(amina);
    expect(Object.keys(face ?? {})).not.toContain('presence');
  });
});

/**
 * LA RAMPE DES VISAGES DESCEND LA LOI PARTAGÉE, PAS SON PREMIER RANG (#6985).
 *
 * `deriveParticipants` lisait `known?.avatar` — le rang 1 seulement. La loi du
 * dépôt est `resolveParticipantAvatar = [participant.avatar,
 * participant.user?.avatar].find(isNonBlank)` (`packages/shared/utils/participant-helpers.ts`),
 * et le rang 2 est le cas NOMINAL : un participant sans surcharge locale porte
 * sa photo sur son compte.
 *
 * **Ces témoins sont écrits sur un rang AUTRE que le premier**, et c'est la
 * seule façon qu'ils aient de tomber : au rang 1, la lecture naïve et la loi
 * juste rendent le même verdict.
 */
describe('la rampe des visages résout l’avatar par la loi partagée (#6985)', () => {
  const avecAvatar = (partial: Partial<Participant>) => participant({ userId: 'u-amina', ...partial });

  test('RANG 2 — un participant sans surcharge locale porte la photo de son COMPTE', () => {
    const model = buildLivingSummary(
      baseInput({
        participants: [avecAvatar({ user: { id: 'u-amina', avatar: 'compte.png' } } as Partial<Participant>)],
        messages: [message({ id: 'm1', senderId: 'u-amina', createdAt: NOW, content: '@vous, ça va ?' })],
      }),
    );

    expect(model.faceRamp[0]?.avatarUrl).toBe('compte.png');
  });

  test('RANG 1 — une surcharge locale PRIME sur le compte, et l’ordre ne s’inverse pas', () => {
    const model = buildLivingSummary(
      baseInput({
        participants: [
          avecAvatar({ avatar: 'local.png', user: { id: 'u-amina', avatar: 'compte.png' } } as Partial<Participant>),
        ],
        messages: [message({ id: 'm1', senderId: 'u-amina', createdAt: NOW, content: '@vous, ça va ?' })],
      }),
    );

    expect(model.faceRamp[0]?.avatarUrl).toBe('local.png');
  });

  test('une surcharge locale BLANCHE retombe sur le compte — `??` laissait fuir la chaîne vide', () => {
    // Sans la normalisation de la loi partagée, le client rendait `<img src="">`,
    // qui RECHARGE la page courante. C'est la raison d'être de `isNonBlank`.
    const model = buildLivingSummary(
      baseInput({
        participants: [
          avecAvatar({ avatar: '   ', user: { id: 'u-amina', avatar: 'compte.png' } } as Partial<Participant>),
        ],
        messages: [message({ id: 'm1', senderId: 'u-amina', createdAt: NOW, content: '@vous, ça va ?' })],
      }),
    );

    expect(model.faceRamp[0]?.avatarUrl).toBe('compte.png');
  });

  test('deux rangs vides rendent `null`, jamais une chaîne blanche', () => {
    const model = buildLivingSummary(
      baseInput({
        participants: [avecAvatar({ avatar: '', user: { id: 'u-amina', avatar: '  ' } } as Partial<Participant>)],
        messages: [message({ id: 'm1', senderId: 'u-amina', createdAt: NOW, content: '@vous, ça va ?' })],
      }),
    );

    expect(model.faceRamp[0]?.avatarUrl).toBeNull();
  });
});
