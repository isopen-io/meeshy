import { useState } from 'react';

import { MeeshyGlassButton, MeeshyGlassButtonFace } from '@/components/kit/meeshy-glass-button';

import { FriendsDoor } from '@/components/friends-door';
import { Glyph, GlyphSvg } from '@/components/glyph';
import { LENS_PREVIEW_GLYPHS } from '@/components/glyphs-lens-preview';
import { LargeTitle } from '@/components/large-title';
import { PinnedRailBand } from '@/components/pinned-rail-band';
import { ShareLinkSheet } from '@/components/share-link-sheet';
import type { StoryRailProps } from '@/components/story-rail';
import { publicWebOrigin } from '@/lib/links/public-origin';
import { apiDeps } from '@/lib/api/deps';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import type { Conversation } from '@/lib/api/types';
import { publishRowNotice } from '@/lib/view/row-action-notice';
import type { AnnouncementTone } from '@/lib/view/use-live-announcer';
import { Link } from '@/routes/route-table';

/**
 * **L'EN-TÊTE DE LA LENTILLE — SA RANGÉE NE CÈDE RIEN, LA BANDE ÉPINGLÉE A LA
 * SIENNE** (#24573, directive porteur du 2026-12-18 ; D-260, qui relit D-36).
 *
 * « La barre header où on lit Chats et Feeds avec les boutons à droite doit
 * toujours rester visible. C'est la barre des stories qui doit se réduire. »
 * Le titre et les quatre portes sont peints, lus et atteignables à toute
 * position de défilement ; le rail compact se révèle SOUS eux, dans sa rangée,
 * quand le grand rail est sorti du scrollport. De #6103 à ce lot, la bande
 * prenait la place du titre, qui s'effaçait : c'est ce que la directive
 * retire.
 *
 * Ce que #6103 avait corrigé reste corrigé : le rail ne compacte pas SUR
 * PLACE, et la bande ne réserve aucune hauteur dans le flux — elle est
 * `absolute` sous cet en-tête, qui est son repère (`relative`).
 *
 * **LE TITRE VIT DANS `LargeTitle`, LA BANDE DANS `PinnedRailBand`** — le Flux
 * les partage (#6277) : la hauteur du créneau, le rétrécissement du titre, la
 * révélation de la bande et la reprise du focus par la tuile jumelle y sont
 * écrits UNE fois, avec leurs raisons. Cet en-tête ne porte que ce qui est
 * propre à la liste. La bande est sa DERNIÈRE enfant : l'ordre du document
 * est l'ordre lu, le titre et les portes d'abord.
 *
 * LES DEUX BOUTONS D'EN-TÊTE (#5652, bloc D, réaccordés à la fusion #6080) —
 * miroir des deux cercles `AdaptiveGlassContainer`
 * (`ConversationListView+Overlays.swift:1056-1087`) : « Créer un lien de
 * partage » (a besoin du corpus complet pour en filtrer les conversations
 * ÉLIGIBLES, `canCreateShareLink`) et « Nouvelle conversation » (une route,
 * aucun corpus requis). Reçus en props plutôt que dérivés de `railProps` — ce
 * ne sont PLUS les mêmes objets depuis que le rail porte des STORIES (écart 7
 * de `targets/lentille.md`). À la cote `size-11` (44 px, charte dimension 5 —
 * l'original iOS est à 40, un écart de la cible que la charte du dépôt ne
 * recopie pas).
 */
export const LIST_TITLE = 'Chats';

/** Les portes de l'en-tête, celles d'iOS : carte, amis, partage, nouvelle conversation. */
export const LIST_HEADER_DOORS = 4;

const BRAND = 'var(--color-ios-brand)';
const DOOR_DISC = 40;
const DOOR_PRESS_CLASS = 'btn-press grid size-11 shrink-0 place-items-center rounded-chip focus-visible:outline-2 focus-visible:outline-offset-2';
const DOOR_STYLE = { outlineColor: BRAND } as const;

function announceShareLink(text: string | null, tone: AnnouncementTone): void {
  if (text === null || text === '') return;
  publishRowNotice({ text, tone });
}

export function ListHeader({
  pinned,
  railProps,
  conversations,
  viewerId,
}: {
  readonly pinned: boolean;
  readonly railProps: StoryRailProps;
  readonly conversations: readonly Conversation[];
  readonly viewerId: string;
}) {
  const [shareSheetOpen, setShareSheetOpen] = useState(false);
  const language = currentInterfaceLanguage();

  return (
    /* `gap-1` ET NON `gap-3` (#10101) : chaque porte fait déjà 44 px autour
       d'un disque de 32, et ses 6 px d'air suffisent à séparer les disques —
       la planche « List » les pose sans écart. Les 24 px rendus au titre le
       font tenir entier dans la colonne de 24rem du cadre côte à côte (il y
       manquait 7 px : « Meeshy Ch… ») et sur un téléphone de 375 px.

       « CHATS », ET LES QUATRE PORTES D'iOS (#21315, #21704) : à 375 px,
       quatre portes de 44, quatre écarts de 4 et 32 de marge laissent 151 px
       au titre ; « Chats » en demande 82 à sa taille pleine
       (`large-title.test.tsx`).

       `relative` : le repère de la bande épinglée, qui s'accroche à son bord
       bas (`top-full`) sans rien pousser (#24573). */
    <header className="relative flex shrink-0 items-center gap-1 px-4 pt-3 pb-2">
      <LargeTitle title={LIST_TITLE} />
      <Link
        to="sharedLocations"
        data-list-map
        aria-label={translate(language, 'list.header.map')}
        className={DOOR_PRESS_CLASS}
        style={DOOR_STYLE}
      >
        <MeeshyGlassButtonFace size={DOOR_DISC} glyph={<GlyphSvg glyph={LENS_PREVIEW_GLYPHS.mapPin} size={16} />} glyphTint={BRAND} tone="theme" tint="card" />
      </Link>
      <FriendsDoor language={language} />
      <MeeshyGlassButton
        label={translate(language, 'list.header.share')}
        glyph={<Glyph name="linkSimple" size={16} />}
        onPress={() => setShareSheetOpen(true)}
        size={DOOR_DISC}
        glyphTint={BRAND}
        tone="theme"
        tint="card"
        haptic="light"
        className="mx-0.5 shrink-0"
        data={{ 'data-list-share': '' }}
      />
      <Link to="conversationsNew" aria-label={translate(language, 'list.header.new')} className={DOOR_PRESS_CLASS} style={DOOR_STYLE}>
        <MeeshyGlassButtonFace size={DOOR_DISC} glyph={<Glyph name="plus" size={16} />} glyphTint={BRAND} tone="theme" tint="card" />
      </Link>

      {shareSheetOpen ? (
        <ShareLinkSheet
          conversations={conversations}
          viewerId={viewerId}
          deps={apiDeps}
          origin={publicWebOrigin(window.location.origin)}
          onClose={() => setShareSheetOpen(false)}
          onFeedback={announceShareLink}
        />
      ) : null}
      <PinnedRailBand pinned={pinned} railProps={railProps} />
    </header>
  );
}
