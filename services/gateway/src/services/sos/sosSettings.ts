/**
 * LES RÉGLAGES DU SOS (#14148, #21115) : les Proches désignés pour l'escalade (aucun par défaut) et le
 * code d'annulation, haché par bcrypt — jamais rangé ni servi en clair. Un identifiant désigné qui n'est
 * pas (ou plus) Proche reste rangé mais ne reçoit rien : la loi le rejuge à chaque escalade.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { SosSettings, SosSettingsUpdate } from '@meeshy/shared/types/sos';
import { hashPassword, verifyPassword } from '../../utils/password-hash';

export type SosSettingsDb = Pick<PrismaClient, 'user'>;

type Row = { readonly sosEscalationUserIds?: readonly string[] | null; readonly sosCancelCodeHash?: string | null };

const SELECT = { sosEscalationUserIds: true, sosCancelCodeHash: true } as const;

const settingsOf = (row: Row | null): SosSettings => ({
  escalationUserIds: [...(row?.sosEscalationUserIds ?? [])],
  hasCancelCode: Boolean(row?.sosCancelCodeHash),
});

export async function readSosSettings(prisma: SosSettingsDb, userId: string): Promise<SosSettings> {
  return settingsOf((await prisma.user.findUnique({ where: { id: userId }, select: SELECT })) as Row | null);
}

export type SosSettingsWrite =
  | { readonly kind: 'saved'; readonly settings: SosSettings }
  | { readonly kind: 'code-required' }
  | { readonly kind: 'code-invalid' }
  | { readonly kind: 'sos-live' };

const normalizedEscalation = (ids: readonly string[], userId: string): readonly string[] =>
  [...new Set(ids.map((id) => id.toLowerCase()))].filter((id) => id !== userId.toLowerCase());

/**
 * Le code d'annulation ne protège la fin que s'il protège AUSSI ce qui l'affaiblit : retirer ou changer
 * le code, ou retirer un Proche désigné, exige le code en cours quand il est réglé — et rien de cela
 * ne se fait pendant un SOS, même avec le code (celui qui tient le téléphone peut l'avoir extorqué).
 * Ajouter un Proche reste libre hors SOS ; pendant un SOS, il exige le code (un complice ajouté recevrait la position).
 */
export async function writeSosSettings(
  prisma: SosSettingsDb,
  params: { readonly userId: string; readonly update: SosSettingsUpdate; readonly sosLive: () => Promise<boolean> },
): Promise<SosSettingsWrite> {
  const { update, userId } = params;
  const row = (await prisma.user.findUnique({ where: { id: userId }, select: SELECT })) as Row | null;
  const before = new Set((row?.sosEscalationUserIds ?? []).map((id) => id.toLowerCase()));
  const escalationIds = update.escalationUserIds === undefined ? undefined : normalizedEscalation(update.escalationUserIds, userId);
  const shrinks = escalationIds !== undefined && [...before].some((id) => !escalationIds.includes(id));
  const weakens = update.cancelCode !== undefined || shrinks;
  const live = weakens || escalationIds !== undefined ? await params.sosLive() : false;
  if (weakens && live) return { kind: 'sos-live' };
  if ((weakens || (live && escalationIds !== undefined)) && row?.sosCancelCodeHash) {
    if (update.currentCode === undefined) return { kind: 'code-required' };
    if (!(await verifyPassword(update.currentCode, row.sosCancelCodeHash))) return { kind: 'code-invalid' };
  }
  const escalation = escalationIds === undefined ? {} : { sosEscalationUserIds: [...escalationIds] };
  const code = update.cancelCode === undefined ? {} : { sosCancelCodeHash: update.cancelCode === null ? null : await hashPassword(update.cancelCode) };
  const saved = (await prisma.user.update({ where: { id: userId }, data: { ...escalation, ...code }, select: SELECT })) as Row;
  return { kind: 'saved', settings: settingsOf(saved) };
}

/** La fin est-elle autorisée ? Sans code réglé, oui ; avec, seulement le bon code. */
export async function sosEndAllowed(prisma: SosSettingsDb, params: { readonly userId: string; readonly code: string | undefined }): Promise<'allowed' | 'code-required' | 'code-invalid'> {
  const row = (await prisma.user.findUnique({ where: { id: params.userId }, select: { sosCancelCodeHash: true } })) as Row | null;
  if (!row?.sosCancelCodeHash) return 'allowed';
  if (params.code === undefined) return 'code-required';
  return (await verifyPassword(params.code, row.sosCancelCodeHash)) ? 'allowed' : 'code-invalid';
}
