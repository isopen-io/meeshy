import type { PrismaClient } from '@meeshy/shared/prisma/client';

import { publicMediaUrlFromEnv } from '../../services/attachments/publicMediaUrl';

/**
 * « Ma voix » (#19374) — l'échantillon du TITULAIRE, public OU privé.
 *
 * `deriveVoiceFields` (`routes/users/public-profile.ts`) est la loi des AUTRES
 * portes : elle ne sert l'échantillon que si `voicePublicAt` est posé, au
 * titulaire comme aux tiers. Un échantillon privé n'était donc lisible nulle
 * part par son propriétaire, et la vitrine ne pouvait ni le jouer ni dire
 * « Privée ». Cette lecture-ci est LOCALE à la lecture de soi — la seule route
 * dont l'appelant est, par construction, le titulaire — et ne remplace pas la
 * loi des autres portes.
 *
 * Le `select` ne demande que les trois colonnes servies : `qualityScore`,
 * `referenceAudioId`, l'empreinte et ses chemins ne quittent jamais la base par
 * ici. Comme le décor, la lecture ne s'ouvre que si une clé de voix est SERVIE,
 * et une panne n'affirme rien (aucune clé plutôt qu'un « privée » inventé).
 */
export const OWN_VOICE_KEYS = ['voicePublic', 'voiceSampleUrl', 'voiceSampleDurationMs'] as const;

export const OWN_VOICE_COLUMNS = { voicePublicAt: true, referenceAudioUrl: true, totalDurationMs: true } as const;

export type OwnVoiceFields = {
  readonly voicePublic: boolean;
  readonly voiceSampleUrl?: string;
  readonly voiceSampleDurationMs?: number;
};

export function deriveOwnVoiceFields(
  row: { voicePublicAt: Date | null; referenceAudioUrl: string | null; totalDurationMs: number | null } | null
): OwnVoiceFields {
  if (!row?.referenceAudioUrl) return { voicePublic: false };
  return {
    voicePublic: row.voicePublicAt !== null,
    voiceSampleUrl: publicMediaUrlFromEnv(row.referenceAudioUrl),
    ...(row.totalDurationMs !== null ? { voiceSampleDurationMs: row.totalDurationMs } : {}),
  };
}

/**
 * #19399 — « ma voix est-elle publique ? » telle que `GET /me` la sert, relue en base pour
 * `profile:updated`. Une panne n'affirme rien : `undefined`, jamais un « privée » inventé.
 */
export async function loadOwnVoicePublic(prisma: PrismaClient, userId: string): Promise<boolean | undefined> {
  try {
    const row = await prisma.userVoiceModel.findUnique({ where: { userId }, select: OWN_VOICE_COLUMNS });
    return deriveOwnVoiceFields(row).voicePublic;
  } catch {
    return undefined;
  }
}
