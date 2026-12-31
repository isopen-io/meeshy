import { forwardRef } from 'react';

import { decoratedSpill, framedSpill, ringDecorSpill, useRingOuterRadius } from '@/components/avatar-ring';
import { PeerAvatar } from '@/components/peer-avatar';
import { GlyphSvg } from '@/components/glyph';
import { LIST_CHROME_GLYPHS } from '@/components/glyphs-list-chrome';
import {
  MIN_TOUCH_TARGET,
  RAIL_AIR,
  RAIL_TILE_COMPACT,
  RAIL_TILE_GRANDE,
  railBlockReserve,
  railCellWidth,
  railHitPad,
  railMoodBadge,
  railRingBox,
  railSideReserve,
  railStroke,
} from '@/components/rail-tile';
import { StoryRailSelfTile } from '@/components/story-rail-self-tile';
import { GLYPH_SIZE } from '@/components/ui-chrome';
import { MeeshySkeleton } from '@/components/kit/meeshy-skeleton';
import { FLOATING_BUTTON, FLOATING_SIDE } from '@/lib/view/floating-corridor';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { initialsOf, participantAvatarOf } from '@/lib/view/conversation';
import { useRingDesign } from '@/lib/profile-decor/author-ring';
import { useMyRing } from '@/lib/profile-decor/my-ring';
import { servedRingOf } from '@/lib/profile-decor/served-ring';
import { railGroupsWithoutSelf, type StoryRailSelfEntry } from '@/lib/view/story-rail-self';
import { storyAuthorLabel, storyAuthorPresenceKey, type StoryTrayGroup } from '@/lib/view/story-tray';
import { peekMood } from '@/lib/view/mood-peek';
import { openLinkProps, useImpressionRef, useMergedRefs } from '@/lib/view/reading-telemetry';
import { Link } from '@/routes/route-table';

/**
 * **LE RAIL DES STORIES** (#6080) — de VRAIES stories, un cercle par AUTEUR,
 * **dans les deux géographies d'iOS** (#6103).
 *
 * Il remplace le rail d'« accès rapide » qui montrait des CONVERSATIONS sous
 * un anneau promettant une story. Le doc-comment de l'écran l'avouait :
 * « en l'absence d'une route stories, la seule destination RÉELLE de chaque
 * avatar aujourd'hui est SON FIL ». Un anneau qui promet un contenu que rien
 * n'ouvre est un contrôle qui ment — loi 4, un contrôle existe s'il a un effet.
 *
 * **LA TUILE OUVRE DÉSORMAIS LE LECTEUR PLEIN ÉCRAN** (#5817) — `/story/$post`,
 * jamais `/stories?author=`. Le rail nomme une PERSONNE (intention
 * `openingGroup`, `StoryViewerRequestOrigin.swift`) : c'est donc LUI qui
 * calcule quelle story de cette personne ouvrir — `group.entryStoryId`,
 * posé par `groupStoriesByAuthor` (`lib/view/story-tray.ts`) : la première
 * NON VUE en ordre de lecture, sinon la plus ancienne du groupe. Le lecteur recalculera SA propre entrée (`entryIndexFor`,
 * `lib/stories/playback.ts`) depuis le corpus complet ; l'id posé ici n'est
 * qu'une ADRESSE, jamais un ordre de lecture.
 *
 * ## CE FICHIER EST UNE FUSION, ET IL FAUT DIRE LAQUELLE (2026-09-12)
 *
 * Deux lots ont corrigé ce rail la même nuit, sans se voir, et chacun n'a
 * corrigé qu'une moitié :
 *
 * - **#6080 (cette branche) a corrigé le CONTENU** — de vraies stories, une
 *   destination réelle (`routes/stories.tsx`, `routes/story-compose.tsx`), le
 *   regroupement par auteur, le plafond de six entrées ;
 * - **#6103 (livré sur `dev` à 04:58) a corrigé la GÉOGRAPHIE** — le grand
 *   rail vit DANS la vue défilante et en sort normalement, une BANDE compacte
 *   le relaie dans l'en-tête, avec son observateur de visibilité
 *   (`useOutOfView`, `lib/lens/pinned-rail.ts`) et sa garde d'accessibilité.
 *   La bande prenait alors la place du TITRE ; depuis #24573 elle a sa rangée,
 *   SOUS celle du titre, qui ne cède plus rien
 *   (`components/pinned-rail-band.tsx`).
 *
 * Ce composant porte les deux. Ce qui a été PORTÉ depuis `conversation-rail.tsx`
 * (supprimé, sa valeur étant ici) :
 *
 * | capacité | où elle vit maintenant |
 * |---|---|
 * | `variant: 'grande' | 'pinned'` et la cote qui en dérive | `size` ci-dessous |
 * | `forwardRef` sur le `<ul>` (cible de `useOutOfView`) | la signature |
 * | `inert` + `aria-label` retiré quand inerte | le `<ul>` |
 * | `data-rail={variant}` et `data-rail-tile` (prises du gate) | `<ul>` et `<li>` |
 * | « au repos, `pinned` ne matérialise rien » | `rienÀMontrer` |
 * | le squelette ne vit que sur `grande` | le rendu |
 * | les cotes DÉRIVENT, jamais recopiées | `railCellWidth` / `railRingWidth` |
 *
 * ## LA COTE — DEUX CONSTANTES iOS, ET LA BRANCHE AVAIT CITÉ L'AUTRE
 *
 * Cette branche portait `RAIL = { tile: 48 }`, justifié par
 * `LentilleMetrics.Rail.size`. La constante est réelle, la citation était de
 * bonne foi — mais elle décrit `list.rail`, le rail des **LIVES** : « pastille
 * 48, anneau 3.5 (pulsé si live), ≤ 6 entrées », et son propre commentaire
 * renvoie à `LivesRail.tsx`. Le plateau des **STORIES** est un autre objet, et
 * ses deux cotes sont ailleurs : `MeeshyAvatar.storyTray` = **88**
 * (« doubled 2026-05-27 — story trail = primary CTA ») et `.storyTrayCompact`
 * = **36** (`StoryTrayView.swift:226`, « `context` drives the size », partagé
 * par le grand plateau ET la bande épinglée).
 *
 * Le grief qui motivait la réduction reste JUSTE, et il est mesuré : à
 * 390 × 844, trois visages à 72 occupaient 232 × 100 px — un huitième de
 * l'écran pour trois entrées, et la liste commençait sous la ligne de
 * flottaison. **C'est exactement ce que la bande épinglée résout chez iOS** :
 * le plateau est grand PARCE QU'il est l'appel à l'action principal, et il sort
 * du champ au défilement au lieu de rétrécir. Les deux moitiés répondaient à la
 * même question — l'une par la cote, l'autre par la géographie — et c'est la
 * géographie qui gagne, parce que c'est celle de la cible.
 *
 * **L'ÉCART EST TRANCHÉ PAR #6133** : la cote iOS gouverne l'AVATAR, jamais la
 * cellule. `RAIL_TILE_GRANDE` = 88 (anneau 94 posé autour, cellule 96) et
 * `RAIL_TILE_COMPACT` = 36 (anneau et cellule 42, dans la rangée de 48 de la
 * bande, `PINNED_BAND_HEIGHT`) — la loi et son pourquoi vivent dans `rail-tile.tsx`, les bornes
 * absolues dans `check-lens.mjs` et `check-floating-clearance.mjs`. Ce rail est
 * le MÊME composant avec la MÊME cote sur la liste et sur le Flux (#6277).
 *
 * **AUCUN INDICATEUR DE DÉFILEMENT** — `ScrollView(.horizontal, showsIndicators:
 * false)`, la cible iOS à la lettre. Le plateau défile, barre masquée :
 * l'affordance est portée par les tuiles, qui débordent visiblement du cadre.
 */
export type StoryRailVariant = 'grande' | 'pinned';

const RAIL = { padding: 16 } as const;

/**
 * LE BOUT DU GRAND RAIL RESTE HORS DU COULOIR DES DISQUES FLOTTANTS (#21704) — le disque du
 * menu se pose au coin supérieur de fin (`FloatingButtons.swift:44`, `lib/view/floating-corridor.ts`).
 * Une réserve de fin à la largeur du couloir laisse la dernière cellule défiler hors de lui, et
 * un voile, qui ne prend aucun geste, efface les tuiles qui passent dessous : aucun visage n'est
 * mangé par le disque au repos.
 */
const RAIL_END_RESERVE = FLOATING_BUTTON + FLOATING_SIDE + RAIL.padding;

/** La réponse d'appui de la tuile, écrite sur chacune de ses trois formes : c'est là que le cliquet d'appui la lit. */
const TILE_PRESS = 'btn-press flex flex-col items-center gap-1 rounded-chip focus-visible:outline-2 focus-visible:outline-offset-2';

/**
 * LA BANDE ÉPINGLÉE NE PORTE NI LÉGENDE NI BOUTONS — les trois absences sont
 * des décisions iOS explicites, pas des oublis : `PinnedStoryTrailBand` rend
 * des anneaux seuls dans une rangée de 48 pt (`pinnedBandHeight`), et le ＋
 * survit sur le grand plateau. Y remettre un libellé ferait déborder la
 * rangée ; y remettre les disques d'action doublerait deux contrôles déjà
 * atteignables.
 */
function StoryTile({
  group,
  size,
  showsLabel,
  below,
  language,
}: {
  readonly group: StoryTrayGroup;
  readonly size: number;
  readonly showsLabel: boolean;
  /** Ce que le rail garde sous ses anneaux pour les badges de ses cadres : la même pour toutes les tuiles. */
  readonly below: number;
  readonly language: InterfaceLanguage;
}) {
  const label = storyAuthorLabel(group, language);
  const photo = participantAvatarOf(group.author);
  const combien = group.stories.length;
  const mood = combien === 0 ? group.moodEmoji : undefined;
  const anneau = railRingBox(size);
  const cellule = railCellWidth(size, showsLabel);
  const ringRef = servedRingOf(group.author);
  const outerRadius = useRingOuterRadius(useRingDesign(ringRef), size);
  const humeur = railMoodBadge(size, outerRadius);
  const aside = railSideReserve(size, showsLabel, framedSpill(size, ringRef !== null));
  const hitPad = railHitPad(cellule);
  const trait = railStroke(size, group.hasUnseen);
  /* LA TUILE À L'ÉCRAN EST VUE (#10483) — la story d'entrée ET l'humeur
     qu'elle porte, chacune une impression par apparition (50 % pendant une
     seconde), jamais à la réception du corpus. Ma tuile ne compte rien. */
  const storyRef = useImpressionRef(group.isMine || combien === 0 ? undefined : group.entryStoryId, 'story', 'story_rail');
  const moodRef = useImpressionRef(group.isMine || !group.moodEmoji ? undefined : group.moodPostId, 'status', 'story_rail');
  const impressionRef = useMergedRefs(storyRef, moodRef);
  const authorAriaLabel =
    combien > 1
      ? translate(language, group.hasUnseen ? 'stories.rail.tile.many.unseen' : 'stories.rail.tile.many', { name: label, count: String(combien) })
      : group.hasUnseen
        ? translate(language, 'stories.rail.tile.one.unseen', { name: label })
        : label;

  /* LES PROPRIÉTÉS COMMUNES AUX DEUX DESTINATIONS — une seule écriture de la
     cible tactile, de l'identité focalisable et du focus : les deux liens ne
     diffèrent QUE par où ils mènent et ce qu'ils annoncent.

     `data-story-author` — L'IDENTITÉ DE LA TUILE EST PORTÉE PAR L'ÉLÉMENT
     FOCALISABLE (porté de #6103, où elle s'appelait `data-conversation`) :
     `PinnedRailBand` retient celle que la bande épinglée avait sous le focus, puis
     rend le focus à sa JUMELLE du grand plateau quand la bande se retire. Sans
     cet attribut, la reprise ne trouve rien et le focus reste sur `<body>`.

     `width` — LA LARGEUR EST PORTÉE PAR LE LIEN, pas seulement par le `<li>`
     (#6080, revue à la capture) : `truncate` ne peut couper que dans une boîte
     CONTRAINTE, et ce lien n'en avait aucune — le libellé prenait sa largeur
     naturelle et DÉBORDAIT sur la tuile voisine, « Camille Roy » et « Inès
     Baraka » se chevauchant en « Camille RoyInès Baraka ». iOS contraint le
     sien à la même cote.

     Les marges NÉGATIVES — LA CIBLE TACTILE (charte, dimension 5) : la bande
     épinglée mesure 42, le lien s'étend à 44 par `railHitPad`, jamais en
     élargissant la case que les gates mesurent. */
  const linkProps = {
    'data-story-author': group.authorId,
    style: {
      width: cellule,
      minWidth: MIN_TOUCH_TARGET,
      minHeight: MIN_TOUCH_TARGET,
      marginLeft: -hitPad,
      marginRight: -hitPad,
      marginTop: -hitPad,
      marginBottom: -hitPad,
      justifyContent: 'center',
      outlineColor: 'var(--color-ios-brand)',
    },
  } as const;

  const body = (
    <>
      <span
        data-anneau
        data-accented={group.hasUnseen ? 'true' : undefined}
        /* L'ANNEAU SE POSE AUTOUR DE L'AVATAR (`ringSize = size + 6`,
           `MeeshyAvatar.swift:165`) : un trait de `railStroke` au bord d'une
           boîte de 6 px plus large, et l'air entre les deux — jamais un
           disque plein qui mangerait l'avatar. */
        className="relative grid shrink-0 place-items-center rounded-chip"
        style={{
          width: anneau,
          height: anneau,
          ...(below === 0 ? {} : { marginBottom: below }),
          boxShadow: `inset 0 0 0 ${trait}px ${
            group.hasUnseen ? 'var(--color-ios-brand)' : 'color-mix(in srgb, var(--color-ios-ink-3) 40%, transparent)'
          }`,
        }}
      >
        {/* LA PHOTO DE L'AUTEUR (#6975) — `storyAuthorSelect` la SERT
            (`StoryTrayAuthor.avatar`) et le rail rendait des initiales sous
            un anneau qui promet un visage. `participantAvatarOf` plutôt
            qu'un `group.author?.avatar` direct : la loi partagée reste le
            seul site, et un `avatar: ''` servi n'y devient pas un
            `<img src="">`. */}
        {/* LA PRÉSENCE DE L'AUTEUR (#10944) — sauf sous une humeur : les deux
            se disputent le même coin, et l'humeur masque la présence
            (`Avatar.mood`). L'humeur se peint ici, sur l'anneau : l'avatar ne
            la double pas, mais garde le cercle et la batterie de son auteur
            (#25388). */}
        <PeerAvatar
          presenceKey={group.moodEmoji ? undefined : storyAuthorPresenceKey(group)}
          personKey={storyAuthorPresenceKey(group)}
          withMood={false}
          ringRef={ringRef}
          initials={initialsOf(label)}
          color={'var(--color-ios-brand)'}
          size={size}
          {...(photo === undefined ? {} : { src: photo })}
        />
        {/* LE BADGE D'HUMEUR (#5652) — miroir `LentilleRailEntry.moodEmoji`
            (`StoriesVivantsRail.swift`) : une pastille SECONDAIRE posée sur
            l'anneau, jamais un second anneau — l'humeur et la story sont
            deux signaux distincts sur la MÊME entrée. */}
        {group.moodEmoji ? (
          <span
            data-mood={group.moodEmoji}
            aria-hidden="true"
            className="absolute right-0 bottom-0 grid place-items-center rounded-full leading-none"
            style={{
              ...(outerRadius === undefined ? {} : { right: humeur.inset, bottom: humeur.inset }),
              width: humeur.side,
              height: humeur.side,
              fontSize: humeur.glyph,
              background: 'var(--color-ios-surface)',
              boxShadow: `0 0 0 ${humeur.rim}px var(--color-ios-surface)`,
            }}
          >
            {group.moodEmoji}
          </span>
        ) : null}
      </span>
      {showsLabel ? (
        <span
          data-libelle
          className="w-full truncate text-center text-check"
          style={{ color: 'var(--color-ios-ink-2)' }}
        >
          {label}
        </span>
      ) : null}
    </>
  );

  return (
    /* `data-story-tile` porte la COTE de l'avatar, pour que le gate des stories
       puisse la mesurer ; `data-rail-tile` est la prise que le gate de la
       Lentille cherche dans les DEUX géographies (`[data-rail="grande"]
       [data-rail-tile]`). Les deux coexistent parce que les deux gates mesurent
       deux propriétés différentes du même nœud — un composant sans prise
       mesurable ne peut être gardé par rien, et la cote redérive en silence
       (leçon 575). */
    <li
      ref={impressionRef}
      data-story-tile={size}
      data-rail-tile={size}
      className="flex shrink-0 flex-col items-center gap-1"
      style={{ width: cellule, ...(aside === 0 ? {} : { marginInlineStart: aside, marginInlineEnd: aside }) }}
    >
      {/* **MON ANNEAU OUVRE LE LISTING, JAMAIS MA STORY** (revue-correction
          #6149) — la bande épinglée porte ma story parmi les anneaux
          (`selfAvatarCell` de `PinnedStoryTrailBand`, StoryTrayView.swift:887-915)
          et iOS la route par le MÊME résolveur que la grande trail
          (`StoryTrayActionResolver.avatarTap`) : « Mes stories », annoncé comme
          tel. Une tuile D'AUTRUI ouvre sa story. */}
      {group.isMine ? (
        <Link to="storiesMine" aria-label={translate(language, 'storiesMine.manage')} {...linkProps} className={TILE_PRESS}>
          {body}
        </Link>
      ) : mood ? (
        /* Sans story, la pastille ouvre ce qu'elle montre : l'humeur (#6182). */
        <button
          type="button"
          onClick={() => peekMood({ authorId: group.authorId, emoji: mood, name: label })}
          aria-label={label}
          {...linkProps}
          className={TILE_PRESS}
        >
          {body}
        </button>
      ) : (
        <Link to="story" params={{ post: group.entryStoryId }} {...openLinkProps(group.entryStoryId, 'story_rail')} aria-label={authorAriaLabel} {...linkProps} className={TILE_PRESS}>
          {body}
        </Link>
      )}
    </li>
  );
}

/**
 * **« VOIR TOUTES LES STORIES » EST LA DERNIÈRE CELLULE DU DÉFILEMENT** (#21704) — iOS ne pose aucun bouton
 * flottant au bout de son rail (`StoryTrayView.swift:143-156`) : `myStoryButton` porte déjà le (+), et le rail ne
 * tronque rien. Le web garde l'accès à `/stories`, mais DANS le défilement, après la dernière tuile : aucune réserve
 * permanente au bout du rail, aucun disque « plus d'actions » pour une simple navigation, et le (+) n'existe qu'une
 * fois, sur ma tuile.
 */
function RailSeeAll({ size, language }: { readonly size: number; readonly language: InterfaceLanguage }) {
  return (
    <li data-rail-see-all className="grid shrink-0 place-items-center" style={{ height: railRingBox(size) }}>
      <Link
        to="stories"
        aria-label={translate(language, 'stories.rail.all')}
        className="btn-press grid size-11 place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2"
        style={{ color: 'var(--color-ios-ink-2)', outlineColor: 'var(--color-ios-brand)' }}
      >
        <GlyphSvg glyph={LIST_CHROME_GLYPHS.squaresFour} size={GLYPH_SIZE.sm} />
      </Link>
    </li>
  );
}

/**
 * LE RAIL EST PUR — il REÇOIT ses groupes, il ne les cherche pas (forme portée
 * de `conversation-rail.tsx`, #6103, et c'est elle qu'il fallait garder).
 *
 * Trois raisons, dont une de correction :
 *
 * 1. **Les deux géographies doivent voir le MÊME corpus.** `PinnedRailBand` rend le
 *    focus à la tuile JUMELLE du grand plateau quand la bande se retire : deux
 *    abonnements indépendants pourraient, à l'instant de la bascule, ne pas
 *    porter les mêmes auteurs — et la jumelle n'existerait pas. Une seule prop,
 *    calculée une fois par l'écran, rend la divergence impossible.
 * 2. **Une vue pure se mesure.** Les quatorze témoins de la géographie
 *    (`story-rail.test.tsx`) montent le composant avec un corpus littéral ;
 *    aucun n'aurait pu s'écrire contre un hook de requête sans harnais de cache.
 * 3. C'est la règle qu'iOS écrit pour son propre rail — « aucun `@State` de
 *    défilement » : le rail ne sait rien de sa géographie NI de sa source.
 */
export type StoryRailProps = {
  readonly groups: readonly StoryTrayGroup[];
  /** **MOI, ET MES DEUX PORTES** (#6150) — l'entrée du LECTEUR, séparée des
   * groupes parce qu'elle existe même sans story (`selfRailEntry`,
   * `lib/view/story-rail-self.ts`, miroir `LentilleRailSelfEntry`).
   * `undefined` ⇒ aucun lecteur identifié : aucune cellule, jamais un (+) qui
   * ne mène nulle part. */
  readonly self?: StoryRailSelfEntry;
  /** Cache VIDE, première tentative en vol — jamais « une requête est en
   * cours » : c'est `railTientLaPlace` (`lib/view/story-tray.ts`) qui l'arbitre,
   * chez l'écran, avec ses témoins. */
  readonly loading: boolean;
  /** La langue d'interface, calculée UNE FOIS par écran avec le reste de
   * `StoryRailProps` (`lib/view/use-story-rail.ts`, #6550) — jamais relue ici,
   * pour la même raison que `groups` : les deux géographies du rail doivent
   * voir la MÊME valeur. */
  readonly language: InterfaceLanguage;
};

export const StoryRail = forwardRef<
  HTMLUListElement,
  StoryRailProps & {
    readonly variant: StoryRailVariant;
    /** Porté par le GRAND rail, et seulement pendant que la bande le relaie
     * — voir la garde d'accessibilité ci-dessous. */
    readonly inert?: boolean;
  }
>(function StoryRail({ groups, loading, language, variant, self, inert = false }, ref) {
  const grande = variant === 'grande';
  const size = grande ? RAIL_TILE_GRANDE : RAIL_TILE_COMPACT;
  const myRing = useMyRing();
  const myRoom = ringDecorSpill(myRing, size);
  const myRadius = useRingOuterRadius(myRing, size, { room: myRoom });

  /**
   * **MA CELLULE N'EXISTE QUE SUR LE GRAND PLATEAU** (#6150) — et son retrait
   * de la bande épinglée n'est pas une économie, c'est la décision d'iOS déjà
   * écrite plus haut : « LA BANDE ÉPINGLÉE NE PORTE NI LÉGENDE NI BOUTONS »
   * (`PinnedStoryTrailBand` rend des anneaux seuls dans une rangée de 48 pt).
   * Deux pastilles de plus y doubleraient deux contrôles déjà atteignables,
   * dans une rangée qui n'a pas la place de les toucher.
   *
   * **Et c'est pourquoi le retrait de mon groupe est LIÉ à la cellule, jamais
   * inconditionnel** : la bande ne peignant pas ma cellule, retirer mon groupe
   * là-bas ferait DISPARAÎTRE ma story de la bande épinglée — le rail
   * montrerait moins que lui-même en défilant.
   */
  const moi = grande ? self : undefined;
  const autres = moi === undefined ? groups : railGroupsWithoutSelf(groups);

  /* Rien à montrer ET rien en vol : ni bande blanche, ni région étiquetée vide
     pour le lecteur d'écran. La loi de la place — et la borne qui empêche le
     squelette de survivre au refus du corpus — vit dans `railTientLaPlace`
     (`lib/view/story-tray.ts`, appelée par l'écran), avec ses témoins
     (`story-tray-place.test.ts`).

     LA BANDE ÉPINGLÉE NE PORTE JAMAIS DE SQUELETTE (porté de #6103) : au repos
     elle ne matérialise rien (miroir `StoryTrayView.swift:739-747`), et elle
     n'existe de toute façon qu'une fois le grand plateau déjà résolu. */
  const chargement = grande && loading;
  /* « VIDE » VEUT DIRE NI MOI NI PERSONNE (#6150) — miroir littéral de
     `LentilleRailPolicy.shouldRender(selfEntry:entries:)`, dont le commentaire
     porte la raison : « faire disparaître le seul chemin vers "mes stories" et
     "mon statut" parce que personne d'autre n'a publié serait une régression,
     pas une épure ». */
  const rienÀMontrer =
    moi === undefined && (grande ? !chargement && autres.length === 0 : autres.length === 0);
  if (rienÀMontrer) return null;

  /* LA PLACE DES CADRES (#20532) — le plus grand débord du rail en fixe le haut et le bas pour toutes les tuiles : les
     visages et les noms restent alignés. La bande épinglée, elle, prend la sienne dans sa hauteur (`pinnedBandHeight`). */
  const block = railBlockReserve(
    grande ? Math.max(moi === undefined ? 0 : decoratedSpill(size, myRadius), ...autres.map((g) => framedSpill(size, servedRingOf(g.author) !== null)), 0) : 0,
  );

  /**
   * LA GARDE D'ACCESSIBILITÉ, portée de #6103 — tant que la bande épinglée le
   * relaie, le grand rail ne quitte pas le DOM (il défile simplement hors du
   * scrollport). Sans `inert`, ses liens restaient à la fois dans l'ordre de
   * TABULATION et dans l'arbre D'ACCESSIBILITÉ à côté des liens IDENTIQUES de
   * la bande : un lecteur d'écran annonçait la liste deux fois, et un `Tab`
   * depuis la bande retombait dans le grand rail hors champ — que le navigateur
   * ramène alors DANS la vue, faisant sauter le défilement pour rien.
   *
   * Miroir d'iOS, où c'est la copie inatteignable qui cède
   * (`.allowsHitTesting(reveal > 0.6)`) ; ici c'est le GRAND rail, puisque
   * c'est lui qui reste hors champ. `inert` retire le sous-arbre des DEUX
   * arbres en un geste — jamais un couple `aria-hidden` + `tabindex="-1"` à
   * tenir par lien, qui se désynchroniserait au premier ajout de tuile.
   *
   * Une région INERTE n'a rien à annoncer : son libellé tombe avec elle, sinon
   * c'est lui qui porte le doublon.
   */
  const rail = (
    <ul
      ref={ref}
      data-rail={variant}
      inert={inert}
      aria-label={inert ? undefined : translate(language, 'stories.title')}
      className={
        grande
          ? 'scrollbar-none flex items-start overflow-x-auto'
          : 'scrollbar-none flex h-full items-center overflow-x-auto'
      }
      /* LA BANDE N'A PLUS DE DÉGAGEMENT DE FIN (#24573) : dans sa rangée, sous
         l'en-tête, elle ne passe sous aucune porte ni aucun disque — la marge
         du plateau des deux côtés, et rien d'autre. La réserve et le voile
         restent au grand rail, qui croise, lui, le couloir des disques. */
      style={{
        gap: RAIL_AIR.gap,
        paddingInline: RAIL.padding,
        ...(grande ? { paddingInlineEnd: RAIL_END_RESERVE, paddingBlockStart: RAIL_AIR.block + block.top, paddingBlockEnd: RAIL_AIR.block } : {}),
      }}
    >
      {/* MA CELLULE OUVRE LE RAIL, et elle survit au squelette : c'est l'ordre
          d'iOS (`selfEntry` avant le `ForEach(visible)`), et c'est aussi la
          seule chose du rail qui ne dépend d'aucune requête — la montrer
          pendant que le corpus charge, c'est offrir les deux portes au premier
          pixel plutôt qu'après le réseau (Cache-First, dimension 2). */}
      {moi === undefined ? null : <StoryRailSelfTile entry={moi} size={size} language={language} ring={myRing} ringRoom={myRoom} outerRadius={myRadius} below={block.bottom} />}
      {chargement
        ? [0, 1, 2, 3].map((i) => (
            <li
              key={i}
              aria-hidden="true"
              className="grid shrink-0 justify-items-center"
              style={{ width: railCellWidth(size, grande), height: railRingBox(size) }}
            >
              <MeeshySkeleton shape={{ kind: 'circle', diameter: railRingBox(size) }} />
            </li>
          ))
        : autres.map((g) => <StoryTile key={g.authorId} group={g} size={size} showsLabel={grande} below={block.bottom} language={language} />)}
      {grande && !chargement ? <RailSeeAll size={size} language={language} /> : null}
    </ul>
  );

  /* La bande épinglée est montée DANS l'en-tête (`PinnedRailBand`, dernière
     de ses enfants), qui porte déjà sa région : l'envelopper d'un second
     conteneur étiqueté ajouterait un repère de navigation en double. Le grand
     plateau, lui, garde le sien : c'est la prise de `inert` (ci-dessous). */
  if (!grande) return rail;

  /**
   * L'ENVELOPPE EST UN POSITIONNEMENT, PAS UN REPÈRE — et elle porte `inert`
   * avec le rail (revue du 2026-09-12, rouge « Peaux web-v2 » sur #6100).
   *
   * Deux défauts vivaient ici, et le second explique le premier :
   *
   *  1. `<section aria-label="Stories">` faisait de cette enveloppe un
   *     LANDMARK nommé, en plus du `<ul aria-label="Stories">` qu'elle
   *     contient — une région « Stories » enveloppant une liste « Stories ».
   *     Pendant que la bande épinglée est active, `inert` retirait bien le
   *     `<ul>` des deux arbres, mais PAS son enveloppe : le doublon que la
   *     garde de #6103 existe pour empêcher se reconstituait un cran plus
   *     haut, sur le nœud que `inert` ne couvrait pas. L'étiquette tombe donc
   *     ici : le `<ul>` nomme déjà la liste, et il le fait dans les DEUX
   *     géographies.
   *
   *  2. `RailActions` — « Créer une story » et « Voir toutes les stories »,
   *     retirées depuis (#21704) — restait TABULABLE hors champ. Un `Tab` depuis la bande y atterrissait,
   *     et le navigateur ramenait le plateau DANS la vue pour honorer le
   *     focus, faisant sauter le défilement : exactement le symptôme que
   *     #6103 a corrigé pour les tuiles, laissé intact pour les deux portes
   *     parce que `inert` vivait sur le `<ul>`, leur voisin, jamais sur leur
   *     parent commun.
   *
   * `inert` reste AUSSI sur le `<ul>` : il y est la prise que `check-lens.mjs`
   * mesure (`[data-rail="grande"]` porte-t-il l'attribut ?), et l'inertie
   * s'hérite — les deux déclarations disent la même chose sans se contredire.
   */
  return (
    <section inert={inert} className="relative shrink-0">
      {rail}
      <span
        data-rail-veil=""
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 end-0 rtl:-scale-x-100"
        style={{
          width: RAIL_END_RESERVE,
          background: `linear-gradient(to right, transparent, var(--color-ios-surface) ${RAIL.padding}px)`,
        }}
      />
    </section>
  );
});
