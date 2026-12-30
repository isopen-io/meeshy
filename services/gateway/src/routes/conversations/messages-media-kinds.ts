/**
 * Les GENRES de l'index d'une conversation — `view=media&kinds=` (#8098).
 *
 * `view=media` (#8095) ne servait que le visuel. L'index doit couvrir TOUT ce
 * qui s'est échangé dans la conversation : ce module traduit chaque genre en
 * une clause Prisma, que `resolveCollectionView` pose comme `predicate` — donc
 * à l'identique sur la page ET sur le COUNT, sous les mêmes gardes que le fil.
 *
 * | genre | ce qui le fait entrer |
 * |---|---|
 * | `visual` | une pièce `image/*` ou `video/*` |
 * | `audio` | une pièce `audio/*` |
 * | `contact` | une pièce `text/vcard` ou `text/x-vcard` — le dépôt n'a AUCUNE autre représentation d'un contact partagé (pas de `messageType`, pas de `metadata` ; iOS colle le contact en TEXTE dans le composeur) |
 * | `document` | une pièce de tout AUTRE type (pdf, texte, archive…) — les genres de pièce sont DISJOINTS |
 * | `link` | un contenu qui porte `http://` ou `https://` |
 * | `conversation` | un contenu qui porte une adresse de conversation Meeshy (voir `FORMES_DE_CONVERSATION`) |
 * | `location` | un message de type `location` |
 *
 * La vue unique est exclue aux DEUX niveaux qui la déclarent : le message (pour
 * tous les genres) et la pièce (pour les genres de pièce), par `NOT: { isViewOnce:
 * true }`. Sur MongoDB, cette négation écarte AUSSI le document sans la clé
 * (mesuré, #8309) — ce qui n'est PAS comme `isViewOnce: false` : un média écrit
 * avant le champ est **absent de la galerie**.
 *
 * Cette ligne invoquait la migration 022 comme si la reprise était faite. La
 * migration existe ; **elle ne s'exécute pas** — sa première instruction est
 * `const db = db.getSiblingDB(...)`, qui ombre le global et jette avant toute
 * écriture, et le lanceur ne la liste même pas (mesuré, #23683). Aucune clause
 * ne peut rattraper la ligne (`isViewOnce` est un `Boolean` NON optionnel, donc
 * sans `isSet`) : le remède est la reprise, et elle reste à faire. Témoin :
 * `__tests__/unit/routes/messages-collection-view-parity.test.ts`, « un média
 * d'AVANT le champ `isViewOnce` n'est PAS servi ».
 *
 * Les recherches de sous-chaîne (`contains`) sont traduites par Prisma en une
 * expression Mongo ÉCHAPPÉE : aucun motif fourni par l'appelant n'est
 * interprété comme une expression, et le coût reste borné par le `where` de
 * la route, qui fixe toujours la conversation.
 */

import type { Prisma } from '@meeshy/shared/prisma/client';
import { onlyDiscoverable } from '../../services/messaging/searchExitLaw';
import { prefixRange } from '../../utils/prefix-range';
import { differsOrUnset } from '../../utils/prisma-unset';

export const GENRES_DE_MEDIA = ['visual', 'audio', 'document', 'link', 'contact', 'conversation', 'location'] as const;

export type GenreDeMedia = (typeof GENRES_DE_MEDIA)[number];

/** Le genre servi quand `kinds` est absent — celui de #8095, que le client iOS appelle sans `kinds`. */
const GENRE_PAR_DEFAUT: readonly GenreDeMedia[] = ['visual'];

const NON_VUE_UNIQUE = { NOT: { isViewOnce: true } } satisfies Prisma.MessageAttachmentWhereInput;

/**
 * Un blob chiffré de bout en bout n'est d'aucun genre (#13104) : le serveur ne
 * sait ni son type ni son nom, et l'index le rangerait sous « Documents » comme
 * un fichier téléchargeable. Champ absent des anciennes lignes ⇒ `differsOrUnset`.
 */
const NON_CHIFFREE_DE_BOUT_EN_BOUT = differsOrUnset('encryptionMode', 'e2ee') satisfies Prisma.MessageAttachmentWhereInput;

const MIMES_VISUELS = ['image/', 'video/'] as const;
const MIMES_AUDIO = ['audio/'] as const;
const MIMES_CONTACT = ['text/vcard', 'text/x-vcard'] as const;

/**
 * Les adresses de conversation que le dépôt PRODUIT ou OUVRE réellement :
 *
 * - `/chat/<lien>` — l'URL d'invitation canonique (`routes/conversations/sharing.ts`,
 *   `${FRONTEND_URL}/chat/<linkId>` ; web `route-table.tsx` `chatJoin`) ;
 * - `/join/<lien>` — l'ancienne forme, servie en 308 et ouverte par iOS ;
 * - `/c/<id>` — le lien direct d'une conversation (web `thread`, iOS) ;
 * - `/conversation/<id>` — son alias, ouvert par iOS (`DeepLinkRouter.swift`) ;
 * - `meeshy://…` — les mêmes, sous le schéma de l'application.
 *
 * `meeshy.me/<forme>` couvre aussi `www.`, `app.` et `staging.` : l'hôte en
 * est un suffixe. `/l/<jeton>` n'y est PAS : c'est un lien de SUIVI (post,
 * réel, story), résolu par son `targetType`, jamais présumé être une conversation.
 */
const FORMES_DE_CONVERSATION = ['chat/', 'join/', 'c/', 'conversation/'].flatMap((forme) => [
  `meeshy.me/${forme}`,
  `meeshy://${forme}`,
]);

const ADRESSES_WEB = ['http://', 'https://'] as const;

/** Les messages dont le TEXTE contient ce fragment. */
type TexteContenant = (fragment: string) => Prisma.MessageWhereInput;

const contient: TexteContenant = (fragment) => ({
  content: { contains: fragment, mode: 'insensitive' },
});

/** Les quatre genres qu'une PIÈCE peut avoir — disjoints, par son seul type MIME. */
export const GENRES_DE_PIECE = ['visual', 'audio', 'document', 'contact'] as const;

export type GenreDePiece = (typeof GENRES_DE_PIECE)[number];

const typeCommencePar = (prefixes: readonly string[]): Prisma.MessageAttachmentWhereInput => ({
  OR: prefixes.map((prefixe) => ({ mimeType: prefixRange(prefixe) })),
});

/**
 * La clause de TYPE d'un genre de pièce, sur `MessageAttachment` — la partition
 * UNIQUE que l'index de membre (ci-dessous) et la lecture souveraine des pièces
 * (`routes/admin/conversation-attachments-sovereign.ts`, #11510) partagent :
 * `attachmentKindOf` (web, `lib/view/media-hub.ts`) range chaque pièce servie
 * par la même règle, et une partition qui divergerait ferait servir une pièce
 * qu'aucun segment n'afficherait. Elle ne dit RIEN de la vue unique : c'est
 * l'appelant qui décide si une pièce à vue unique entre (listée sous son voile
 * en administration) ou sort (l'index de membre).
 */
export function clauseDeTypeDuGenre(genre: GenreDePiece): Prisma.MessageAttachmentWhereInput {
  switch (genre) {
    case 'visual':
      return typeCommencePar(MIMES_VISUELS);
    case 'audio':
      return typeCommencePar(MIMES_AUDIO);
    case 'contact':
      return typeCommencePar(MIMES_CONTACT);
    case 'document':
      return { NOT: typeCommencePar([...MIMES_VISUELS, ...MIMES_AUDIO, ...MIMES_CONTACT]) };
  }
}

const pieceDuGenre = (genre: GenreDePiece): Prisma.MessageWhereInput => ({
  attachments: {
    some: { AND: [NON_VUE_UNIQUE, NON_CHIFFREE_DE_BOUT_EN_BOUT, clauseDeTypeDuGenre(genre)] },
  },
});

const clausesSelon = (texte: TexteContenant): Readonly<Record<GenreDeMedia, Prisma.MessageWhereInput>> => ({
  visual: pieceDuGenre('visual'),
  audio: pieceDuGenre('audio'),
  contact: pieceDuGenre('contact'),
  document: pieceDuGenre('document'),
  link: { OR: ADRESSES_WEB.map(texte) },
  conversation: { OR: FORMES_DE_CONVERSATION.map(texte) },
  location: { messageType: 'location' },
});

/** Un refus de validation, que la route sert en 400 `INVALID_VIEW`. */
type Refus = { readonly genre: 'refus'; readonly message: string };

/**
 * Lit `?kinds=` : liste séparée par des virgules, blancs et doublons ignorés.
 * Absente ou vide ⇒ le visuel seul. Un genre inconnu se REFUSE : le servir
 * comme le visuel rendrait une sous-collection que le client n'a pas demandée.
 */
export function lireGenres(kinds: string | undefined): readonly GenreDeMedia[] | Refus {
  const demandes = [...new Set((kinds ?? '').split(',').map((k) => k.trim()).filter((k) => k.length > 0))];
  if (demandes.length === 0) return GENRE_PAR_DEFAUT;
  const inconnus = demandes.filter((k) => !(GENRES_DE_MEDIA as readonly string[]).includes(k));
  if (inconnus.length > 0) {
    return {
      genre: 'refus',
      message: `Unknown kinds "${inconnus.join(', ')}". Expected any of: ${GENRES_DE_MEDIA.join(', ')}`,
    };
  }
  return demandes as GenreDeMedia[];
}

/**
 * Le prédicat de l'index : le message n'est pas à vue unique, il appartient à
 * AU MOINS un des genres demandés, et — si `terme` est donné — ce terme figure
 * dans son contenu ou dans le nom d'origine d'une de ses pièces lisibles.
 */
export function predicatDeMedia(
  genres: readonly GenreDeMedia[],
  terme: string | undefined,
  texte: TexteContenant = contient
): Prisma.MessageWhereInput {
  const clauses = clausesSelon(texte);
  const recherche: Prisma.MessageWhereInput[] = terme
    ? [
        // #14367 — un index qu'on interroge par un MOT est une recherche : un message qui disparaît n'y répond pas.
        onlyDiscoverable({}),
        {
          OR: [
            texte(terme),
            {
              attachments: {
                some: { ...NON_VUE_UNIQUE, originalName: { contains: terme, mode: 'insensitive' } },
              },
            },
          ],
        },
      ]
    : [];
  return {
    NOT: { isViewOnce: true },
    AND: [{ OR: genres.map((genre) => clauses[genre]) }, ...recherche],
  };
}

/**
 * Ce que l'index doit OUVRIR pour répondre (#14367) : la base ne lit pas le
 * texte d'un message chiffré au repos, donc ni ses adresses, ni le terme.
 */
export type OuvertureDeMedia = {
  readonly fragments: readonly string[];
  /** Les messages qu'il vaut la peine d'ouvrir. */
  readonly candidats: Prisma.MessageWhereInput;
  /** Le prédicat de l'index, chaque fragment étant aussi porté par les messages ouverts qu'on lui donne. */
  readonly predicat: (ouverts: (fragment: string) => readonly string[]) => Prisma.MessageWhereInput;
};

/** `undefined` : la demande ne porte pas sur le texte, la base y répond seule. */
export function ouvertureDeMedia(genres: readonly GenreDeMedia[], terme: string | undefined): OuvertureDeMedia | undefined {
  const adresses = [...(genres.includes('link') ? ADRESSES_WEB : []), ...(genres.includes('conversation') ? FORMES_DE_CONVERSATION : [])];
  const fragments = [...new Set([...adresses, ...(terme ? [terme] : [])].map((fragment) => fragment.toLowerCase()))];
  if (fragments.length === 0) return undefined;
  return {
    fragments,
    candidats: {
      ...(terme ? onlyDiscoverable({}) : {}),
      NOT: { isViewOnce: true },
      ...(adresses.length > 0 ? {} : { OR: genres.map((genre) => clausesSelon(contient)[genre]) }),
    },
    predicat: (ouverts) => predicatDeMedia(genres, terme, (fragment) => ({
      OR: [contient(fragment), { id: { in: [...ouverts(fragment.toLowerCase())] } }],
    })),
  };
}
