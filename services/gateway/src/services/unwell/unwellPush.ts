/**
 * LE PUSH « JE NE ME SENS PAS BIEN » (#18749) — un push SEUL, jamais une ligne `Notification` : rien
 * du malaise ne survit à l'état (donnée de santé, art. 9 RGPD), et « ça va mieux » — ou le retrait de
 * l'accès — remplace la bannière par le même `collapseId`.
 *
 * Ce qui traverse Apple et Google ne dit RIEN de la santé : « {nom} a besoin de toi » / « Ouvre Meeshy »,
 * types `circle_signal` / `circle_signal_cleared`, catégorie `MEESHY_CIRCLE_SIGNAL`, et un `collapseId`
 * OPAQUE (pseudonyme HMAC de l'émetteur) que le transport ne journalise pas. Cadré dans la langue du
 * destinataire (`utils/recipient-language.ts`). La déclaration part `time-sensitive` SANS traverser
 * « Ne pas déranger » ; la levée, elle, le traverse pour ne jamais laisser une bannière périmée.
 *
 * Il ne compte comme LIVRÉ que si un appareil l'a reçu : une déclaration retenue par « Ne pas déranger »
 * ou par un push coupé n'a laissé aucune bannière, et la levée qui perce ne doit pas partir vers elle.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { CIRCLE_SIGNAL_CLEARED_PUSH_TYPE, CIRCLE_SIGNAL_PUSH_TYPE, UNWELL_CONFIG } from '@meeshy/shared/types/unwell';
import { notificationString } from '@meeshy/shared/utils/notification-strings';
import type { SendPushOptions } from '../PushNotificationService';
import { CIRCLE_SIGNAL_PUSH_CATEGORY } from '../notifications/push-header';
import { RECIPIENT_LANG_SELECT, recipientLanguage, type RecipientLanguagePrefs } from '../../utils/recipient-language';
import { sealedPseudonym } from '../../utils/secret-at-rest';
import type { UnwellPush, UnwellRelayDeps } from './unwellRelay';

export type UnwellPushDb = Pick<PrismaClient, 'user'>;
/** Le transport rend un résultat par appareil ; une liste VIDE dit que les préférences du destinataire l'ont retenu. */
export type UnwellPushSend = (options: SendPushOptions) => Promise<ReadonlyArray<{ readonly success: boolean }>>;

type Emitter = { readonly id: string; readonly username: string; readonly displayName: string | null };
type Reader = RecipientLanguagePrefs & { readonly id: string };

const STATE_MS = UNWELL_CONFIG.stateTtlMinutes * 60_000;

/** Le fil OPAQUE d'un émetteur : stable d'un push à l'autre (remplacement), sans son identifiant. */
export const circleSignalThreadOf = (emitterId: string): string => `cs-${sealedPseudonym('circle-signal.thread', emitterId).slice(0, 32)}`;

const textsOf = (push: UnwellPush, lang: string, actor: string): { readonly title: string; readonly body: string } =>
  push.kind === 'declared'
    ? { title: notificationString(lang, 'unwell.alertTitle', { actor }), body: notificationString(lang, 'unwell.alertBody') }
    : { title: notificationString(lang, 'unwell.liftedTitle'), body: notificationString(lang, 'unwell.liftedBody', { actor }) };

export function unwellPusherOf(params: { readonly prisma: UnwellPushDb; readonly send: UnwellPushSend }): UnwellRelayDeps['push'] {
  return async (push: UnwellPush) => {
    const [reader, emitter] = await Promise.all([
      params.prisma.user.findUnique({ where: { id: push.readerId }, select: { id: true, ...RECIPIENT_LANG_SELECT } }) as Promise<Reader | null>,
      params.prisma.user.findUnique({ where: { id: push.emitterId }, select: { id: true, username: true, displayName: true } }) as Promise<Emitter | null>,
    ]);
    if (reader === null || emitter === null) return false;
    const declared = push.kind === 'declared';
    const thread = circleSignalThreadOf(emitter.id);
    const delivered = await params.send({
      userId: push.readerId,
      bypassDnd: !declared,
      types: ['apns', 'fcm'],
      payload: {
        ...textsOf(push, recipientLanguage(reader, 'fr'), emitter.displayName?.trim() || emitter.username),
        category: CIRCLE_SIGNAL_PUSH_CATEGORY,
        ...(declared ? { interruptionLevel: 'time-sensitive' as const } : {}),
        collapseId: thread,
        threadId: thread,
        ttlMs: STATE_MS,
        data: { type: declared ? CIRCLE_SIGNAL_PUSH_TYPE : CIRCLE_SIGNAL_CLEARED_PUSH_TYPE, userId: emitter.id },
      },
    });
    return delivered.some((result) => result.success);
  };
}
