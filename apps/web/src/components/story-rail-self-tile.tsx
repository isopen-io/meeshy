import type { AvatarRingDesign } from '@meeshy/shared/types/avatar-ring-design';

import { Avatar } from '@/components/avatar';
import { Glyph } from '@/components/glyph';
import { MIN_TOUCH_TARGET, railCellWidth, railMoodBadge, railRingBox, railSideReserve, railStroke } from '@/components/rail-tile';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { initialsOf } from '@/lib/view/conversation';
import { decoratedSpill } from '@/components/avatar-ring';
import type { StoryRailSelfEntry } from '@/lib/view/story-rail-self';
import { Link } from '@/routes/route-table';

/**
 * **MA CELLULE DU RAIL, ET SES DEUX PORTES** (#6150) — directive porteur du
 * 2026-09-17 : « mettre le bouton (+) au dessus de gauche de l'avatar de
 * l'auteur pour créer une nouvelle story et (bulle pensant) en bas droite pour
 * créer un mood ou afficher le smiley animé du mood en cours comme sous iOS ».
 *
 * Géographie reprise TRAIT POUR TRAIT de `MyStoryButton`
 * (`apps/ios/Meeshy/Features/Stories/Views/StoryTrayView.swift`, qui a
 * remplacé `LentilleRailSelfEntryView` quand la liste a adopté le rail du
 * fil, #11033) : `.overlay(alignment: .bottomTrailing)` porte la pastille
 * d'humeur, `.overlay(alignment: .topLeading)` porte le badge de création, et
 * ce sont DEUX boutons distincts de l'avatar, dont le tap suit
 * `StoryTrayActionResolver.avatarTap(hasMyStory:hasAnyStory:)`. Le badge
 * bas-droit reste le MOOD (💭 / emoji), jamais un second plus. Miroir
 * Android : `StoryRingCell.kt` (le « + » et le badge d'humeur du compte).
 *
 * ## TROIS CONTRÔLES, TROIS ARBRES — jamais l'un DANS l'autre
 *
 * L'avatar (quand j'ai une story) ouvre le listing « Mes stories » (#6149) ;
 * le (+) ouvre le studio ; la pastille ouvre ma composition d'humeur. Les trois sont FRÈRES dans un
 * conteneur positionné, jamais imbriqués : un bouton dans un `<a>` produit un
 * arbre d'accessibilité invalide, et taper la pastille ouvrirait AUSSI le
 * listing. C'est exactement pourquoi iOS les monte en `ZStack` plutôt qu'en
 * `label:` du bouton principal.
 *
 * ## LE DÉBORD DES CIBLES EST DÉLIBÉRÉ
 *
 * Chaque pastille MESURE ~26 px et se TOUCHE sur 44 (dimension 5). Les deux
 * cibles sont centrées aux coins opposés d'un anneau de 94 : leurs centres sont
 * à 68 px l'un de l'autre sur chaque axe, donc deux carrés de 44 ne peuvent pas
 * se recouvrir — c'est ce qui rend chacune atteignable SEULE. La zone déborde
 * de la cellule d'environ 9 px : ma cellule est la PREMIÈRE du rail, dont le
 * `paddingInline` vaut 16, et le `gap` de 8 tient le reste.
 *
 * **Cette phrase était FAUSSE jusqu'au 2026-09-22 (#7449)** : la cible et le
 * disque étaient la MÊME boîte, `minWidth: 44` l'emportait sur `width: badge`,
 * et les deux pastilles étaient donc PEINTES à 44 px — mesuré au navigateur.
 * Elles sont désormais deux boîtes (`badgeTarget` / `disque`, voir plus bas),
 * et deux témoins mesurent ce qui est peint, pas seulement ce qui se touche.
 *
 * ## EN RTL, LA GÉOGRAPHIE SE MIROITE — et c'est le sens de la directive
 *
 * « haut-gauche » et « bas-droite » nomment un DÉBUT et une FIN de ligne, pas
 * deux bords physiques : en arabe, le (+) se pose en haut à DROITE et l'humeur
 * en bas à GAUCHE. Les deux pastilles sont donc posées en `inset-inline-start`
 * / `inset-inline-end`, jamais en `left` / `right` — la propriété logique EST
 * la décision, elle n'est pas une commodité d'écriture.
 */

/** La bulle de pensée, quand aucune humeur n'est posée — le MÊME glyphe que le
 * tray historique d'iOS, et pour la raison qu'il documente : « le "+" disait
 * "ajouter" sans dire quoi » (retour utilisateur 2026-08-21). Exportée pour que
 * les témoins mesurent la constante plutôt que de la recopier. */
export const MOOD_BADGE_PLACEHOLDER = '\u{1F4AD}';

/**
 * Le diamètre des deux pastilles : celui que la LOI DES ORNEMENTS donne à l'humeur d'un avatar de cette taille
 * (`railMoodBadge`, #22621) — jamais une cote propre au rail. Le (+) est son jumeau.
 */
export const selfBadgeDiameter = (size: number): number => railMoodBadge(size).side;

/**
 * La respiration du glyphe d'humeur, trame de `MeeshyMoodBadge`
 * (`packages/MeeshySDK/Sources/MeeshyUI/Primitives/MoodBadge.swift`) : repos
 * 1.0 → 1.18, puis LA PASTILLE SE POSE. Le ressort d'iOS tournait sans fin et
 * l'audit de chauffe du 2026-08-26 l'a borné à ~8 s ; on porte la borne avec
 * l'animation, sinon on porte le défaut sans le correctif.
 *
 * L'écart assumé avec iOS est l'inverse de celui qu'on attendrait : sur SOI,
 * iOS monte `animates: false` (la pastille « moi » vit hors de la borne
 * d'animation du rail). La directive porteur demande explicitement l'emoji
 * animé ; on la suit, en gardant la borne — et `prefers-reduced-motion` éteint
 * tout, comme le portillon `shouldAnimate` d'iOS.
 *
 * La trame elle-même vit dans `styles/app.css` (`.mood-breathe`, 2 s × 4 ≈ la
 * `breathingDuration` de 8 s), avec son pourquoi : une animation qui n'est pas
 * dans la feuille ne peut pas être coupée par la règle générale de
 * `prefers-reduced-motion`.
 */

type SelfTileProps = {
  readonly entry: StoryRailSelfEntry;
  readonly size: number;
  readonly language: InterfaceLanguage;
  /** MON CADRE À SA TAILLE (#15157), et le rayon qu'il peint : le rail les lit une fois, pour ma tuile et pour la place
   * qu'il garde à toutes. */
  readonly ring: AvatarRingDesign | null;
  readonly ringRoom: number;
  readonly outerRadius: number | undefined;
  /** Ce que le rail garde sous ses anneaux pour les badges de ses cadres : la même pour toutes les tuiles. */
  readonly below: number;
};

export function StoryRailSelfTile({ entry, size, language, ring, ringRoom, outerRadius, below }: SelfTileProps) {
  const anneau = railRingBox(size);
  const cellule = railCellWidth(size, true);
  const trait = railStroke(size, entry.hasActiveStory);
  const humeur = railMoodBadge(size, outerRadius);
  const badge = humeur.side;
  const hit = Math.max(0, (MIN_TOUCH_TARGET - badge) / 2);
  const emoji = entry.moodEmoji;
  const aside = railSideReserve(size, true, decoratedSpill(size, outerRadius));
  /* HORS DE MON CADRE, comme l'humeur de la loi (#20532) ; sans cadre, au bord de l'anneau. */
  const outside = outerRadius === undefined ? null : humeur.inset;

  /* L'ANNEAU ET L'AVATAR — le même corps que `StoryTile`, à ceci près qu'il
     n'est un LIEN que si j'ai quelque chose à ouvrir. Sans story, c'est un
     support : un anneau qui promet un contenu que rien n'ouvre est un contrôle
     qui ment (loi 4, déjà écrite dans le doc-comment du rail). */
  const pastille = (
    <span
      data-anneau
      data-accented={entry.hasActiveStory ? 'true' : undefined}
      className="grid place-items-center rounded-chip"
      style={{
        width: anneau,
        height: anneau,
        boxShadow: `inset 0 0 0 ${trait}px ${
          entry.hasActiveStory
            ? 'var(--color-ios-brand)'
            : 'color-mix(in srgb, var(--color-ios-ink-3) 40%, transparent)'
        }`,
      }}
    >
      {/* `initialsOf`, jamais un `slice(0, 2)` maison : c'est la MÊME fonction
          que `StoryTile` sur la tuile voisine. Appliquée à MON NOM (#12571,
          `userName` côté iOS) — le libellé « ma story » donnait « YS » à tout
          le monde. */}
      <Avatar
        initials={initialsOf(entry.displayName ?? '')}
        color={'var(--color-ios-brand)'}
        size={size}
        /* MA PHOTO (#6975) — résolue par `selfRailEntry`, pas ici : cette
           tuile est un rendu, la descente est une loi. */
        {...(entry.avatar === undefined ? {} : { src: entry.avatar })}
        {...(ring === null ? {} : { ring, ringRoom })}
      />
    </span>
  );

  /**
   * **LA CIBLE, PAS LE DISQUE** (#7449, directive porteur du 2026-09-22) — et
   * c'est la correction d'un défaut que ce fichier DÉCLARAIT sans l'appliquer.
   *
   * Le doc-comment ci-dessus promet depuis toujours « chaque pastille MESURE
   * ~26 px et se TOUCHE sur 44 ». Le style, lui, posait `width: badge` PUIS
   * `minWidth: 44` sur le MÊME élément, qui portait aussi `rounded-full` et le
   * fond : le minimum gagne, et le disque était donc PEINT à 44 px — mesuré au
   * navigateur, 44×44 pour un anneau de 94. Le (+) couvrait presque la moitié
   * du visage.
   *
   * La cible et le disque sont désormais DEUX boîtes : le lien garde ses 44 px
   * (dimension 5, et les deux gates qui les mesurent), transparent ; le disque
   * est un `<span>` intérieur au diamètre que la loi DÉRIVE de l'anneau. Un
   * `minWidth` sur la boîte qui porte le fond ne peut pas être « une cible » :
   * il est aussi une taille de peinture.
   */
  const badgeTarget = {
    width: badge,
    height: badge,
    minWidth: `${MIN_TOUCH_TARGET}px`,
    minHeight: `${MIN_TOUCH_TARGET}px`,
    margin: -hit,
    outlineColor: 'var(--color-ios-brand)',
  } as const;

  const disque = { width: badge, height: badge } as const;

  return (
    <li
      data-story-self
      data-rail-tile={size}
      className="flex shrink-0 flex-col items-center gap-1"
      style={{ width: cellule, ...(aside === 0 ? {} : { marginInlineStart: aside, marginInlineEnd: aside }) }}
    >
      <div data-anneau-box="" className="relative grid place-items-center" style={{ width: anneau, height: anneau, ...(below === 0 ? {} : { marginBottom: below }) }}>
        {/* **LE LISTING, JAMAIS LE LECTEUR DIRECT** (#6149) — miroir
            `ConversationListView.swift:1394-1397` : le tap sur MON avatar
            ouvre TOUJOURS « Mes stories », y compris quand mes seules
            stories sont expirées (`hasAnyStory`, `StoryTrayActions.swift:71-75`).
            Créer une story reste le rôle du (+) ; ouvrir directement une
            story reste celui d'une tuile D'AUTRUI.

            **NI L'UN NI L'AUTRE : LE STUDIO** (revue de #6149, défaut majeur
            4) — miroir `StoryTrayActionResolver.avatarTap(hasMyStory:hasAnyStory:)`
            (`StoryTrayActions.swift:73-77`), dont ce fichier ne portait que
            deux branches sur trois : sans AUCUNE story (y compris expirée),
            iOS route vers `.createStory`, jamais vers un listing vide. Sans ce
            troisième cas, un compte qui vient de supprimer sa dernière story
            voyait sa cible centrale de 94 px devenir INERTE — mesuré au
            navigateur, aucun geste n'y avait plus d'effet (loi 4). Le libellé
            suit `avatarAccessibilityLabel` pour ce même cas : « Créer une
            story », jamais « Gérer mes stories » qui annoncerait un listing
            vide. */}
        {entry.hasAnyStory ? (
          <Link
            to="storiesMine"
            data-story-self-open
            /* L'ANNONCE DIT LA DESTINATION (miroir
               `StoryTrayActionResolver.avatarAccessibilityLabel`) : le lien
               ouvre une GESTION, « Votre story » annonçait un contenu. */
            aria-label={translate(language, 'storiesMine.manage')}
            className="btn-press rounded-chip focus-visible:outline-2 focus-visible:outline-offset-2"
            style={{ outlineColor: 'var(--color-ios-brand)' }}
          >
            {pastille}
          </Link>
        ) : (
          <Link
            to="storyCompose"
            data-story-self-create
            aria-label={translate(language, 'stories.create')}
            className="btn-press rounded-chip focus-visible:outline-2 focus-visible:outline-offset-2"
            style={{ outlineColor: 'var(--color-ios-brand)' }}
          >
            {pastille}
          </Link>
        )}

        {/* LE (+) — DÉBUT de ligne, en haut. `inset-inline-start` porte le
            miroir RTL : en arabe il se pose en haut à DROITE, ce qui EST « au
            dessus de gauche » dans une langue qui commence à droite. */}
        <Link
          to="storyCompose"
          data-self-create
          aria-label={translate(language, 'stories.self.addStory')}
          className="btn-press absolute top-0 start-0 grid place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2"
          style={{ ...badgeTarget, ...(outside === null ? {} : { top: outside, insetInlineStart: outside }) }}
        >
          <span
            aria-hidden="true"
            data-self-create-disc
            className="grid place-items-center rounded-full"
            style={{
              ...disque,
              color: 'var(--color-ios-on-brand)',
              background: 'var(--color-ios-brand)',
              boxShadow: `0 0 0 ${humeur.rim}px var(--color-ios-surface)`,
            }}
          >
            <Glyph name="plus" size={humeur.glyph} />
          </span>
        </Link>

        {/* LA PASTILLE D'HUMEUR — FIN de ligne, en bas. `data-mood` porte
            l'emoji SERVI (prise du gate navigateur) ; son absence dit qu'aucune
            humeur n'est posée, sans qu'il faille lire le texte rendu. */}
        <Link
          to="statusCompose"
          data-self-mood
          {...(emoji === undefined ? {} : { 'data-mood': emoji })}
          aria-label={
            emoji === undefined
              ? translate(language, 'stories.self.mood.add')
              : translate(language, 'stories.self.mood.change', { emoji })
          }
          className="btn-press absolute bottom-0 end-0 grid place-items-center rounded-full leading-none focus-visible:outline-2 focus-visible:outline-offset-2"
          style={{ ...badgeTarget, ...(outside === null ? {} : { bottom: outside, insetInlineEnd: outside }) }}
        >
          <span
            aria-hidden="true"
            data-self-mood-disc
            {...(emoji === undefined ? {} : { 'data-mood-animates': 'true' })}
            className={`rounded-full ${emoji === undefined ? 'grid place-items-center' : 'grid place-items-center mood-breathe'}`}
            style={{
              ...disque,
              background: 'var(--color-ios-surface)',
              boxShadow: `0 0 0 ${humeur.rim}px var(--color-ios-surface)`,
              fontSize: humeur.glyph,
            }}
          >
            {emoji ?? MOOD_BADGE_PLACEHOLDER}
          </span>
        </Link>
      </div>

      <span data-libelle className="w-full truncate text-center text-check" style={{ color: 'var(--color-ios-ink-2)' }}>
        {translate(language, 'stories.mine')}
      </span>
    </li>
  );
}
