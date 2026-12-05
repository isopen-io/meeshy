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

export async function writeSosSettings(prisma: SosSettingsDb, params: { readonly userId: string; readonly update: SosSettingsUpdate }): Promise<SosSettings> {
  const { update, userId } = params;
  const escalation = update.escalationUserIds === undefined
    ? {}
    : { sosEscalationUserIds: [...new Set(update.escalationUserIds.map((id) => id.toLowerCase()))].filter((id) => id !== userId.toLowerCase()) };
  const code = update.cancelCode === undefined ? {} : { sosCancelCodeHash: update.cancelCode === null ? null : await hashPassword(update.cancelCode) };
  const row = (await prisma.user.update({ where: { id: userId }, data: { ...escalation, ...code }, select: SELECT })) as Row;
  return settingsOf(row);
}

/** La fin est-elle autorisée ? Sans code réglé, oui ; avec, seulement le bon code. */
export async function sosEndAllowed(prisma: SosSettingsDb, params: { readonly userId: string; readonly code: string | undefined }): Promise<'allowed' | 'code-required' | 'code-invalid'> {
  const row = (await prisma.user.findUnique({ where: { id: params.userId }, select: { sosCancelCodeHash: true } })) as Row | null;
  if (!row?.sosCancelCodeHash) return 'allowed';
  if (params.code === undefined) return 'code-required';
  return (await verifyPassword(params.code, row.sosCancelCodeHash)) ? 'allowed' : 'code-invalid';
}
