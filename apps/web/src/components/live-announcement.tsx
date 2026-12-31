import '@/styles/kit-motion.css';
import '@/styles/live-announcement.css';
import { useMemo, type Ref } from 'react';
import { createPortal } from 'react-dom';

import { useLayerPresence } from '@/lib/view/layer-presence';
import { useCoveringModalCarrier } from '@/lib/view/top-modal-host';
import type { AnnouncementTone } from '@/lib/view/use-live-announcer';

/**
 * **L'ISSUE D'UN GESTE SE VOIT** (revue #7083, défaut majeur 3) — la région
 * `role="status"` d'un écran n'est pas qu'un canal pour lecteurs d'écran :
 * c'est la seule surface qui dit si le geste a ABOUTI.
 *
 * **LE DÉFAUT, MESURÉ.** `/u/` et `/discover` partageaient les MÊMES clés
 * d'annonce et le MÊME hook, et rendaient deux produits : « Découvrir »
 * peignait une pastille dès que la région portait un texte
 * (`169 × 41`), `/u/` la laissait en `sr-only` INCONDITIONNELLEMENT
 * (`1 × 1`, `clip: inset(50%)`). Conséquence la plus lourde : un ÉCHEC était
 * totalement MUET pour un utilisateur voyant — `performSendRequest` refusé
 * défaisait l'état optimiste, le bouton revenait à « Ajouter », et rien ne
 * disait pourquoi. Écart de dimension 6 (même geste, même mot sur les deux
 * surfaces) doublé d'un trou de dimension 8.
 *
 * **POURQUOI UN COMPOSANT ET PAS UNE TROISIÈME RECOPIE.** La pastille était
 * déjà écrite deux fois ; c'est le motif que les 40 surfaces restantes vont
 * copier. Une classe recopiée diverge au premier réglage de l'une des copies —
 * le dépôt l'a déjà payé sur les encres de section et sur les trois familles
 * de résolveurs du Prisme.
 *
 * **ELLE ANNONCE, ELLE NE PREND AUCUN GESTE** (`pointer-events-none`) : un
 * geste refusé reste rejouable EN PLACE — le bouton d'action est revenu à son
 * libellé d'avant, et c'est LUI le « Réessayer ». Un second contrôle pour le
 * même geste serait précisément le doublon que D-11 interdit.
 *
 * **ELLE EST POSÉE `absolute`** : son hôte doit donc être `relative`. Au repos
 * (texte vide) elle retombe en `sr-only` — jamais une bande vide qui mangerait
 * le bas de l'écran.
 *
 * **ELLE CONFIRME UN GESTE, DONC ELLE REBONDIT** (`FeedbackToastView.swift:97-133`) :
 * elle entre en grandissant depuis son bas sur le ressort `morph` du kit, et part
 * en fondu, restée montée le temps de sa sortie (`useLayerPresence`).
 */

/**
 * Le point d'accroche des gates, en table FERMÉE : `check-discover.mjs` et
 * `check-profile.mjs` interrogent chacun le sien. Une table plutôt qu'une
 * chaîne libre parce qu'un attribut `data-*` calculé se poserait par une
 * assertion de type — et qu'une faute de frappe y rendrait un gate vert sur
 * une région qu'il ne trouve plus.
 */
const MARKERS = {
  discover: { 'data-discover-announce': '' },
  profile: { 'data-profile-announce': '' },
  profilePeek: { 'data-profile-peek-announce': '' },
  invite: { 'data-invite-announce': '' },
  /* « Mes stories » (#6149) — l'issue d'une suppression : réussie, ou refusée
     et la rangée revenue. */
  myStories: { 'data-my-stories-announce': '' },
  /* « Mes sons » (#9848) — l'issue d'un retrait : réussi, ou refusé et la
     rangée revenue à sa place. */
  mySounds: { 'data-my-sounds-announce': '' },
  /* La liste des conversations — l'issue d'un geste de rangée (épingler,
     sourdine, archiver, lu) : confirmé à l'oreille, ou refusé et la rangée
     revenue à sa place. */
  conversationRows: { 'data-conversation-rows-announce': '' },
  /* Les publications d'une communauté (#6379) — l'issue d'un geste posé sur
     une carte de l'onglet Publications du détail. */
  communityPosts: { 'data-community-posts-announce': '' },
  /* Les membres d'une communauté (#21932) — une demande acceptée ou retirée,
     le bilan d'une invitation partie de l'en-tête. */
  communityMembers: { 'data-community-members-announce': '' },
  /* Le détail d'une communauté (#21932) — le bilan d'une invitation ou d'un
     ajout de conversation, à l'encre d'erreur quand il est refusé. */
  communityDetail: { 'data-community-detail-announce': '' },
  /* Le fil et ses écrans frères (détail, réels, hashtag, enregistrements) —
     l'issue d'un geste posé sur une publication. */
  feed: { 'data-feed-announce': '' },
  /* « Mes amis » (#21589) — « Écrire » qui n'a pas pu ouvrir la conversation. */
  myFriends: { 'data-my-friends-announce': '' },
  notifications: { 'data-notifications-announce': '' },
  comments: { 'data-comments-announce': '' },
  settings: { 'data-settings-notice': '' },
  sessions: { 'data-sessions-announce': '' },
  e2eeDevices: { 'data-e2ee-devices-announce': '' },
  links: { 'data-links-announcement': '' },
  admin: { 'data-admin-announcement': '' },
  /* L'issue d'un geste qui a fermé son écran (#21855), posée par la coquille sur l'écran d'arrivée. */
  departure: { 'data-departure-announce': '' },
} as const;

export type AnnouncementMarker = keyof typeof MARKERS;

export type Announcement = { readonly text: string; readonly tone: AnnouncementTone };

export const SILENT: Announcement = { text: '', tone: 'neutral' };

/** La sortie de la pastille : le fondu court du kit (`--motion-reduced-duration`), la pastille reste montée jusqu'au bout. */
const ANNOUNCE_EXIT_MS = 160;

const VISIBLE_CLASS =
  'live-announce pointer-events-none inset-x-0 z-20 mx-auto w-fit max-w-[calc(100%-2rem)] rounded-chip px-4 py-2.5 text-center text-caption font-semibold';

/**
 * **L'ENCRE DIT LA NATURE : un refus ne se lit pas comme une réussite** — et
 * ELLE-MÊME doit rester lisible dans les DEUX schémas (revue-correction de
 * #6149, défaut majeur 1, issue #7859).
 *
 * `#fff` codé en dur ici tenait AA en CLAIR (`--color-danger` `#c81e1e`,
 * blanc à 5,74:1) mais PAS en SOMBRE : `--color-danger` y vaut `#f87171`
 * (`--ios-error`, `packages/design-tokens/ios.css`), sur lequel
 * du blanc ne contraste qu'à **2,77:1** — sous le 4,5:1 qu'exige
 * `text-caption font-semibold` (WCAG 1.4.3, texte normal). Chaque échec
 * qu'affiche cette pastille (profil, découvrir, invitation, et désormais
 * « Mes stories ») était donc illisible pour un contraste réduit en sombre.
 *
 * `--color-on-status` PORTE DÉJÀ cette loi ailleurs dans le dépôt
 * (`share-link-detail-parts.tsx`, une puce pleine `--color-success`) : blanc
 * en clair, `--color-bg` (quasi noir) en sombre — un jeton par schéma,
 * jamais une constante unique, parce qu'aucune encre fixe ne peut tenir AA
 * sur les DEUX rouges (`#c81e1e` en clair, `#f87171` en sombre). Mesuré ici : 5,74:1 en clair, 7,19:1 en
 * sombre — les deux dérivés de jetons déjà générés (D-4), sans valeur
 * nouvelle écrite à la main. */
const TONE_STYLE: Readonly<Record<AnnouncementTone, { readonly color: string; readonly backgroundColor: string }>> = {
  neutral: { color: 'var(--color-ios-card)', backgroundColor: 'var(--color-ios-ink)' },
  error: { color: 'var(--color-on-status)', backgroundColor: 'var(--color-error)' },
};

const DEFAULT_BOTTOM = 'calc(env(safe-area-inset-bottom, 0px) + 20px)';

type LiveAnnouncementProps = {
  readonly text: string;
  readonly tone: AnnouncementTone;
  readonly marker: AnnouncementMarker;
  readonly bottomOffset?: string;
  readonly quiet?: boolean;
  readonly anchoring?: 'absolute' | 'fixed';
};

/** Une fiche modale recouvre l'écran et le rend inerte : l'annonce passe dedans tant qu'elle est ouverte, et revient ensuite (#7858). */
export function LiveAnnouncement(props: LiveAnnouncementProps) {
  const { anchor, carrier } = useCoveringModalCarrier<HTMLParagraphElement & HTMLSpanElement>();
  if (carrier === null) return <Region {...props} place={anchor} />;
  return (
    <>
      <span ref={anchor} hidden />
      {createPortal(<Region {...props} anchoring="fixed" />, carrier)}
    </>
  );
}

function Region({
  text,
  tone,
  marker,
  bottomOffset = DEFAULT_BOTTOM,
  quiet = false,
  anchoring = 'absolute',
  place,
}: LiveAnnouncementProps & { readonly place?: Ref<HTMLParagraphElement> }) {
  const shown = useMemo(() => (text === '' ? null : { text, tone }), [text, tone]);
  const presence = useLayerPresence(shown, ANNOUNCE_EXIT_MS);
  const held = presence.value;
  if (held === null || quiet) {
    return (
      <p ref={place} role="status" aria-live="polite" {...MARKERS[marker]} className="sr-only">
        {quiet ? text : null}
      </p>
    );
  }
  return (
    <p
      ref={place}
      role="status"
      aria-live="polite"
      {...MARKERS[marker]}
      data-announce-tone={held.tone}
      {...(presence.leaving ? { 'data-leaving': '' } : {})}
      className={`${anchoring} ${VISIBLE_CLASS}`}
      style={{ bottom: bottomOffset, ...TONE_STYLE[held.tone] }}
    >
      {held.text}
    </p>
  );
}
