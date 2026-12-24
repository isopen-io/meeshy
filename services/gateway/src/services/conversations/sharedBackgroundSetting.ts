/**
 * CHOISIR LE FOND COMMUN d'une conversation (#26356) : ce que le serveur admet avant
 * d'écrire, et ce qui suit l'écriture. QUI en a le droit se juge avant, dans
 * `conversationUpdateRights.ts`.
 *
 * Les questions, dans cet ordre — la première qui refuse répond :
 *   1. la forme, par la lecture STRICTE du contrat ;
 *   2. un modèle : son pack est à l'auteur, ou gratuit ;
 *   3. une photo ou une vidéo s'impose à l'écran des autres : la loi partagée
 *      (`sharedBackgroundScope`) la réserve aux Amis en privé, et l'exclut d'une
 *      conversation chiffrée de bout en bout. Le fichier lui-même passe ensuite la
 *      garde que le fond personnel appelle aussi (`backgroundMediaGuard.ts`).
 */
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import {
  DEFAULT_APPEARANCE,
  parseSharedBackground,
  readConversationAppearance,
  readSharedBackground,
  type MediaConversationBackground,
  type SharedBackground,
  type SharedConversationBackground,
} from '@meeshy/shared/types/conversation-appearance';
import { sharedBackgroundScope } from '@meeshy/shared/utils/conversation-common-settings';
import type { NoticeActor } from '@meeshy/shared/utils/conversation-notice';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { refuseBackgroundFile } from '../appearance/backgroundMediaGuard';
import { BACKGROUND_REFUSALS, type BackgroundRefusal } from '../appearance/backgroundRefusal';
import { designOwned } from '../appearance/conversationAppearanceGuard';
import { servedSharedBackground, sharedBackgroundChange } from '../appearance/sharedBackground';
import { writeConversationPreferences } from '../conversationPreferencesSync';
import { niveauEffectif } from '../friendship';
import { isEndToEndMode } from '../messaging/e2eePlaintextAdmission';
import { startupPackIndex } from '../packs/PackIndex';
import { directPeerId, type ConversationUpdateActor } from './conversationUpdateRights';
import { postRepeatableNotice } from './repeatedNotice';

const logger = enhancedLogger.child({ module: 'SharedBackgroundSetting' });

/** Qui choisit : un membre, que la loi partagée juge, ou un administrateur de la plateforme absent de la conversation. */
export type SharedBackgroundChooser =
  | {
      readonly kind: 'member';
      readonly actor: ConversationUpdateActor;
      readonly conversationType: string | null | undefined;
      readonly encryptionMode: string | null | undefined;
    }
  | { readonly kind: 'sovereign' };

export type SharedBackgroundRequest = {
  /** `Conversation.sharedBackground` tel que le corps le demande ; `undefined` : il n'en parle pas. */
  readonly input: unknown;
  /** Le fond commun RANGÉ à cet instant : en régler le voile ne demande pas d'en avoir déposé le fichier. */
  readonly current?: unknown;
  readonly conversationId: string;
  readonly userId: string;
  readonly chooser: SharedBackgroundChooser;
};

export type SharedBackgroundDecision =
  | { readonly kind: 'admitted'; readonly value: SharedBackground | null | undefined }
  | { readonly kind: 'refused'; readonly refusal: BackgroundRefusal };

const admitted = (value: SharedBackground | null | undefined): SharedBackgroundDecision => ({ kind: 'admitted', value });

async function refuseMedia(prisma: PrismaClient, { chooser, conversationId, userId, current }: SharedBackgroundRequest, background: MediaConversationBackground): Promise<BackgroundRefusal | null> {
  if (chooser.kind === 'sovereign') return BACKGROUND_REFUSALS['members-only'];
  const { actor, conversationType, encryptionMode } = chooser;
  if (isEndToEndMode(encryptionMode)) return BACKGROUND_REFUSALS['end-to-end'];
  const peerId = conversationType === 'direct' ? await directPeerId(prisma, { conversationId, userId }) : null;
  const peerLevel = peerId === null ? null : await niveauEffectif(prisma, userId, peerId);
  if (sharedBackgroundScope({ conversationType, ...actor, blocked: false, encryptionMode, peerLevel }) !== 'all') {
    return BACKGROUND_REFUSALS['needs-friendship'];
  }
  return refuseBackgroundFile(prisma, { userId, conversationId, background, use: { kind: 'shared', current: readSharedBackground(current) } });
}

async function refuseBackground(
  prisma: PrismaClient,
  request: SharedBackgroundRequest,
  background: SharedConversationBackground,
): Promise<BackgroundRefusal | null> {
  switch (background.kind) {
    case 'solid':
      return null;
    case 'design': {
      const owned = await designOwned({ prisma, index: startupPackIndex(), userId: request.userId }, background.pack, background.design);
      return owned ? null : BACKGROUND_REFUSALS['not-owned'];
    }
    case 'photo':
    case 'video':
      return refuseMedia(prisma, request, background);
  }
}

/** Juge le fond demandé. `admitted` rend la valeur à écrire : recomposée par le contrat, jamais celle du corps. */
export async function decideSharedBackground(prisma: PrismaClient, request: SharedBackgroundRequest): Promise<SharedBackgroundDecision> {
  if (request.input === undefined) return admitted(undefined);
  const write = parseSharedBackground(request.input);
  if (write.kind === 'invalid') return { kind: 'refused', refusal: BACKGROUND_REFUSALS.invalid };
  if (write.kind === 'cleared') return admitted(null);
  const refusal = await refuseBackground(prisma, request, write.shared.background);
  return refusal === null ? admitted(write.shared) : { kind: 'refused', refusal };
}

const hasPersonalBackground = (appearance: unknown): boolean => {
  const kind = (appearance as { readonly background?: { readonly kind?: unknown } } | null | undefined)?.background?.kind;
  return kind !== undefined && kind !== DEFAULT_APPEARANCE.background.kind;
};

/**
 * Le fond commun s'applique AUSSI à qui le choisit (planche #26338, règle 6) : son fond
 * personnel, qui gagnerait sinon, revient à « rien de choisi ». Son accent reste.
 */
async function giveWayToSharedBackground(fastify: FastifyInstance, { userId, conversationId }: { readonly userId: string; readonly conversationId: string }): Promise<void> {
  try {
    const row = await fastify.prisma.userConversationPreferences.findUnique({
      where: { userId_conversationId: { userId, conversationId } },
      select: { appearance: true },
    });
    if (!hasPersonalBackground(row?.appearance)) return;
    await writeConversationPreferences(fastify, {
      userId,
      conversationId,
      data: { appearance: { ...readConversationAppearance(row?.appearance), background: DEFAULT_APPEARANCE.background } },
    });
  } catch (error) {
    logger.warn('shared background set but the personal one did not give way', { conversationId, error: error instanceof Error ? error.message : String(error) });
  }
}

/**
 * Ce qui suit l'écriture. Rien ici ne l'annule : le fond est déjà chez tout le monde.
 * À appeler APRÈS `conversation:updated`, que l'avis du fil ne doit pas devancer.
 */
export async function settleSharedBackground(
  fastify: FastifyInstance,
  params: {
    readonly conversationId: string;
    readonly userId: string;
    readonly actor: NoticeActor;
    readonly before: unknown;
    readonly after: SharedBackground | null | undefined;
  },
): Promise<void> {
  const { conversationId, userId, actor, before, after } = params;
  if (after === undefined) return;
  await giveWayToSharedBackground(fastify, { userId, conversationId });
  const change = sharedBackgroundChange(servedSharedBackground(before), after);
  if (change === null) return;
  await postRepeatableNotice(
    { prisma: fastify.prisma, gateway: fastify.socketIOHandler },
    { conversationId, notice: { kind: 'conversation-background', actor, change }, actorUserId: userId },
  );
}
