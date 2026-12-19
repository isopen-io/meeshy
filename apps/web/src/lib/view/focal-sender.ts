import type { CSSProperties } from 'react';

import type { Message } from '@/lib/api/types';

import { authorInkStyle } from './author-ink';
import type { AuthorStoryRing } from './author-story-ring';
import { participantAvatarOf } from './conversation';

/**
 * L'IDENTITÉ D'UN AUTEUR SUR LA RANGÉE PLATE (`focal-row.tsx`) — sortie de la
 * rangée pour que sa TÊTE ordinaire et sa tête SUPPRIMÉE (#24664,
 * `focal-deleted-row.tsx`) servent le même visage, le même nom et la même
 * porte : deux écritures divergeraient à la première correction.
 */
export type FocalSender = {
  /** Le nom des INITIALES et du lien — celui de la personne, même sur soi. */
  readonly avatarName: string;
  readonly photo: string | undefined;
  /** Le nom ÉCRIT — « Vous » sur soi. */
  readonly name: string;
  readonly handle: string | undefined;
  readonly ring: AuthorStoryRing | undefined;
  /** L'avatar mène quelque part (profil ou story). */
  readonly opens: boolean;
  readonly tintsName: boolean;
  readonly nameStyle: CSSProperties;
  readonly isAnonymous: boolean;
};

export function focalSenderOf({
  message,
  isMine,
  group,
  senderStoryRing,
}: {
  readonly message: Message;
  readonly isMine: boolean;
  readonly group: boolean;
  readonly senderStoryRing: AuthorStoryRing | undefined;
}): FocalSender {
  /* DEUX NOMS, PAS UN (revue #5935) — miroir `FocalIdentityHeader.swift:87-92` :
   * iOS passe `senderDisplayName` à l'AVATAR (ses initiales restent celles de
   * la personne) et n'échange que le TEXTE contre le littéral de soi
   * (`focal.row.you`). Un seul nom ici faisait, sur la donnée RÉELLE de la
   * passerelle, afficher au lecteur son PROPRE nom là où iOS écrit « soi » —
   * invisible sur fixture (`viewer.displayName === 'Vous'`), visible dès que
   * VITE_DATA_SOURCE=gateway. Le viewer n'a pas toujours de `sender` peuplé
   * sur ses propres messages (fixture, charge socket allégée) : le repli
   * comble l'identité, jamais un nom vide en tête de groupe. */
  const senderAvatarName = message.sender?.displayName ?? (isMine ? 'Vous' : '');
  /* LA PHOTO DE L'EXPÉDITEUR (#6975) — `message.sender` est un `Participant`
     complet (c'est déjà lui que `usePresence` reçoit plus haut),
     donc les DEUX rangs de la loi partagée sont là : avatar local, puis
     avatar du compte. La rangée de message est le mode de lecture PAR DÉFAUT
     (D-7) : elle est vue à chaque message de chaque conversation. */
  const senderPhoto = participantAvatarOf(message.sender);
  const senderName = isMine ? 'Vous' : senderAvatarName;
  /* LE PSEUDO DE L'EXPÉDITEUR (#7241) — sous `sender.user.username` ; la liste REST
     le sert à la racine, et `withSenderAccount` (`lib/api/sender-account.ts`,
     #7991) l'y replie à la frontière. `undefined` sur soi : on n'ouvre pas SON profil
     depuis son propre message, la fiche de soi n'offre aucun geste relationnel
     (`user-profile.tsx`, `isSelf`). */
  const senderHandle = isMine ? undefined : message.sender?.user?.username;
  const senderRing = isMine ? undefined : senderStoryRing;
  const identityOpens = (typeof senderHandle === 'string' && senderHandle !== '') || senderRing !== undefined;
  /* LA COULEUR DU NOM DE SOI — un jeton GÉNÉRÉ, pas l'encre primaire
   * (revue #5935, défaut majeur 2, SOLDÉ). `FocalIdentityHeader.swift:90-92`
   * peint le nom de SOI en `MeeshyColors.indigo500` ; servi TEL QUEL sur la
   * ligne d'identité de 13 px, il MESURE 4,47:1 en clair et 4,45:1 en sombre
   * (Chromium, `lib/contrast.mjs` sur `/c/c-deploiement`) — sous la barre AA
   * de 4,5:1, et le gras 800 n'ouvre pas l'exemption « grand texte »
   * (13 px < 18,5 px). D-4 interdit d'inventer une couleur ici : l'encre
   * primaire tenait AA (15,99:1 / 17,79:1) mais rendait la tête d'un message
   * à SOI indiscernable de celle d'un autre — la distinction que la cible
   * iOS porte. `--color-self-name-ink` (méthode D-18/#5625,
   * `packages/design-tokens/scripts/generate-from-ios.mjs`) sert désormais
   * le cran suivant qui PASSE — indigo700 en clair, indigo200 en sombre
   * (7,90:1 / 13,34:1), la MÊME paire que `--color-day-ink` mais nommée pour
   * SA fonction : un séparateur de jour et un nom de soi ne sont pas la
   * même chose, même si leur cran de contraste coïncide aujourd'hui.
   * **iOS lui-même reste sous AA sur ce point précis** — un défaut de la
   * CIBLE (famille #5681-#5683), pas une dérivation qui invente une
   * couleur : issue compagnon ouverte côté iOS, pas ici. */
  const senderNameColor = isMine ? 'var(--color-self-name-ink)' : 'var(--color-ios-ink)';
  /* LE NOM TEINTÉ PAR PERSONNE, EN GROUPE (#10004) — l'identifiant d'abord,
     le nom en repli (`authorAccentColor`) ; la feuille choisit le schéma. */
  const tintsName = group && !isMine;
  const senderNameStyle = tintsName
    ? authorInkStyle({ authorId: message.sender?.userId ?? message.senderId, name: senderAvatarName })
    : { color: senderNameColor };
  /* SANS COMPTE (#5774, travail 2/3 ; glyphe #5935) — miroir
   * `FocalIdentityHeader.swift:99-161` : un visiteur entré par lien porte un
   * marqueur AVANT son nom. Le fantôme `theatermasks.fill` d'iOS est
   * ICONOGRAPHIQUE ici (`mask-happy`, `scripts/extract-glyphs.mjs`), pas un
   * badge textuel — l'écart avec le tracé exact d'iOS (Phosphor ne publie
   * pas `theatermasks`) est assumé, D-32. */
  const isAnonymousSender = message.sender?.type === 'anonymous';
  return {
    avatarName: senderAvatarName,
    photo: senderPhoto,
    name: senderName,
    handle: senderHandle,
    ring: senderRing,
    opens: identityOpens,
    tintsName,
    nameStyle: senderNameStyle,
    isAnonymous: isAnonymousSender,
  };
}
