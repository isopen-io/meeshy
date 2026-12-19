import type { FastifyInstance, FastifyRequest } from 'fastify';
import { isFieldServed, type FieldSet } from '../../utils/sparse-fieldset';
import { RECIPIENT_LANG_SELECT, recipientLanguages } from '../../utils/recipient-language';
import { getCacheStore } from '../../services/CacheStore';
import { startBioTranslation } from '../../services/profile/BioTranslationService';
import {
  bioSourceHash,
  bioTargetsToRequest,
  servedBioFields,
  type BioColumns,
} from '../../services/profile/bioTranslation';
import { profileViewerId } from './profile-block-gate';

/**
 * La bio d'une fiche dans le Prisme du LECTEUR (#19395, planche Apercu-Lien : « la bio
 * arrive dans la langue de celui qui lit · Traduit du français »).
 *
 * `bio` reste l'original, inchangé : un ancien client ignore les deux champs ajoutés,
 * `bioLanguage` (la langue d'origine) et `bioTranslation` (`{ language, text }`, `null` ⇒
 * l'original). La carte brute (`bioTranslations`) ne sort JAMAIS : elle porterait, à côté du
 * champ servi, toutes les langues que personne n'a demandées.
 *
 * La traduction ne part que là où la bio part : le site vit dans `composePublicProfile`,
 * donc derrière la garde de blocage, le 404 des cartes fermées et le retrait du compte
 * désactivé (`servedBioFields` ne sert rien pour une fiche fermée). « Voir comme » (`?as=`)
 * est la fiche du PROPRIÉTAIRE : la bio y est la même pour tout cercle, et elle se lit dans
 * le Prisme de celui qui regarde.
 *
 * Un lecteur dont la langue n'est pas encore rangée reçoit l'original ; la demande au
 * translator part alors, une fois par bio et par langue (verrou), et le signal « fiche
 * modifiée » (#19384) lui fait revalider la fiche quand la traduction est arrivée.
 */

const RELANCE_VERROU_S = 1800;

async function readerLanguages(fastify: FastifyInstance, viewerId: string | undefined): Promise<readonly string[]> {
  if (!viewerId) return [];
  const reader = await fastify.prisma.user.findUnique({ where: { id: viewerId }, select: RECIPIENT_LANG_SELECT });
  return recipientLanguages(reader);
}

/** Réserve chaque langue (verrou par bio et par langue) puis la demande au translator. */
async function claimAndRequest(
  fastify: FastifyInstance,
  authorId: string,
  bio: string,
  missing: { readonly source: string; readonly targets: readonly string[] },
): Promise<void> {
  const service = startBioTranslation(fastify);
  if (!service) return;
  const hash = bioSourceHash(bio);
  const claimed = await Promise.all(
    missing.targets.map(async (target) =>
      (await getCacheStore().setnx(`bio:translation-retry:${authorId}:${hash}:${target}`, '1', RELANCE_VERROU_S)) ? target : null,
    ),
  );
  const targets = claimed.filter((target): target is string => target !== null);
  if (targets.length > 0) await service.trigger({ userId: authorId, bio, source: missing.source, targets });
}

/**
 * Demande, sans attendre, les langues du lecteur que la fiche ne sert pas encore. Jamais
 * bloquant : la fonction asynchrone change toute levée — même synchrone, d'un cache ou d'un
 * bus indisponible — en rejet, que la fiche ignore.
 */
function requestMissingTranslations(
  fastify: FastifyInstance,
  authorId: string,
  row: BioColumns & { readonly bio: string },
  languages: readonly string[],
): void {
  const missing = bioTargetsToRequest(row, languages);
  if (!missing) return;
  void claimAndRequest(fastify, authorId, row.bio, missing).catch(() => undefined);
}

export async function withServedBio<
  T extends BioColumns & { readonly id: string; readonly bioTranslations?: unknown },
>(fastify: FastifyInstance, request: FastifyRequest, row: T, fields: FieldSet = null): Promise<Omit<T, 'bioTranslations'>> {
  return withServedBioFor(fastify, profileViewerId(request), row, fields);
}

/** La bio dans le Prisme d'un lecteur NOMMÉ, hors requête (#24912) ; `undefined` = un lecteur sans compte. */
export async function withServedBioFor<
  T extends BioColumns & { readonly id: string; readonly bioTranslations?: unknown },
>(fastify: FastifyInstance, viewerId: string | undefined, row: T, fields: FieldSet = null): Promise<Omit<T, 'bioTranslations'>> {
  const { bioTranslations: _raw, bioLanguage: _rawLanguage, ...rest } = row;
  const wantsLanguage = isFieldServed(fields, 'bioLanguage');
  const wantsTranslation = isFieldServed(fields, 'bioTranslation');
  if (!wantsLanguage && !wantsTranslation) return rest as Omit<T, 'bioTranslations'>;
  if (typeof row.bio !== 'string' || row.bio.trim() === '' || row.deactivatedAt) return rest as Omit<T, 'bioTranslations'>;

  const languages = wantsTranslation ? await readerLanguages(fastify, viewerId) : [];
  const served = servedBioFields(row, languages);
  if (wantsTranslation && languages.length > 0) {
    requestMissingTranslations(fastify, String(row.id), row as BioColumns & { readonly bio: string }, languages);
  }
  const { bioLanguage, bioTranslation } = served as { bioLanguage?: string | null; bioTranslation?: unknown };
  return {
    ...rest,
    ...(wantsLanguage && bioLanguage !== undefined ? { bioLanguage } : {}),
    ...(wantsTranslation && bioTranslation !== undefined ? { bioTranslation } : {}),
  } as Omit<T, 'bioTranslations'>;
}
