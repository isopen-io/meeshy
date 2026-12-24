/**
 * L'extrait d'un POST servi à un destinataire NOMMÉ — le site UNIQUE des six
 * bâtisseurs d'engagement social (#8731).
 *
 * Réaction, commentaire, partage, réponse, like et réaction de commentaire
 * posaient tous les 80 premiers caractères de `post.content` : la langue de l'AUTEUR, pour un
 * lecteur dont le Prisme est ailleurs. Un extrait est un CONTENU, pas un
 * cadrage : il se résout dans la liste ORDONNÉE du lecteur
 * (`resolveRecipientPrism().ordered`), par la descente partagée
 * `electForRecipient`, jamais par la langue de cadrage.
 *
 * Le bâtisseur RELIT le post plutôt que de recevoir un extrait de ses
 * appelants : sept appelants recopiaient chacun un `select` et un `slice`, et
 * une projection trop étroite rend la descente impossible en aval sans
 * qu'aucun témoin ne rougisse. Relire ici tient ENSEMBLE ce qu'il faut lire et
 * ce qu'on en fait — y compris la VIE du post, que l'extrait d'un appelant ne
 * disait pas.
 *
 * Fail-CLOSED, comme `canNotifyAboutPost` : un post supprimé, expiré,
 * introuvable ou illisible ne pousse AUCUN texte. La notification part quand
 * même (elle nomme le contenu par son type ou son média) ; un extrait poussé,
 * lui, ne se rappelle pas.
 *
 * #14318 — le texte servi n'est plus MONTRÉ : il est COMPTÉ, pour la synthèse
 * (« Message texte »). Il se rend donc ENTIER — une coupe à 80 caractères
 * classerait tout post comme court — et ne quitte jamais le bâtisseur.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import {
  buildPostTranslationRecord,
} from '@meeshy/shared/utils/conversation-helpers';
import type { TranslationDefaultRule } from '@meeshy/shared/utils/translation-display';
import { electForRecipient } from './recipient-prism';
import { derivedContentWithoutCredits } from '../posts/storyContentComposition';


const POST_EXCERPT_SELECT = {
  content: true,
  originalLanguage: true,
  translations: true,
  storyEffects: true,
  deletedAt: true,
  expiresAt: true,
} as const;

export type PostExcerptSource = {
  readonly content: string | null;
  readonly originalLanguage: string | null;
  readonly translations: unknown;
  /** Lu pour retirer la puce de crédit d'un `content` dérivé (#10523), jamais servi. */
  readonly storyEffects?: unknown;
  readonly deletedAt: Date | null;
  readonly expiresAt: Date | null;
};

function isWithheld(source: PostExcerptSource, now: Date): boolean {
  if (source.deletedAt) return true;
  return source.expiresAt !== null && source.expiresAt.getTime() <= now.getTime();
}

/**
 * La descente PURE : le texte que le lecteur doit voir, ou `undefined` quand
 * rien ne doit partir. Traduction du premier rang servi, sinon l'original.
 */
export function servePostExcerpt(params: {
  readonly source: PostExcerptSource | null;
  readonly preferredLanguages: readonly string[];
  /** Les seules paires servies traduites quand le lecteur n'a rien réglé (#26312). */
  readonly rules?: readonly TranslationDefaultRule[];
  readonly now: Date;
}): string | undefined {
  const { source } = params;
  if (!source || isWithheld(source, params.now)) return undefined;

  const withoutCredit = derivedContentWithoutCredits({
    content: source.content,
    translations: source.translations ?? null,
    storyEffects: source.storyEffects,
  });
  const text = withoutCredit ?? { content: source.content, translations: source.translations };

  const original = text.content?.trim() ?? '';
  if (original === '') return undefined;

  const translation = electForRecipient(
    {
      translations: buildPostTranslationRecord(text.translations) ?? {},
      originalLanguage: source.originalLanguage,
    },
    { ordered: params.preferredLanguages, rules: params.rules },
    'post',
  );
  const served = (translation?.text ?? original).trim();
  return served === '' ? undefined : served;
}

/** Relit le post puis descend le Prisme du lecteur — fail-closed sur la panne. */
export async function loadServedPostExcerpt(
  prisma: PrismaClient,
  params: {
    readonly postId: string;
    readonly preferredLanguages: readonly string[];
    readonly rules?: readonly TranslationDefaultRule[];
    readonly now?: Date;
  }
): Promise<string | undefined> {
  try {
    const source = await prisma.post.findUnique({
      where: { id: params.postId },
      select: POST_EXCERPT_SELECT,
    });
    return servePostExcerpt({
      source,
      preferredLanguages: params.preferredLanguages,
      rules: params.rules,
      now: params.now ?? new Date(),
    });
  } catch {
    return undefined;
  }
}
