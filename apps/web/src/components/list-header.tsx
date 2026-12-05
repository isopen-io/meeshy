import { useState } from 'react';

import { MeeshyGlassButton, MeeshyGlassButtonFace } from '@/components/kit/meeshy-glass-button';

import { FriendsDoor } from '@/components/friends-door';
import { Glyph, GlyphSvg } from '@/components/glyph';
import { LENS_PREVIEW_GLYPHS } from '@/components/glyphs-lens-preview';
import { RailTitleSlot } from '@/components/rail-title-slot';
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
 * **L'EN-TÊTE DE LA LENTILLE — LA BANDE ÉPINGLÉE PREND LA PLACE DU TITRE**
 * (#6103, décision #6070).
 *
 * Miroir de `PinnedStoryTrailBand` (`StoryTrayView.swift:656-671`) : « it
 * cross-fades in as the full-size `StoryTrayView` scrolls up under the
 * header […] It used to render as a second row BELOW a title that stayed on
 * screen for nothing. » — exactement le défaut que cet en-tête remplace : avant
 * lui, le rail compactait SUR PLACE et laissait une réserve de hauteur vide
 * entre l'en-tête et les filtres une fois défilé (mesuré,
 * `render/list-scrolled.*.png` avant correction).
 *
 * **LA FENTE DU TITRE VIT DANS `RailTitleSlot`** depuis que le Flux la partage
 * (#6277) : la bascule titre ↔ bande, la hauteur de la fente et la reprise du
 * focus par la tuile jumelle y sont écrites UNE fois, avec leurs raisons. Cet
 * en-tête ne porte plus que ce qui est propre à la liste.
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
       (`rail-title-slot.test.tsx`). */
    <header className="flex shrink-0 items-center gap-1 px-4 pt-3 pb-2">
      <RailTitleSlot title={LIST_TITLE} pinned={pinned} railProps={railProps} />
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
    </header>
  );
}
