import { useEffect, useRef, useState, type CSSProperties, type ReactElement, type ReactNode, type SyntheticEvent } from 'react';

import '@/styles/avatar.css';

import { PRESENCE_HERE_HEX, PRESENCE_HEX, presenceTone } from '@meeshy/shared/utils/user-presence';
import { AVATAR_ADORNMENT_LAW, resolveAvatarAdornments } from '@meeshy/shared/utils/avatar-adornments';

import { attachmentSrc } from '@/lib/api/media-url';
import type { UserPresenceStatus } from '@/lib/api/types';
import type { AvatarRingDesign } from '@meeshy/shared/types/avatar-ring-design';
import { mediaImageCrossOrigin } from '@/lib/net/api-runtime-cache';
import type { AuthorStoryRing } from '@/lib/view/author-story-ring';
import { identityTarget } from '@/lib/view/identity-target';
import { useImpressionRef } from '@/lib/view/reading-telemetry';
import { peekMood, useMoodPeekHosted } from '@/lib/view/mood-peek';
import { peekProfileOnClick } from '@/lib/view/profile-peek';
import { railRingBox, railStroke } from '@/components/rail-tile';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { Link } from '@/routes/route-table';
import type { ListeningBand } from '@/lib/now-playing/listening-band';
import { ListeningOrbit } from './listening-orbit';
import type { BatteryBadge } from '@/lib/battery/battery-view';
import type { PhoneUnreachableBadge } from '@/lib/phone-reachability/phone-reachability-view';
import { ringRadius } from '@/lib/view/ring-radius';
import { AvatarCircleBadge, type AvatarCircle } from './avatar-circle-badge';
import { AvatarBatteryBadge } from './battery-glyph';
import { AvatarPhoneUnreachableBadge } from './phone-reachability-glyph';

/**
 * L'AVATAR, avec sa geometrie derivee — les memes formules que
 * `MeeshyAvatar.swift:165-186` :
 *
 *   anneau      = taille + 6        police initiales = taille x 0.38
 *   pastille    = max(6, taille x 0.26)  epaisseur anneau = taille <= 32 ? 1.5 : 2.5
 *   point « ici » = taille x 0.30 — un peu plus gros que la pastille (#10943)
 *
 * La PASTILLE DE PRESENCE se pose a 45 degres SUR LE BORD du cercle, pas dans
 * le coin de sa boite : `centre + rayon x cos(pi/4)`, soit 85,36 % du diametre.
 * Posee en `bottom-0 right-0`, elle mordrait le vide du coin — l'ecart se voit
 * a l'oeil des la taille 52.
 *
 * Et `hors-ligne` ne rend AUCUNE pastille : c'est une regle produit du depot
 * (« offline = pas de pastille sur les avatars »), pas un oubli.
 */
/**
 * Les couleurs de présence viennent de `@meeshy/shared` (`PRESENCE_HEX`), qui
 * les déclare identiques sur les trois plateformes. Les recopier en variables
 * CSS locales aurait fait une quatrième table — celle qui dérive en silence.
 */

export type AvatarProps = {
  initials: string;
  /** L'accent de la conversation — jamais une couleur codée en dur ici. */
  color: string;
  size: number;
  presence?: UserPresenceStatus;
  /**
   * LE PAIR A CETTE CONVERSATION OUVERTE (#8892) — la pastille passe à la
   * couleur primaire (`PRESENCE_HERE_HEX`) et se rend même quand la présence
   * globale est masquée : être là est une ACTIVITÉ, servie par la room comme
   * la frappe (`api/conversation-viewing.ts`).
   */
  here?: boolean;
  /**
   * LE PAIR ICI REGARDE, ÉCOUTE OU AGIT EN CE MOMENT (#9061) — le point indigo
   * PULSE tant que `viewing:activity` arrive. Sans `here`, rien ne pulse.
   */
  hereActive?: boolean;
  /**
   * LE PAIR ICI REGARDE EN PLEIN ÉCRAN UN ÉLÉMENT DE LA CONVERSATION (#9065) —
   * le point indigo PULSE comme à l'activité, et le mood ne pulse plus qu'à peine. Sans
   * `here`, rien.
   */
  hereFocused?: boolean;
  name?: string;
  /**
   * Le fondu de SOURDINE, appliqué ICI plutôt qu'en enveloppant l'avatar
   * d'un `<span>` de plus (#5559 défauts 1/8) : c'est le CHROME de la rangée
   * qui se fond — jamais le titre ni l'aperçu, dont l'opacité composée avec
   * `MUTED_OPACITY` (0.55) faisait tomber le contraste sous le plancher AA
   * dans les deux schémas (mesuré 3,74:1 / 2,80:1). Défaut `1`.
   */
  opacity?: number;
  /**
   * **LE PSEUDO DE LA PERSONNE, QUAND SON AVATAR DOIT OUVRIR SON PROFIL**
   * (#6396, directive porteur 2026-09-20).
   *
   * La CAPACITÉ vit ici, la DÉCISION reste à l'hôte — même contrat que
   * `onGesture` sur la carte du fil. Deux raisons mesurées : certains hôtes
   * sont DÉJÀ des `<Link>` ou des `<button>` (`lens-row.tsx:271`,
   * `communities-parts.tsx:428`), et un lien imbriqué dans un lien est
   * invalide ; et l'avatar d'une COMMUNAUTÉ (`communities-parts.tsx:187`)
   * n'est pas un utilisateur.
   *
   * Une chaîne VIDE ne fabrique aucun lien : elle produirait `/u/`, une
   * adresse qui n'existe pas — donc un lien qui ment (loi 4).
   */
  profileUsername?: string;
  /**
   * **L'HUMEUR DU MOMENT DE SON UTILISATEUR** (#7186, directive porteur du
   * 2026-09-20) — `Post.moodEmoji`, un statut ÉPHÉMÈRE à une heure.
   *
   * **ELLE MASQUE LA PRÉSENCE, ET NE COHABITE JAMAIS AVEC ELLE.** Miroir exact
   * d'iOS (`MeeshyAvatar.swift:385-390`, un `else if`) : les deux signaux se
   * disputent le MÊME coin de l'avatar, et en peindre deux l'un sur l'autre les
   * rendrait illisibles tous les deux.
   *
   * **La pastille ne se DÉRIVE jamais de la présence, et ne la remplace pas
   * quand celle-ci est masquée.** Le mood voyage par la loi des POSTS — servi
   * aux amis ∪ contacts DM ∪ co-membres de communauté (`getStatuses:537-543`)
   * — quand la présence n'est servie qu'à l'amitié acceptée
   * (`resolvePresenceVisibility:54`). Son périmètre est donc strictement PLUS
   * LARGE, et c'est légitime : un mood est un contenu PUBLIÉ volontairement,
   * pas un signal dérivé de l'activité. Mais l'utiliser comme repli d'une
   * présence masquée en ferait un canal de présence déguisé, et contournerait
   * la directive du 2026-08-25 par la porte du contenu.
   *
   * Taille : 0,42 × l'avatar, miroir `MeeshyAvatar.swift:186-195`. Elle RESPIRE
   * puis se pose après ~8 s (`mood-breathe`, 2 s × 4 — la borne posée par
   * l'audit de chauffe iOS du 2026-08-26), et `prefers-reduced-motion` la coupe
   * sans la faire disparaître. Elle ne pulse plus qu'à peine tant que le pair
   * regarde en plein écran (`mood-hush`, `hereFocused`, #9065).
   *
   * **SON CONTOUR PORTE LA PRÉSENCE QU'ELLE MASQUE** (#9065) — la silhouette
   * DILATÉE de l'emoji (`[data-mood-outline]`, `avatar.css`), jamais un anneau
   * de plus : indigo ici, vert en ligne, rien sinon. Le vert ne se lit que sur
   * la présence SERVIE : aucun contour ne se fabrique d'une présence masquée.
   */
  mood?: string;
  /**
   * **DANS UNE LISTE, L'HUMEUR NE BOUGE PAS** (#10528, directive porteur du
   * 2026-10-13) — la rangée d'une conversation et l'avatar d'un auteur dans le
   * fil la posent immobile : ni respiration, ni arrivée, ni départ. Des
   * dizaines de pastilles qui respirent ensemble pendant un défilement
   * n'informent de rien. Miroir de `AvatarContext.animatesMoodBadge` (iOS).
   */
  moodStill?: boolean;
  /**
   * **À QUI EST CETTE HUMEUR — ET DONC : ELLE SE TOUCHE** (#10528). Avec lui,
   * la pastille reçoit un bouton d'au moins 44 px qui ouvre l'humeur et le
   * texte qui l'accompagne (`lib/view/mood-peek.ts`). Le bouton est le FRÈRE
   * du lien de profil, jamais son enfant : un contrôle dans un lien n'est pas
   * du HTML valide. Sans lui — ou sans hôte monté — la pastille reste un dessin.
   */
  moodAuthorId?: string;
  /**
   * **L'ANNEAU DE STORY, QUAND SON AUTEUR EN A UNE** (#7185, directive porteur
   * du 2026-09-20).
   *
   * Il est peint dans la couleur de l'UTILISATEUR (`color`, déjà l'accent que
   * `authorAccentColor` dérive de son identifiant), jamais dans celle de la
   * marque — c'est ce qui distingue cet anneau des trois du rail, qui posent
   * `--color-ios-brand` en dur. **D-93 l'autorise ici et l'interdirait sur un
   * texte** : cet accent descend sous AA (4,22:1 mesuré en sombre), et
   * l'article réserve justement l'accent à « là où il ne porte aucun texte — le
   * dégradé de bannière et l'avatar ».
   *
   * La géométrie n'est pas réinventée : `railRingBox` et `railStroke`
   * (`components/rail-tile.tsx`) sont le site unique, miroir de
   * `MeeshyAvatar.swift:165-175` — trait doublé pour une story non vue,
   * plancher d'un pixel.
   *
   * **L'ANNEAU PLEIN IMPLIQUE UNE DESTINATION.** Une story NON VUE s'ouvre au
   * toucher ; une story déjà vue (anneau atténué) laisse le toucher au profil
   * (`profileUsername`) et reste atteignable par l'appui long. C'est la règle
   * d'iOS (`MeeshyAvatar.swift:361-365`), portée par `identityTarget`.
   */
  storyRing?: AuthorStoryRing;
  /**
   * LE POST DE L'HUMEUR AFFICHÉE (#10483) — l'humeur visible compte une
   * impression `status` depuis `mood_avatar`, une fois par montage. Absent ⇒
   * l'humeur se peint sans rien compter.
   */
  moodPostId?: string;
  /**
   * UN AUTRE CHEMIN ANNONCÉ MÈNE DÉJÀ AU MÊME ENDROIT (#7528) — même contrat
   * que `PersonName.redundant` : le lien reste au DOIGT et sort du parcours
   * clavier. Posé par une superposition `aria-hidden` (la puce d'identité du
   * focus), où un lien focalisable recevrait le focus sans s'annoncer.
   */
  redundant?: boolean;
  /**
   * HORS DU PARCOURS `Tab`, MAIS ATTEIGNABLE (#11227) — l'hôte tient un
   * parcours aux flèches (la rangée de la liste, `useRowRoving`) qui y mène :
   * le lien et la pastille d'humeur restent focalisables et annoncés, sans
   * coûter un arrêt de tabulation chacun.
   */
  outOfTabOrder?: boolean;
  /**
   * UN VRAI PORTRAIT (#5893) — `PostMedia.author.avatar`/`Viewer.avatar` :
   * une RÉFÉRENCE DE MÉDIA telle que la passerelle la sert, jamais posée pour
   * un groupe sans photo.
   *
   * UN SEUL VISAGE (#12571) — comme `MeeshyAvatar` (iOS), le cercle rend la
   * photo OU les initiales, jamais les deux : `CachedAvatarImage` montre les
   * initiales À LA PLACE de la photo (`if/else`, `CachedAsyncImage.swift:311-317`),
   * puis la photo les remplace. Ici, les initiales ne sont que le PLACEHOLDER
   * du chargement : l'`<img>` précède leur nœud dans le DOM, `onLoad` lui pose
   * `data-loaded`, et la règle de frère d'`avatar.css` masque alors les
   * initiales (un PNG transparent ne laisse plus voir de dégradé dessous, et
   * aucun liseré de deux cercles n'apparaît). Un échec cache l'`<img>` : les
   * initiales restent, en silence, sans retry ni spinner.
   *
   * RÉSOLUE ICI, POINT DE PASSAGE UNIQUE (#6388) — `User.avatar`,
   * `Participant.avatar` et `Community.avatar` portent la CLÉ de stockage
   * (`2026/09/<id>/photo.png`, #4324), et quelques lignes gardent encore
   * l'adresse héritée d'avant la migration 013
   * (`https://gate.meeshy.me/2026/09/…`, sans route de flux). Aucune des deux
   * ne charge posée telle quelle : la première se résout contre le CHEMIN du
   * document, la seconde contre la RACINE de la passerelle
   * (`net::ERR_FAILED`, puis `workbox … no-response` — mesuré sur
   * `staging.meeshy.me/notifications` le 2026-09-13). Dix appelants passent un
   * `src` venu de la passerelle ; leur demander de se souvenir de la règle,
   * c'est la voir oubliée au onzième. `attachmentSrc` est IDEMPOTENTE : un
   * appelant qui résout déjà (`card-model.ts`) ne double rien, et un aperçu
   * local (`blob:`) traverse intact.
   *
   * SANS ÉTAT LOCAL, DÉLIBÉRÉMENT (revue-correction #5893) — `Avatar` est
   * appelé comme une fonction PURE par au moins un témoin du dépôt
   * (`living-summary.test.tsx#expand`, qui rejoue l'arbre React sans
   * dispatcher de hooks) : un `useState` y lève « Invalid hook call ». Le
   * repli se fait donc en manipulant le DOM au `onLoad`/`onError`
   * (`avatarPhotoEvents` : `data-loaded`, `style.display`). Et l'`<img>` porte
   * `key={résolu}` : sans elle, Preact réutilise le nœud d'une photo qui a
   * échoué, son `display:none` survit au changement de `src`, et la photo
   * neuve (revalidation, `user:updated`, mon propre changement de photo)
   * restait cachée sous les initiales.
   */
  src?: string;
  /**
   * Le contour équipé (#10713) : une COUCHE autour de l'avatar, dans la MÊME empreinte `size`. L'avatar rétrécit pour tenir dans le cercle du contour ; un anneau de story reste CONCENTRIQUE, juste à l'intérieur (#10714, décision porteur du 2026-10-15).
   */
  ring?: AvatarRingDesign | null;
  /** La place libre (px) que l'hôte réserve autour de l'empreinte : le cadre illustré s'y montre sans réduire l'avatar (#15157). */
  ringRoom?: number;
  /** `false` : le contour sans ses films illustrés — la seule surface qui le retire est la cellule de frappe (#16114). */
  ringDecor?: boolean;
  /**
   * Le contour posé AUTOUR de l'empreinte plutôt que dedans (#25388) — l'en-tête d'un profil, la page d'une humeur :
   * le visage garde sa taille et la boîte grandit (`AvatarRing`). Ce que l'avatar porte se pose toujours au-dessus des
   * films du cadre, sur l'empreinte.
   */
  ringOutset?: boolean;
  /**
   * **CE QUE LA PERSONNE ÉCOUTE OU REGARDE** (#16729) — tel que le serveur l'a servi
   * à ce lecteur (`useListeningBand`) : la catégorie pour un Proche, le titre et
   * l'origine pour un Sang. Le texte TOURNE en orbite autour du cercle (#22495) ; le lecteur
   * d'écran l'entend avec le nom. Absent : rien.
   */
  listening?: ListeningBand;
  /**
   * **SA BATTERIE, PENDANT UN ÉPISODE** (#14147) — telle que le serveur l'a servie à ce lecteur
   * (`useBatteryBadge`) : une icône en haut à gauche du cercle, le niveau écrit dedans, que le lecteur d'écran entend avec le nom. Absent (hors
   * épisode, non partagée) : rien.
   */
  battery?: BatteryBadge;
  /**
   * **SON TÉLÉPHONE INJOIGNABLE** (#18737) — tel que le serveur l'a servi à ce lecteur (`usePhoneUnreachableBadge`) :
   * un téléphone barré à la place de l'icône batterie, qu'il EMPORTE quand les deux sont servis ; le lecteur
   * d'écran l'entend avec le nom. Absent (le téléphone répond, non partagé) : rien.
   */
  unreachable?: PhoneUnreachableBadge;
  /**
   * **SON CERCLE** (spec 2026-12-06 § 3, iso iOS #20178) — le niveau servi de mon lien avec la personne
   * (`useAvatarCircle`) : une pastille EN BAS À GAUCHE, que le lecteur d'écran entend avec le nom. Absent (hors
   * cercle, soi, un groupe) : rien.
   */
  circle?: AvatarCircle;
  /**
   * **ON ÉPIE CETTE CONVERSATION** (#26258) — la place de 👀 (`AvatarPeekBadge`), que l'hôte REMET : seules les listes
   * de conversations le chargent, l'avatar d'une personne n'en porte ni le signe ni le module.
   */
  peek?: (outerRadius: number | undefined) => ReactNode;
};

/**
 * L'anneau de story. Dans l'empreinte d'un contour, il touche l'avatar : peint
 * de la couleur même d'un avatar à initiales, il s'y fondait (#10739). Un liseré
 * d'1 px de la surface le sépare alors de l'avatar — visible quelle que soit la
 * couleur de ce dernier. Hors contour, le rendu d'avant reste intact.
 */
function storyRingShadow({ stroke, unseen, color, separated }: { readonly stroke: number; readonly unseen: boolean; readonly color: string; readonly separated: boolean }): string {
  const ink = unseen ? color : `color-mix(in srgb, ${color} 40%, transparent)`;
  if (!separated || !unseen) return `inset 0 0 0 ${stroke}px ${ink}`;
  return `inset 0 0 0 ${stroke - 1}px ${ink}, inset 0 0 0 ${stroke}px var(--color-ios-surface)`;
}

/**
 * **LA PHOTO REMPLACE SES INITIALES, ÉCRIT UNE FOIS** (#12571) — les deux
 * événements de l'`<img>` d'un visage, posés par `Avatar` et par l'avatar carré
 * d'une communauté (`EntityAvatar`, `routes/communities-parts.tsx`) : chargée,
 * elle porte `data-loaded` et la règle de frère d'`avatar.css` masque le
 * placeholder d'initiales qui la SUIT dans le DOM ; en échec, elle s'efface et
 * les initiales restent, sans retry ni spinner. Sans état ni hook, et l'hôte
 * pose `key={adresse}` : une adresse neuve repart d'une `<img>` neuve.
 */
export const avatarPhotoEvents = {
  onLoad: (event: SyntheticEvent<HTMLImageElement>): void => {
    event.currentTarget.setAttribute('data-loaded', '');
  },
  onError: (event: SyntheticEvent<HTMLImageElement>): void => {
    event.currentTarget.style.display = 'none';
  },
} as const;


export type AvatarFaceProps = Omit<AvatarProps, 'ring' | 'ringRoom' | 'ringDecor' | 'ringOutset'>;

/**
 * **L'AVATAR SANS CONTOUR, SANS LE MODULE DU CONTOUR** (#25659) — la photo, les initiales et ce que la personne porte,
 * sans `avatar-ring.tsx` (le cadre, ses films Lottie, une trentaine de modules). `Avatar` le rend tel quel quand il n'a
 * pas de contour : même DOM. Un écran qui peint avant de savoir si la personne a un contour (la visionneuse de
 * stories) ou qui n'en montre jamais (l'invitation d'un visiteur) le monte sans payer le cadre.
 */
export function AvatarFace(props: AvatarFaceProps) {
  return renderAvatar(props);
}

export function renderAvatar({
  initials,
  color,
  size,
  presence,
  here = false,
  hereActive = false,
  hereFocused = false,
  name,
  opacity,
  src,
  profileUsername,
  storyRing,
  mood,
  moodPostId,
  moodStill = false,
  moodAuthorId,
  redundant,
  outOfTabOrder,
  listening,
  battery,
  unreachable,
  circle,
  peek: peeked,
}: Omit<AvatarProps, 'ring' | 'ringRoom' | 'ringDecor' | 'ringOutset'>, storyRingSeparated = false, adornedByFrame = false) {
  const showsImage = src !== undefined && src !== '';
  const resolvedSrc = showsImage ? attachmentSrc(src) : undefined;
  /* Une humeur VIDE n'est pas une humeur : `withMoods` la filtre déjà en
     amont, mais un appelant direct la laisserait passer et peindrait une
     pastille MUETTE — visible, sans rien dire. */
  const humeur = mood !== undefined && mood !== '' ? mood : undefined;
  /* LE LECTEUR D'ÉCRAN ENTEND L'HUMEUR AVEC LE NOM (#10528) — la pastille est
     un dessin `aria-hidden` : sans cela, l'humeur n'existait que pour l'œil. */
  const named =
    name === undefined || humeur === undefined
      ? name
      : translate(currentInterfaceLanguage(), 'a11y.avatar.mood', { name, mood: humeur });
  const circled = named === undefined || circle === undefined ? named : `${named}, ${circle.spoken}`;
  const heard = circled === undefined || listening === undefined ? circled : `${circled}, ${listening.spoken}`;
  const device = unreachable?.spoken ?? battery?.spoken;
  const spoken = heard === undefined || device === undefined ? heard : `${heard}, ${device}`;

  /* CE QUE L'AVATAR PORTE EST UNE COUCHE À PART (#22621) — nu, elle vit dans la racine ; sous une décoration, c'est
     le cadre qui la pose HORS de ce qu'il peint, à l'échelle de l'empreinte (`adornmentLayer`). */
  const badges = adornedByFrame
    ? null
    : adornmentLayer({ size, presence, here, hereActive, hereFocused, name, profileUsername, mood, moodPostId, moodStill, moodAuthorId, outOfTabOrder, listening, battery, unreachable, circle, peek: peeked });
  const corps = (
    /* `block` — et ce n'est pas décoratif : un `<span>` reste INLINE, et un
       élément inline non remplacé IGNORE `width`/`height`. Dans un parent
       flex l'avatar était blockifié par le flex lui-même, donc juste ; dans
       un parent qui ne l'est pas (le bouton d'en-tête du Fil), il retombait
       sur la taille de son TEXTE — 22×25 px mesurés pour une cible demandée à
       44, sous le plancher tactile. `block` est sans effet partout ailleurs
       (un élément de flex est déjà blockifié), et rend la géométrie DÉRIVÉE
       vraie dans tous les contextes. */
    <span
      className="avatar-root relative block shrink-0"
      style={{ width: size, height: size, opacity: opacity ?? 1 }}
      {...(name === undefined ? {} : { role: 'img', 'aria-label': spoken })}
    >
      {showsImage ? (
        /* `decoding` et `crossOrigin` — LES DEUX BOUTS DE #6973.
           `decoding="async"` : une liste qui monte des dizaines de portraits
           décodait sinon sur le fil principal, pendant le geste.
           `crossOrigin` : la passerelle rend déjà `Access-Control-Allow-Origin`
           sur sa route de flux, mais l'en-tête est INERTE tant que la requête
           part en `no-cors` — la réponse est alors OPAQUE, et le seau `medias`
           la garde trente jours sans pouvoir la distinguer d'une page d'erreur.
           `mediaImageCrossOrigin` ne la pose QUE sur la route de flux : un CDN
           tiers ou le magasin statique ÉCHOUERAIT en mode `cors` sans en-tête.
           `key` et `avatarPhotoEvents` — voir le doc-comment de `src`
           (#12571). `alt` vide : le nom est porté par la racine, une seule
           fois. */
        <img
          key={resolvedSrc}
          src={resolvedSrc}
          alt=""
          loading="lazy"
          decoding="async"
          crossOrigin={mediaImageCrossOrigin(resolvedSrc)}
          className="absolute inset-0 size-full rounded-chip object-cover"
          {...avatarPhotoEvents}
        />
      ) : null}
      {/* LES INITIALES — le PLACEHOLDER du chargement et le repli de l'échec,
          jamais un second visage sous la photo : `avatar.css` les masque dès
          que l'`<img>` frère porte `data-loaded` (#12571). */}
      <span
        data-avatar-initials=""
        className="grid size-full place-items-center rounded-chip font-semibold text-ios-surface"
        style={{
          background: `linear-gradient(135deg, ${color}, color-mix(in oklch, ${color} 68%, var(--color-ios-on-brand)))`,
          fontSize: size * 0.38,
        }}
        aria-hidden
      >
        {initials}
      </span>
      {storyRing === undefined ? null : (
        /* `data-story-ring` porte l'ÉTAT servi (`unseen`/`seen`), comme
           `data-presence` porte le sien : un gate qui compterait les enfants de
           `.avatar-root` mentirait sur la cause (revue #5935). */
        <span
          data-story-ring={storyRing.unseen ? 'unseen' : 'seen'}
          className="pointer-events-none absolute rounded-chip"
          style={{
            inset: -(railRingBox(size) - size) / 2,
            boxShadow: storyRingShadow({ stroke: railStroke(size, storyRing.unseen), unseen: storyRing.unseen, color, separated: storyRingSeparated }),
          }}
          aria-hidden
        />
      )}
      {adornedByFrame ? null : badges}
    </span>
  );

  /* LA DESTINATION VIENT DE LA LOI PARTAGÉE (#7241) — `identityTarget`, la
     MÊME que celle du NOM (`components/person-name.tsx`) : la story NON VUE,
     sinon le profil. Deux
     décisions parallèles se mettraient à dériver, et rien ne rougirait quand
     un avatar ouvre une story pendant que le nom juste à côté ouvre un profil.

     DEUX `<Link>` PLUTÔT QU'UN PARAMÉTRÉ, et c'est le typage du routeur qui
     l'impose : `to` et `params` y sont CORRÉLÉS, si bien qu'une union
     `{ post } | { username }` ne satisfait aucune des deux routes. Le forcer
     par un cast aurait rendu une adresse fausse indétectable. */
  const cible = identityTarget({
    ...(profileUsername === undefined ? {} : { username: profileUsername }),
    ...(storyRing === undefined ? {} : { storyRing }),
  });
  /* LE BOUTON D'HUMEUR SE POSE À CÔTÉ DE CE QUE L'AVATAR REND (#10528) — lien
     de profil, lien de story ou simple dessin : l'enveloppe garde la cote de
     l'avatar (le lien compense déjà sa cible de 44 par une marge négative).
     Sous une décoration, c'est la couche du cadre qui le porte. */
  const peek = adornedByFrame ? null : moodPeekOf({ size, name, profileUsername, mood, moodAuthorId, outOfTabOrder });
  const withMoodPeek = (rendu: ReactElement): ReactElement =>
    peek === null ? (
      rendu
    ) : (
      <span className="relative grid shrink-0 place-items-center" style={{ width: size, height: size }}>
        {rendu}
        {peek}
      </span>
    );
  if (cible === null) return withMoodPeek(corps);

  const sizeVar = { '--avatar-size': `${size}px` } as CSSProperties;
  const focus = redundant === true || outOfTabOrder === true ? { tabIndex: -1 } : {};
  const nomme = (cle: 'a11y.avatar.story' | 'a11y.avatar.profile'): string =>
    translate(currentInterfaceLanguage(), cle, { name: name ?? profileUsername ?? '' });

  if (cible.kind === 'story') {
    return withMoodPeek(
      <Link
        to="story"
        params={{ post: cible.post }}
        className="avatar-profile-link"
        style={sizeVar}
        aria-label={nomme('a11y.avatar.story')}
        {...focus}
      >
        {corps}
      </Link>,
    );
  }

  /* LE LIEN SE NOMME, ET IL NOMME CE QU'IL OUVRE : un lien dont le seul contenu
     est une image décorative est annoncé « lien » et rien d'autre —
     l'utilisateur entend une destination sans savoir laquelle. Et « voir le
     profil » sur un avatar qui ouvre une story serait pire que muet : faux. */
  return withMoodPeek(
    <Link
      to="userProfile"
      params={{ username: cible.username }}
      onClick={peekProfileOnClick(cible.username, { displayName: name ?? null, avatar: src ?? null })}
      className="avatar-profile-link"
      style={sizeVar}
      aria-label={nomme('a11y.avatar.profile')}
      {...focus}
    >
      {corps}
    </Link>,
  );
}

type AdornmentKey = 'presence' | 'here' | 'hereActive' | 'hereFocused' | 'name' | 'profileUsername' | 'mood' | 'moodPostId' | 'moodStill' | 'moodAuthorId' | 'outOfTabOrder' | 'listening' | 'battery' | 'unreachable' | 'circle' | 'peek';
type AdornmentProps = { readonly size: number } & { readonly [Key in AdornmentKey]?: AvatarProps[Key] | undefined };

const drawnMoodOf = (mood: string | undefined, size: number): string | undefined =>
  mood !== undefined && mood !== '' && resolveAvatarAdornments({ nominal: size }).mood.drawn ? mood : undefined;

/** Le bouton transparent qui ouvre l'humeur, quand elle se dessine et que son auteur est connu. */
function moodPeekOf({ size, name, profileUsername, mood, moodAuthorId, outOfTabOrder }: Pick<AdornmentProps, 'size' | 'name' | 'profileUsername' | 'mood' | 'moodAuthorId' | 'outOfTabOrder'>, outerRadius?: number): ReactElement | null {
  const drawn = drawnMoodOf(mood, size);
  if (drawn === undefined || moodAuthorId === undefined || moodAuthorId === '') return null;
  return <MoodPeekTarget authorId={moodAuthorId} emoji={drawn} name={name ?? profileUsername} size={size} outerRadius={outerRadius} {...(outOfTabOrder === true ? { outOfTabOrder } : {})} />;
}

/**
 * **CE QUE L'AVATAR PORTE, EN UNE COUCHE** (#22621) — écoute, batterie ou téléphone injoignable, cercle, présence ou
 * humeur. Tout se lit sur `size`, l'EMPREINTE de l'avatar (`resolveAvatarAdornments`) : jamais sur le visage tel qu'il
 * est peint. Nu, l'avatar la monte dans sa racine. Sous une décoration — contour, cadre illustré fixe ou animé —, le
 * cadre la monte et donne `outerRadius`, le rayon de ce qu'il peint : la loi écarte alors chaque badge HORS de lui
 * (#20532), et rien ne rétrécit avec le visage. Un anneau de story n'est pas une décoration : il ne déplace rien.
 */
export function adornmentLayer(
  { size, presence, here = false, hereActive = false, hereFocused = false, name, profileUsername, mood, moodPostId, moodStill = false, moodAuthorId, outOfTabOrder, listening, battery, unreachable, circle, peek }: AdornmentProps,
  outerRadius?: number,
): ReactElement {
  const adornments = resolveAvatarAdornments({ nominal: size, here, ...ringRadius(outerRadius) });
  const dot = adornments.presence.diameter;
  const showsDot = here || (presence !== undefined && presence !== 'offline');
  const dotColor = here || presence === undefined ? PRESENCE_HERE_HEX : PRESENCE_HEX[presenceTone(presence)];
  const drawnMood = drawnMoodOf(mood, size);
  const motion: HereMotion = !here ? 'rest' : hereFocused ? 'focused' : hereActive ? 'active' : 'rest';
  const moodOutline: MoodOutline | undefined = here ? 'here' : presence === 'online' ? 'online' : undefined;
  return (
    <>
      {listening === undefined ? null : <ListeningOrbit band={listening} size={size} outerRadius={outerRadius} />}
      {unreachable !== undefined ? <AvatarPhoneUnreachableBadge size={size} outerRadius={outerRadius} /> : battery === undefined ? null : <AvatarBatteryBadge badge={battery} size={size} outerRadius={outerRadius} />}
      {circle === undefined ? null : <AvatarCircleBadge circle={circle} size={size} outerRadius={outerRadius} />}
      {peek?.(outerRadius)}
      {drawnMood === undefined ? (
        /* `data-presence` — L'ANCRE de la pastille (revue #5935) : elle porte
           l'ÉTAT servi (`here`/`online`/`away`/`idle`), donc « point VERT » se
           mesure vraiment plutôt que « un enfant de plus ». Le point change en
           se montrant (#9047) : `PresenceDot`. */
        <PresenceDot
          state={showsDot ? (here ? 'here' : presence) : undefined}
          motion={motion}
          color={dotColor}
          size={dot}
          offset={adornments.presence.center.x - dot / 2}
          rim={adornments.rim}
        />
      ) : (
        /* `data-mood` porte l'ÉTAT servi, comme `data-presence` et
           `data-story-ring` portent les leurs — un gate qui compterait les
           enfants de `.avatar-root` mentirait sur la cause (revue #5935). */
        <MoodBadge mood={drawnMood} postId={moodPostId} here={here} motion={motion} outline={moodOutline} size={size} outerRadius={outerRadius} still={moodStill} />
      )}
      {outerRadius === undefined ? null : moodPeekOf({ size, name, profileUsername, mood, moodAuthorId, outOfTabOrder }, outerRadius)}
    </>
  );
}

/** La cible tactile minimale (Apple, WCAG 2.5.5). */
const MOOD_PEEK_TARGET = 44;

/** La géométrie de la pastille d'humeur — UN site, lu par le dessin et par sa cible. */
const moodBadgeBox = (nominal: number, outerRadius: number | undefined): { readonly side: number; readonly overhang: number; readonly rim: number } => {
  const { mood, rim } = resolveAvatarAdornments({ nominal, ...ringRadius(outerRadius) });
  return { side: Math.round(mood.side), overhang: Math.round(mood.overhang), rim };
};

/**
 * **LA CIBLE DE L'HUMEUR** (#10528) — un bouton transparent d'au moins 44 px,
 * centré sur la pastille qu'il recouvre ; le dessin reste dans l'avatar. Il
 * arrête son clic : la rangée ou le message autour ne s'ouvre pas avec lui.
 * Exportée pour l'hôte dont l'avatar vit DÉJÀ dans un bouton (la photo du
 * profil) : il la pose à côté de ce bouton.
 */
export function MoodPeekTarget({
  authorId,
  emoji,
  name,
  size,
  outerRadius,
  inset = 0,
  outOfTabOrder = false,
}: {
  readonly authorId: string;
  readonly emoji: string;
  readonly name: string | undefined;
  readonly size: number;
  /** Le rayon que peint le cadre de cet avatar : la cible suit la pastille qu'il écarte (#20532). */
  readonly outerRadius?: number | undefined;
  /** L'écart entre l'avatar et la boîte qui porte la cible, quand un hôte la
   * pose lui-même (le liseré du profil). */
  readonly inset?: number;
  readonly outOfTabOrder?: boolean;
}) {
  const hosted = useMoodPeekHosted();
  if (!hosted) return null;
  const { side, overhang } = moodBadgeBox(size, outerRadius);
  const target = Math.max(MOOD_PEEK_TARGET, side);
  const edge = inset - overhang - (target - side) / 2;
  return (
    <button
      type="button"
      data-mood-peek={authorId}
      {...(outOfTabOrder ? { tabIndex: -1 } : {})}
      aria-haspopup="dialog"
      aria-label={translate(currentInterfaceLanguage(), 'mood.peek.title', { name: name ?? '' })}
      className="pointer-events-auto absolute cursor-pointer rounded-chip border-0 bg-transparent p-0 focus-visible:outline-2 focus-visible:outline-offset-[-10px]"
      style={{ width: target, height: target, right: edge, bottom: edge, outlineColor: 'var(--color-ios-brand)' }}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        peekMood({ authorId, emoji, ...(name === undefined ? {} : { name }) });
      }}
    />
  );
}

/** Le temps que met le point sortant à diminuer (`presence-dot-shrink`, `avatar.css`). */
const PRESENCE_LEAVE_MS = 220;

type ShownDot = { readonly state: string; readonly color: string };

/**
 * **LE POINT DE PRÉSENCE CHANGE EN SE MONTRANT** (#9047) — miroir de
 * `MeeshyAvatar` (iOS). Le point sortant DIMINUE ; l'entrant apparaît en
 * REBONDISSANT, et l'indigo « ici » pulse en arrivant (une onde qui part de
 * lui). Au premier rendu, rien ne bouge : une liste ne sautille pas. CSS sur
 * `transform`/`opacity` seulement.
 */
function PresenceDot({
  state,
  motion,
  color,
  size,
  offset,
  rim,
}: {
  readonly rim: number;
  readonly state: string | undefined;
  readonly motion: HereMotion;
  readonly color: string;
  readonly size: number;
  readonly offset: number;
}) {
  const shown = useRef<ShownDot | null>(null);
  const settled = useRef(false);
  const rendered = useRef(state);
  const changed = useRef(false);
  const [leaving, setLeaving] = useState<ShownDot | null>(null);
  if (rendered.current !== state) {
    rendered.current = state;
    changed.current = true;
  }

  useEffect(() => {
    const before = shown.current;
    shown.current = state === undefined ? null : { state, color };
    if (!settled.current) {
      settled.current = true;
      return undefined;
    }
    if (before === null || before.state === state) return undefined;
    setLeaving(before);
    const timer = setTimeout(() => setLeaving(null), PRESENCE_LEAVE_MS);
    return () => clearTimeout(timer);
  }, [state, color]);

  const box: CSSProperties = { width: size, height: size, left: offset, top: offset, boxShadow: `0 0 0 ${rim}px var(--ios-surface)` };
  const enters = changed.current ? ' presence-dot-enter' : '';
  const active = state === 'here' && motion === 'active';
  const focused = state === 'here' && motion === 'focused';
  return (
    <>
      {leaving === null ? null : (
        <span
          data-presence-leaving={leaving.state}
          className="presence-dot presence-dot-leave absolute rounded-chip"
          style={{ ...box, backgroundColor: leaving.color }}
          aria-hidden
        />
      )}
      {state === undefined ? null : (
        <span
          key={state}
          data-presence={state}
          data-presence-active={active ? 'true' : undefined}
          className={`presence-dot absolute rounded-chip${enters}${state === 'here' ? ' presence-dot-here' : ''}${active ? ' presence-dot-active' : ''}${focused ? ' presence-dot-focused' : ''}`}
          style={{ ...box, backgroundColor: color, color }}
          aria-hidden
        />
      )}
    </>
  );
}

/**
 * **L'ÉCHELLE UNIQUE DU POINT ET DU MOOD** (#9065) — ici au repos : onde douce,
 * respiration habituelle ; actif : onde vive, respiration ample ; en plein
 * écran : onde imperceptible, pulse à peine. Le plein écran prime.
 */
type HereMotion = 'rest' | 'active' | 'focused';
type MoodOutline = 'here' | 'online';

const MOOD_MOTION_CLASS: Readonly<Record<HereMotion, string>> = {
  rest: 'mood-breathe',
  active: 'mood-stir',
  focused: 'mood-hush',
};

const moodOutlineStyle = (outline: MoodOutline | undefined, size: number): CSSProperties | undefined =>
  outline === undefined
    ? undefined
    : ({
        '--mood-outline': outline === 'here' ? PRESENCE_HERE_HEX : PRESENCE_HEX[presenceTone('online')],
        '--mood-outline-width': `${Math.max(1, Math.round(size * 0.07) / 2)}px`,
      } as CSSProperties);

/**
 * **LE MOOD ARRIVE ET PART COMME LE POINT** (#9065) — même mécanique que
 * `PresenceDot` (#9047), le mood au milieu. Arriver ici : le badge rebondit et
 * porte l'onde indigo. Partir : le badge indigo se rétracte, puis revient en
 * rebondissant cerné de vert (ou sans contour). Au premier rendu, rien ne
 * bouge. L'enveloppe porte l'arrivée et le départ, le badge sa respiration.
 */
function MoodBadge({
  mood,
  postId,
  here,
  motion,
  outline,
  size,
  outerRadius,
  still,
}: {
  readonly mood: string;
  readonly postId: string | undefined;
  readonly here: boolean;
  readonly motion: HereMotion;
  readonly outline: MoodOutline | undefined;
  readonly size: number;
  readonly outerRadius: number | undefined;
  readonly still: boolean;
}) {
  const impressionRef = useImpressionRef(postId, 'status', 'mood_avatar');
  const wasHere = useRef(here);
  const settled = useRef(false);
  const rendered = useRef(here);
  const changed = useRef(false);
  const [leaving, setLeaving] = useState(false);
  if (rendered.current !== here) {
    rendered.current = here;
    changed.current = true;
  }

  useEffect(() => {
    const before = wasHere.current;
    wasHere.current = here;
    if (!settled.current) {
      settled.current = true;
      return undefined;
    }
    if (!before || here || still) return undefined;
    setLeaving(true);
    const timer = setTimeout(() => setLeaving(false), PRESENCE_LEAVE_MS);
    return () => clearTimeout(timer);
  }, [here, still]);

  const { side, overhang, rim } = moodBadgeBox(size, outerRadius);
  const box: CSSProperties = { width: side, height: side, right: -overhang, bottom: -overhang };
  const face = (motionClass: string, glyphOutline: MoodOutline | undefined) => (
    <span
      className={`grid size-full place-items-center rounded-chip ${motionClass}`}
      style={{
        fontSize: Math.max(10, Math.round(side * AVATAR_ADORNMENT_LAW.mood.glyphRatio)),
        background: 'var(--color-ios-surface)',
        boxShadow: `0 0 0 ${rim}px var(--color-ios-surface)`,
      }}
    >
      <span data-mood-glyph="" data-drawn-glyph={mood} data-mood-outline={glyphOutline} style={moodOutlineStyle(glyphOutline, size)} />
    </span>
  );
  const enters = still || !changed.current ? '' : here ? ' mood-enter mood-arrive' : ' mood-enter';
  return (
    <>
      {leaving ? (
        <span data-mood-leaving="here" className="mood-leave pointer-events-none absolute rounded-chip" style={box} aria-hidden>
          {face('', 'here')}
        </span>
      ) : null}
      <span
        key={here ? 'here' : 'there'}
        ref={impressionRef}
        data-mood={mood}
        data-mood-focused={motion === 'focused' ? 'true' : undefined}
        className={`pointer-events-none absolute rounded-chip${enters}`}
        style={{ ...box, '--mood-arrive': PRESENCE_HERE_HEX } as CSSProperties}
        aria-hidden
      >
        {face(still ? '' : MOOD_MOTION_CLASS[motion], outline)}
      </span>
    </>
  );
}
