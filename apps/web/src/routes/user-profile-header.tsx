import { memo, useMemo, type ReactNode } from 'react';
import { entityBannerAvatarOverlap, entityBannerBox } from '@/lib/view/entity-banner';

import { MeeshyProgressRing } from '@/components/kit/meeshy-progress-ring';
import { MembershipLine } from './profile-membership-line';
import { Avatar, MoodPeekTarget } from '@/components/avatar';
import { ringBoxSize, ringDecorSpill } from '@/components/avatar-ring';
import { Glyph, GlyphSvg } from '@/components/glyph';
import {   SECTION_CARD_STYLE } from '@/components/grouped-section';
import { DISCOVER_GLYPHS } from '@/components/glyphs-discover';
import { PROFILE_GLYPHS } from '@/components/glyphs-profile';
import { bannerPaint, ProfileBannerDesign, ProfileBannerFrame, useScheme } from '@/components/profile-banner-design';
import { AvatarMenuTrigger } from '@/components/avatar-menu';
import { ProfileImageButton, useProfileImageViewer } from '@/components/profile-image-viewer';
import { attachmentSrc } from '@/lib/api/media-url';
import type { PublicProfile } from '@/lib/api/public-profile';
import { translate, type InterfaceCatalogKey } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import { useDecorDesigns } from '@/lib/profile-decor/use-decor-designs';
import { useListeningBand } from '@/lib/now-playing/listening-band';
import type { AuthorStoryRing } from '@/lib/view/author-story-ring';
import type { AvatarMenuEntry } from '@/lib/view/avatar-menu';
import { resolveProfileHeroAvatarGestures } from '@/lib/view/profile-hero-avatar-gestures';
import { usePersonAvatarSignals } from '@/lib/view/use-person-avatar-signals';
import type { ProfilePresenceLine } from '@/lib/profile/presence-line';
import type { ProfileActionKind, ProfileRelation } from '@/lib/profile/relation';
import { initialsOf } from '@/lib/view/conversation';
import { BRAND, BRAND_FILL, BRAND_INK, FOCUS, INK, INK_2 } from './user-profile-style';

/**
 * **L'IDENTITÉ DU PROFIL PUBLIC** (#7152) — extrait de `user-profile-sections.tsx`, qui
 * atteignait 748 lignes. L'extraction s'est faite par RESPONSABILITÉ, jamais
 * par tranche, et elle PRÉCÈDE l'ajout : ajouter à un fichier déjà en route
 * vers le plafond est ce que le budget du dépôt interdit.
 *
 * Bannière, avatar, nom, gestes — et bientôt leur repli au défilement.
 */

// ------------------------------------------------------------------ l'identité

/**
 * LA BANNIÈRE, L'AVATAR CHEVAUCHANT, LE NOM, LE PSEUDO — `bigCollapsibleHeader`
 * (`UserProfileSheet+Header.swift:24-151`). Sans image, iOS peint un DÉGRADÉ DE
 * L'ACCENT (`defaultBannerGradient`, `:78-112`) : la fiche d'un compte sans
 * bannière reste une fiche, pas un rectangle vide.
 *
 * **LA PRÉSENCE D'UN AMI** (#9063, `+Header.swift:139-143`) : la pastille sur
 * l'avatar, et après le pseudo « · En ligne » ou « · Vu il y a X ». Elle vient
 * de `profilePresenceLine`, donc de ce que la passerelle a SERVI — la loi du
 * 2026-08-25 la réserve aux amis acceptés et respecte les réglages de la
 * personne ; `null` ne peint rien. La ligne est à l'encre SECONDAIRE, écart
 * assumé avec iOS qui la teinte : le vert et l'orange de la pastille tombent
 * sous AA en texte sur fond de carte, et la pastille porte déjà la couleur.
 *
 * **LA BANNIÈRE ET LA PHOTO S'OUVRENT EN PLEIN ÉCRAN** (#10092, miroir iOS) —
 * la visionneuse existante, chargée au toucher seulement. Sans image (dégradé,
 * initiales), il n'y a rien à ouvrir : aucun bouton.
 *
 * **LE JEU SE POSE SUR LA BANNIÈRE** (#10092, #10231) — `game` est l'emplacement
 * du niveau et du rang (`GameBannerVisitorSlot` / `GameBannerOwnSlot`) : le
 * niveau et ses points au début, le rang à la fin.
 */
export const ProfileHero = memo(function ProfileHero({
  profile,
  name,
  accent,
  presence,
  mood,
  game,
  relationPill = null,
  storyRing,
  canWrite = false,
  isMuted = false,
  isDirect = false,
  onWrite,
}: {
  readonly profile: PublicProfile;
  readonly name: string;
  readonly accent: string;
  readonly presence: ProfilePresenceLine | null;
  /** L'humeur du moment, telle que le corpus servi la porte (#10528) —
   * `useProfileController`. Absente : aucune pastille. */
  readonly mood?: string | undefined;
  readonly game?: ReactNode;
  readonly relationPill?: ReactNode;
  /** L'anneau de story de la personne (#24836) : lu en cache, jamais demandé. */
  readonly storyRing?: AuthorStoryRing | undefined;
  /** Le lecteur peut lui écrire depuis cette fiche. */
  readonly canWrite?: boolean;
  /** Identité grisée (fiche bloquée) : aucun toucher, aucun menu. */
  readonly isMuted?: boolean;
  /** Depuis la conversation directe avec elle, « écrire » se tait. */
  readonly isDirect?: boolean;
  /** Porte « écrire » de l'hôte de la fiche. */
  readonly onWrite?: (() => void) | undefined;
}) {
  const images = useMemo(() => ({ avatar: profile.avatar, banner: profile.banner }), [profile.avatar, profile.banner]);
  const { open, viewer } = useProfileImageViewer({ ownerId: profile.id, images });
  /* LE TOUCHER ET L'APPUI LONG DE L'AVATAR (#24836) — une loi pure, exécutée
     ici : story non vue, sinon photo ; appui long sans « Voir le profil ». */
  const gestures = resolveProfileHeroAvatarGestures({
    hasPhoto: profile.avatar !== null,
    storyRing,
    isMuted,
    canWrite,
    isDirect,
  });
  const menuEntries: readonly AvatarMenuEntry[] = gestures.menu.flatMap(
    (gesture): readonly AvatarMenuEntry[] =>
      gesture === 'story' && storyRing !== undefined && storyRing.entryStoryId !== ''
        ? [{ kind: 'story', post: storyRing.entryStoryId }]
        : gesture === 'story'
          ? []
          : [{ kind: gesture }],
  );
  /* LE DÉCOR D'UN AUTRE (#10632) — servi avec son profil ; absent (ancien serveur) = le rendu d'avant, à l'octet. */
  const designs = useDecorDesigns(profile.decor);
  const scheme = useScheme();
  /* CE QU'IL ÉCOUTE OU REGARDE (#16729) — au détail que son cercle ouvre, tel que servi. */
  const listening = useListeningBand(profile.id, currentInterfaceLanguage());
  /* SON CERCLE ET SA BATTERIE (#25388) — l'humeur, elle, vient du corpus que la fiche a déjà résolu. */
  const wears = usePersonAvatarSignals(profile.id, { mood: false });
  const ringExtra = designs.ring === null ? 0 : (ringBoxSize(90) - 90) / 2;
  /* Le film d'un cadre illustré déborde au-dessus sur la bannière, et le nom passe dessous (#15157). */
  const decorSpill = ringDecorSpill(designs.ring, ringBoxSize(90));
  const avatar = (
    <Avatar
      {...wears}
      initials={initialsOf(name)}
      color={accent}
      size={90}
      name={name}
      {...(profile.avatar === null ? {} : { src: profile.avatar })}
      {...(presence === null ? {} : { presence: presence.status })}
      {...(mood === undefined ? {} : { mood })}
      {...(listening === undefined ? {} : { listening })}
      {...(designs.ring === null ? {} : { ring: designs.ring, ringOutset: true, ringRoom: decorSpill })}
      /* Story non vue : l'avatar mène à la story, par la loi partagée. */
      {...(gestures.tap === 'story' && storyRing !== undefined ? { profileUsername: profile.username, storyRing } : {})}
    />
  );
  const heroAvatar =
    gestures.tap === 'photo' ? (
      <ProfileImageButton kind="avatar" onOpen={open} className="rounded-chip">
        {avatar}
      </ProfileImageButton>
    ) : (
      avatar
    );
  const heroAvatarWithMenu =
    menuEntries.length === 0 ? (
      heroAvatar
    ) : (
      <AvatarMenuTrigger
        entries={menuEntries}
        name={name}
        onOpenPhoto={() => open('avatar', null)}
        {...(onWrite === undefined ? {} : { onWrite })}
      >
        {heroAvatar}
      </AvatarMenuTrigger>
    );
  const paint = bannerPaint({ image: profile.banner, design: designs.banner });
  return (
    <section data-user-hero aria-label={name} className="grid justify-items-center">
      <div data-user-banner className="relative w-full overflow-hidden rounded-card" style={entityBannerBox('card')}>
        {paint.kind === 'design' ? (
          <ProfileBannerDesign design={paint.design} accent={accent} scheme={scheme} />
        ) : paint.kind === 'plain' ? (
          <span
            aria-hidden="true"
            className="block size-full"
            style={{ background: `linear-gradient(135deg, color-mix(in srgb, ${accent} 42%, transparent), color-mix(in srgb, ${accent} 12%, transparent))` }}
          />
        ) : (
          <ProfileImageButton kind="banner" onOpen={open} className="size-full">
            <img src={attachmentSrc(paint.image)} alt="" className="block size-full object-cover" />
          </ProfileImageButton>
        )}
        <ProfileBannerFrame frame={designs.bannerFrame} />
        {game}
      </div>
      <span className="relative block rounded-chip" style={{ marginTop: -entityBannerAvatarOverlap(90) - ringExtra, marginBottom: decorSpill, padding: 4, backgroundColor: 'var(--color-ios-surface)' }}>
        {/* LE CONTOUR AUTOUR, CE QU'IL PORTE PAR-DESSUS (#25388) : `ringOutset` pose présence, humeur et cercle au-dessus
            des films du cadre — enveloppé ici, le film de devant les recouvrait. */}
        {heroAvatarWithMenu}
        {/* L'HUMEUR SE TOUCHE (#10528) — sa cible est posée ICI, à côté du
            bouton de la photo : un bouton dans un bouton n'est pas du HTML
            valide. `inset` = le liseré de 4 px qui entoure l'avatar. */}
        {mood === undefined || mood === '' ? null : <MoodPeekTarget authorId={profile.id} emoji={mood} name={name} size={90} inset={4 + ringExtra} />}
      </span>
      <div className="grid max-w-full justify-items-center gap-0.5 pt-2 text-center">
        <p className="max-w-full break-words text-screen font-bold" style={{ color: INK }}>
          {name}
        </p>
        {/* LE PSEUDO EST TEINTÉ PAR LA MARQUE, PAS PAR L'ACCENT — et c'est un
            écart ASSUMÉ avec iOS (`+Header.swift:134-137`). L'accent est
            DÉRIVÉ de l'identifiant (`authorAccentColor`) : il prend n'importe
            quelle teinte, et il en existe qui tombent sous AA sur fond de
            carte (mesuré : 4,22 en sombre). Un texte que le lecteur ne lit pas
            n'est pas une identité, c'est un défaut. L'accent reste peint là où
            il ne porte aucun texte — le dégradé de bannière et l'avatar. */}
        <p className="text-body font-medium">
          <span className={BRAND_INK}>{`@${profile.username}`}</span>
          {presence?.label == null ? null : (
            <span style={{ color: INK_2 }}>
              <span aria-hidden="true">{' · '}</span>
              <span data-user-presence={presence.status}>{presence.label}</span>
            </span>
          )}
        </p>
        {relationPill === null ? null : (
          <span data-profile-relation-pill="" className="pt-1.5">
            {relationPill}
          </span>
        )}
        <MembershipLine language={currentInterfaceLanguage()} createdAt={profile.createdAt} now={new Date()} className="text-center" />
        {profile.bio === null ? null : (
          <p className="max-w-prose whitespace-pre-wrap pt-1.5 text-body" style={{ color: INK }}>
            {profile.bio}
          </p>
        )}
      </div>
      {viewer}
    </section>
  );
});

// ----------------------------------------------------------- l'action relationnelle

type ActionTone = 'brand' | 'success' | 'muted' | 'danger' | 'warning';

const ACTIONS = {
  add: { aria: 'discover.connection.addLabel', tone: 'brand' },
  accept: { aria: 'discover.connection.acceptLabel', tone: 'success' },
  reject: { aria: 'discover.connection.rejectLabel', tone: 'muted' },
  cancel: { aria: 'discover.connection.cancelLabel', tone: 'muted' },
  write: { aria: 'userProfile.action.writeLabel', tone: 'brand' },
  block: { aria: 'userProfile.action.blockLabel', tone: 'danger' },
  unblock: { aria: 'discover.blocked.unblockLabel', tone: 'warning' },
  report: { aria: 'report.action', tone: 'danger' },
} as const satisfies Readonly<Record<ProfileActionKind, { readonly aria: InterfaceCatalogKey; readonly tone: ActionTone }>>;

/**
 * LE TEXTE DU BOUTON, EN DEUX TABLES parce qu'il y a DEUX FORMES de clé — l'une
 * prend le nom de la personne, l'autre non, et `translate` le VÉRIFIE au type.
 *
 * Aucune des deux ne porte de clé qu'on n'affiche pas : la table d'avant en
 * gardait trois (« Contact », « Bloqué », « En attente » pour accepter, refuser
 * et annuler) que le rendu écrasait. Ces mots nomment des ÉTATS, pas des
 * gestes — les laisser dans une table de libellés de BOUTON était un piège pour
 * la prochaine main, qui les aurait crus servis.
 */
const PLAIN_LABEL = {
  add: 'discover.connection.add',
  write: 'userProfile.action.write',
  block: 'userProfile.action.block',
  unblock: 'discover.blocked.unblock',
  report: 'report.action',
} as const satisfies Readonly<Record<'add' | 'write' | 'block' | 'unblock' | 'report', InterfaceCatalogKey>>;

/* Accepter, refuser et annuler s'écrivent d'un verbe (#24048) : la fiche porte déjà le nom, que le nom
   accessible du bouton garde (`ACTIONS[kind].aria`). Les mots sont ceux, déjà traduits, d'un appel. */
const SHORT_LABEL = {
  accept: 'call.accept',
  reject: 'call.decline',
  cancel: 'common.cancel',
} as const satisfies Readonly<Record<'accept' | 'reject' | 'cancel', InterfaceCatalogKey>>;

const TONE_COLOR: Readonly<Record<ActionTone, string>> = {
  brand: BRAND,
  success: 'var(--color-success)',
  muted: INK_2,
  danger: 'var(--color-error)',
  warning: 'var(--color-warning)',
};

const ACTION_GLYPH: Readonly<Record<ProfileActionKind, ReactNode>> = {
  add: <GlyphSvg glyph={DISCOVER_GLYPHS.userPlus} size={14} />,
  accept: <Glyph name="check" size={14} />,
  reject: <Glyph name="x" size={14} />,
  cancel: <Glyph name="x" size={14} />,
  write: <GlyphSvg glyph={PROFILE_GLYPHS.envelopeSimple} size={14} />,
  block: <GlyphSvg glyph={DISCOVER_GLYPHS.handPalm} size={14} />,
  unblock: <GlyphSvg glyph={DISCOVER_GLYPHS.handPalm} size={14} />,
  report: <Glyph name="warningCircle" size={14} />,
};

/**
 * Le VERBE court du bouton : iOS peint une phrase (« Demande de connexion »),
 * la v3.1 garde les libellés déjà traduits de « Découvrir » — même mot, même
 * icône, même couleur de contexte sur les deux surfaces (dimension 6).
 */
export const actionText = (language: InterfaceLanguage, kind: ProfileActionKind): string =>
  translate(language, kind === 'accept' || kind === 'reject' || kind === 'cancel' ? SHORT_LABEL[kind] : PLAIN_LABEL[kind]);

/**
 * **L'ENCRE DE MARQUE NE SE PEINT PAS AVEC `--color-ios-brand`** (revue #7083),
 * et le lot le savait pour les boutons PLEINS sans l'appliquer aux AUTRES :
 * `--color-ios-brand` vaut `--ios-indigo-500`, et sur la teinte à 12 % d'un
 * bouton de CONTOUR il rendait **3,84 en clair / 4,06 en sombre** pour
 * « Écrire » — le geste que l'audience de cet écran vient chercher — et 4,47 /
 * 4,45 pour « Charger plus ». Tous sous AA, dans les DEUX schémas.
 *
 * `BRAND_INK` est la seule encre de marque MESURÉE lisible (le `@pseudo` la
 * porte déjà, 6,67) : une classe, parce qu'elle BASCULE avec le schéma — et
 * une classe ne gagne contre un `style` inline que si celui-ci ne pose pas
 * `color`. D'où le choix : la teinte de marque passe par la CLASSE, les autres
 * tons (succès, danger, avertissement) restent inline.
 */
const brandInkOf = (kind: ProfileActionKind, filled: boolean): boolean => !filled && ACTIONS[kind].tone === 'brand';

export function ActionButton({
  language,
  kind,
  name,
  disabled,
  onAction,
  isPending = false,
}: {
  readonly language: InterfaceLanguage;
  readonly kind: ProfileActionKind;
  readonly name: string;
  readonly disabled: boolean;
  readonly onAction: (kind: ProfileActionKind) => void;
  readonly isPending?: boolean;
}) {
  const tone = TONE_COLOR[ACTIONS[kind].tone];
  const filled = kind === 'add' || kind === 'accept';
  const brandInk = brandInkOf(kind, filled);
  return (
    <button
      type="button"
      data-profile-action={kind}
      disabled={disabled}
      aria-busy={isPending ? true : undefined}
      data-pending={isPending ? '' : undefined}
      aria-label={translate(language, ACTIONS[kind].aria, { name })}
      onClick={() => onAction(kind)}
      className={`btn-press flex w-full items-center justify-center gap-2 rounded-card px-4 text-body font-semibold ${isPending ? '' : 'disabled:opacity-45'} ${FOCUS} ${brandInk ? BRAND_INK : ''}`}
      style={{
        minHeight: 48,
        outlineColor: tone,
        /* BLANC, jamais la surface : un bouton PLEIN se lit sur sa teinte,
           et `--color-ios-surface` suit le schéma — en sombre il tombait à
           4,45 contre l'indigo de marque (mesuré). Même choix que la pastille
           de « Découvrir » (`discover-parts.tsx`, `text-white`). */
        ...(filled ? { color: 'var(--color-ios-on-brand)' } : brandInk ? {} : { color: tone }),
        backgroundColor: filled ? (ACTIONS[kind].tone === 'brand' ? BRAND_FILL : tone) : `color-mix(in srgb, ${tone} 12%, transparent)`,
      }}
    >
      <span aria-hidden="true" className="grid place-items-center">
        {isPending ? <MeeshyProgressRing progress={null} label={null} diameter={14} tint={{ solid: 'currentColor' }} /> : ACTION_GLYPH[kind]}
      </span>
      {actionText(language, kind)}
    </button>
  );
}

const CONTEXT_KEY = {
  pendingReceived: { seen: 'friends.section.toAnswer', said: 'userProfile.context.received' },
  pendingSent: { seen: 'discover.announce.sent', said: 'userProfile.context.sent' },
} as const satisfies Partial<Readonly<Record<ProfileRelation['kind'], { readonly seen: InterfaceCatalogKey; readonly said: InterfaceCatalogKey }>>>;

export function ContextBanner({ language, relation, name }: { readonly language: InterfaceLanguage; readonly relation: ProfileRelation; readonly name: string }) {
  if (relation.kind !== 'pendingReceived' && relation.kind !== 'pendingSent') return null;
  const key = CONTEXT_KEY[relation.kind];
  return (
    <p data-profile-context className="flex items-start gap-2 rounded-card px-3.5 py-3 text-caption" style={{ ...SECTION_CARD_STYLE, color: INK_2 }}>
      <span aria-hidden="true" className="pt-0.5" style={{ color: BRAND }}>
        <GlyphSvg glyph={PROFILE_GLYPHS.userPlus} size={14} />
      </span>
      <span aria-hidden="true">{translate(language, key.seen)}</span>
      <span className="sr-only">{translate(language, key.said, { name })}</span>
    </p>
  );
}

/**
 * **LES GESTES RELATIONNELS** — `actionButtons` (`+DetailsTab.swift:139-216`),
 * précédés de la bannière de contexte qui répond « connexion de quoi ? » quand
 * la notification d'origine a disparu (`:218-220`).
 *
 * **Elle n'est PAS rendue sur son propre profil** (`+DetailsTab.swift:23`), et
 * **un lecteur sans session y voit une INVITATION à se connecter**, jamais un
 * bouton désactivé : un contrôle inerte est un contrôle qui ment.
 *
 * **L'identifiant de la demande arrive AVEC l'identité** (#7122,
 * `relationRequestId`) : les gestes d'une relation en attente sont armés au
 * premier rendu, il n'y a plus de panier en vol ni d'état « en attente de sa
 * ligne ». S'il manquait tout de même, `actionsFor` n'offre pas les gestes qui
 * l'exigent — un bouton qui n'aurait rien à envoyer mentirait de la même façon.
 */
