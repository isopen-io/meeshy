import { inMediaOrder } from '@/lib/view/media-actions';

/**
 * **LES ENTRÉES DU MENU « ⋯ » D'UNE PUBLICATION** (#7533/#7534, directive
 * porteur du 2026-09-23) — miroir `FeedPostCard+Header.swift:164-241` et
 * `ReelFeedCard.swift:495-555`, DANS LEUR ORDRE : Ouvrir · Copier le texte ·
 * Partager · Enregistrer — puis, sur SES publications, Épingler · Modifier ·
 * Supprimer ; sur celles des autres, Signaler.
 *
 * ## UNE ENTRÉE N'EXISTE QUE SI SON GESTE EXISTE (loi 4)
 *
 * iOS décide par des rappels optionnels (`onPin != nil`, `onEdit != nil`…)
 * posés par l'hôte ; cette fonction reçoit les mêmes capacités, nommées, et
 * rend la liste. Ses actes de média suivent l'ordre commun à toute surface
 * (`lib/view/media-actions.ts`, #25205). Un écart, assumé :
 *
 * - **« Enregistrer » est le SIGNET, toujours** : iOS remplace l'entrée par
 *   « Sauvegarder le média » (écriture dans la photothèque) quand la carte en
 *   porte un ; le navigateur n'a pas de photothèque, le signet est le geste
 *   qui existe. Il bascule avec l'état servi (« Retirer des enregistrements »).
 *
 * ## « MODIFIER » (#7534, #9317) — LE STUDIO, OU LA FEUILLE DE TEXTE
 *
 * `FeedPostCard+Header.swift:208-215` la pose ENTRE Épingler et Supprimer,
 * sans séparateur avant elle, hors du bloc destructif — miroir exact ici.
 * Une publication qui porte une scène ou un média se modifie dans le STUDIO
 * (`/posts/:id/edit`, `routes/publication-edit.tsx`) : scènes modifiées,
 * ajoutées, supprimées. Un post de texte seul, ou une republication, garde la
 * feuille de texte (`publication-edit-sheet.tsx`).
 *
 * ## « VUES » (#9727) — QUI A VU CETTE PUBLICATION : DÈS LE RÔLE DE MODÉRATEUR
 *
 * Décision porteur du 2026-10-09 : « seuls les administrateurs peuvent voir qui
 * a vu les posts » — l'AUTEUR d'un post ou d'un réel n'en voit que le NOMBRE,
 * comme avant #9727 —, étendue aux modérateurs le 2027-01-01 (#26973). L'entrée
 * ne s'offre donc qu'à MODERATOR, ADMIN et BIGBOSS (`useServedGlobalRole`), sur
 * la publication d'un AUTRE, dans la section de modération ; sur la sienne, la
 * portée de la carte (`feed-post-reach.tsx`) ouvre la même feuille
 * (`publication-viewers-sheet.tsx`, `GET /posts/:postId/interactions`), dont
 * chaque lecture est journalisée côté passerelle (#9733). Les stories gardent
 * LEUR « Vues » à l'auteur, par leurs propres surfaces (`story.tsx`).
 *
 * ## « VISIBILITÉ… » (#26974) — LA MÊME SECTION, LE MÊME RANG
 *
 * Le niveau, puis le motif (`moderation-visibility-sheet.tsx`). Absente quand la
 * passerelle n'accepterait aucun niveau (`moderationAudiences`).
 *
 * ## « À MOI » SE DÉCIDE PAR L'IDENTITÉ DE SESSION
 *
 * Un invité (`viewerId === null`) ou une carte sans auteur connu n'est jamais
 * « à moi » — et ne peut rien signaler non plus : la route de signalement
 * exige un compte. La passerelle reste l'autorité (403) ; ceci ne décide que
 * de ce qu'on MONTRE.
 *
 * ## « RETIRER » (#11150) — LA MODÉRATION, SUR LA PUBLICATION D'UN AUTRE
 *
 * Un rôle de plateforme MODERATOR, ADMIN ou BIGBOSS (`moderatesPlatformContent`,
 * `lib/view/content-removal.ts`) retire le post, le réel ou la story d'un
 * autre, avec un MOTIF dont l'auteur est prévenu. L'entrée précède « Signaler ».
 *
 * ## « IMAGER » N'EST OFFERT QU'UNE FOIS (#21864, décision porteur du 2026-12-22)
 *
 * La carte du fil, le détail d'une publication et le rail des Réels portent la
 * baguette : leur ⋯ ne la répète pas (`imagerInRail`), comme le signet des
 * Réels (`bookmarkInRail`). Un hôte sans baguette garde l'entrée.
 *
 * ## « PARTAGER » ET « ENREGISTRER » AUSSI (#25982, miroir iOS #21859)
 *
 * La même loi d'épure vaut pour toute action : la rangée de la carte, celle du
 * détail et le rail des Réels portent « Partager » (`shareInRail`) et le signet
 * (`bookmarkInRail`), leur ⋯ ne les redit pas. Un hôte dont la rangée ne les
 * porte pas garde les entrées.
 *
 * ## « DÉSACTIVER / RÉACTIVER LES COMMENTAIRES » (#16541)
 *
 * À l'AUTEUR (après « Modifier ») et à la modération de plateforme sur la
 * publication d'un autre (avant « Retirer ») ; la passerelle garde la
 * hiérarchie entre rôles (403), un refus se défait et s'annonce.
 */
export type PostMenuEntry = 'open' | 'copyText' | 'translate' | 'share' | 'saveMedia' | 'imager' | 'save' | 'keep' | 'pin' | 'edit' | 'comments' | 'delete' | 'views' | 'visibility' | 'remove' | 'report';

export function postMenuEntries(params: {
  readonly viewerId: string | null;
  readonly authorId: string | undefined;
  readonly isDetail: boolean;
  readonly hasText: boolean;
  /** « TRADUIRE » (#26315) ouvre la feuille de traduction. Absent ⇒ non. */
  readonly canTranslate?: boolean;
  readonly canShare: boolean;
  readonly canSave: boolean;
  /** « Ajouter au Kernel » (#26059) : son lien, une fois la passerelle connue pour le garder. Absent ⇒ non. */
  readonly canKeep?: boolean;
  /** MODERATOR, ADMIN ou BIGBOSS — la seule personne à qui « Vues » s'offre sur un post ou un réel. */
  readonly viewerReadsViewers: boolean;
  /** MODERATOR/ADMIN/BIGBOSS (#11150) — absent ⇒ non : « Retirer » ne s'offre pas. */
  readonly viewerModerates?: boolean;
  /** « VISIBILITÉ… » (#26974) — un niveau plus étroit que l'audience servie s'offre. Absent ⇒ non. */
  readonly canRestrict?: boolean;
  /**
   * LA PUBLICATION PORTE UNE SCÈNE (#13873) — « Sauvegarder » l'exporte en
   * vidéo complète, son compris (miroir `feed.reel.save_media` iOS). Ouvert
   * à tout lecteur, comme iOS : ce qu'on voit, on peut le garder. Absent ⇒ non.
   */
  readonly canSaveScene?: boolean;
  /**
   * LA PUBLICATION S'IMAGE (#16166, #16393) — scène, texte ou médias simples,
   * dans l'atelier de carte d'un message ; la loi de sortie décide
   * (`postImagingOf`). Absent ⇒ non.
   */
  readonly canImage?: boolean;
  /** L'hôte sait fermer et rouvrir les commentaires (#16541). Absent ⇒ non. */
  readonly canToggleComments?: boolean;
  /** Le signet est déjà dans la rangée ou le rail de l'hôte : le ⋯ ne le répète pas. */
  readonly bookmarkInRail?: boolean;
  /** « Partager » est déjà dans la rangée ou le rail de l'hôte (#25982) : le ⋯ ne le répète pas. */
  readonly shareInRail?: boolean;
  /** La baguette « Imager » est déjà dans la rangée ou le rail de l'hôte (#21864) : le ⋯ ne la répète pas. */
  readonly imagerInRail?: boolean;
}): readonly PostMenuEntry[] {
  const { viewerId, authorId, isDetail, hasText, canShare, canSave, viewerReadsViewers } = params;
  const signedIn = viewerId !== null && viewerId !== '';
  const isOwn = signedIn && authorId !== undefined && authorId === viewerId;

  return [
    ...(isDetail ? [] : (['open'] as const)),
    ...(hasText ? (['copyText'] as const) : []),
    ...(params.canTranslate === true ? (['translate'] as const) : []),
    ...inMediaOrder<PostMenuEntry>({
      forward: canShare && params.shareInRail !== true ? 'share' : undefined,
      imager: params.canImage === true && params.imagerInRail !== true ? 'imager' : undefined,
      save: params.canSaveScene === true ? 'saveMedia' : canSave && signedIn && params.bookmarkInRail !== true ? 'save' : undefined,
      keep: signedIn && params.canKeep === true ? 'keep' : undefined,
    }),
    ...(isOwn ? (['pin', 'edit'] as const) : []),
    ...(signedIn && params.canToggleComments === true && (isOwn || params.viewerModerates === true) ? (['comments'] as const) : []),
    ...(isOwn ? (['delete'] as const) : []),
    ...(signedIn && !isOwn && viewerReadsViewers ? (['views'] as const) : []),
    ...(signedIn && !isOwn && params.viewerModerates === true && params.canRestrict === true ? (['visibility'] as const) : []),
    ...(signedIn && !isOwn && params.viewerModerates === true ? (['remove'] as const) : []),
    ...(signedIn && !isOwn ? (['report'] as const) : []),
  ];
}
