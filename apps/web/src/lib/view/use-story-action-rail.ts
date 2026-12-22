import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { InterfaceLanguage } from '@/lib/interface-language';
import { storyReactionAction } from '@/lib/api/query-stories';
import { storyReactionAnnouncementText } from '@/lib/api/story-reactions';
import {
  freezeStoryActionRail,
  reconcileStoryActionRailComments,
  type FrozenStoryActionRail,
  type StoryActionRailInputs,
} from '@/lib/stories/action-rail';
import type { StoryPlaybackStory } from '@/lib/stories/playback';
import type { StoryActionRailHandlers } from '@/components/story-action-rail';

/**
 * **LE RAIL D'ACTIONS DU LECTEUR, CÔTÉ HÔTE** (§ 5.0 de la spécification
 * #7114) — EXTRAIT de `routes/story.tsx` : le GEL (`frozen` et ses DEUX
 * effets, `lib/stories/action-rail.ts`) et les GESTIONNAIRES (`handlers`,
 * `shown`). EXTRACTION PURE pour tout ce qui existait déjà ; l'entrée
 * `translations` est POSÉE ICI, jamais dans `routes/story.tsx` (§ 5.0.2).
 *
 * « Répondre » n'est PAS un gestionnaire du rail : c'est la capsule de la
 * barre basse (`StoryBottomBar.onReply`, #8879) — l'hôte lit `frozen.plan.showsReply`
 * pour la poser. « Envoyer » (`forwardHandlers`, #8884) et le plan AUTEUR
 * (`ownerHandlers`, #7116) viennent de leurs propres hôtes.
 */
export type StoryActionRailHost = {
  readonly frozen: FrozenStoryActionRail | null;
  readonly handlers: StoryActionRailHandlers;
  readonly shown: boolean;
};

/* `canReply` — la capacité que l'hôte OFFRE, miroir de `onReplyToStory != nil` :
   le web répond par le fil de commentaires de la publication, donc il peut toujours. */
const railInputs = (
  story: StoryPlaybackStory,
  flags: { readonly isOwnStory: boolean; readonly showsSound: boolean; readonly translatable: boolean },
): StoryActionRailInputs => ({
  storyId: story.id,
  isOwnStory: flags.isOwnStory,
  canReply: true,
  hasAudibleSound: flags.showsSound,
  commentCount: story.commentCount ?? 0,
  hasTranslatableContent: flags.translatable,
});

const NO_REPOST: Pick<StoryActionRailHandlers, 'repost'> = {};
const NO_BOOKMARK: Pick<StoryActionRailHandlers, 'bookmark'> = {};

export function useStoryActionRail(params: {
  readonly story: StoryPlaybackStory | undefined;
  readonly isOwnStory: boolean;
  /** Un visiteur sans compte (#9149) ne voit aucun rail : les gestes exigent une session. */
  readonly visitor: boolean;
  readonly showsSound: boolean;
  readonly toggleSound: () => void;
  readonly announce: (text: string) => void;
  readonly language: InterfaceLanguage;
  readonly openComments: () => void;
  readonly ownerHandlers: StoryActionRailHandlers;
  readonly forwardHandlers: Pick<StoryActionRailHandlers, 'forward'>;
  /** « Republier » (D-125) : la story d'autrui, derrière une confirmation tenue par son hôte. */
  readonly repostHandlers?: Pick<StoryActionRailHandlers, 'repost'>;
  /** Le marque-page (#22636) : toute story, l'auteur compris (`useStoryBookmark`). */
  readonly bookmarkHandlers?: Pick<StoryActionRailHandlers, 'bookmark'>;
  /** La disponibilité du Prisme (#7114) — `available` gouverne l'entrée dans
   * le GEL comme dans les GESTIONNAIRES (garde 1 = garde 2 en tranche 1, mais
   * la seconde reste structurelle pour la tranche 2 hors ligne, § 5.5.3). */
  readonly translations: { readonly available: boolean; readonly onOpen: () => void };
}): StoryActionRailHost {
  const { story, isOwnStory, visitor, showsSound, toggleSound, announce, language, openComments, ownerHandlers, forwardHandlers, translations } =
    params;
  const repostHandlers = params.repostHandlers ?? NO_REPOST;
  const bookmarkHandlers = params.bookmarkHandlers ?? NO_BOOKMARK;

  /**
   * **LE PLAN DU RAIL, FIGÉ À L'ENTRÉE DE LA DIAPOSITIVE** (directive porteur
   * 2026-07-10, `StoryActionRailPlan`) — la loi vit dans
   * `lib/stories/action-rail.ts` ; ici on ne fait que l'appeler au bon
   * moment. Le gel porte l'identité de la story, comme `mediaDuration` et
   * `soundAvailability` : une remise à zéro « à chaque story » serait la
   * même course entre les effets du parent et ceux de l'enfant.
   */
  const [frozen, setFrozen] = useState<FrozenStoryActionRail | null>(null);

  /* LE GEL — re-résolu au CHANGEMENT de story, et la seule remontée que le
     lecteur apprend ensuite est le SON (le sondage de piste audio conclut
     souvent après l'entrée). Le compteur de commentaires, lui, est déjà dans
     le corpus : sa RÉCONCILIATION est un second chemin, appliqué ci-dessous
     quand le corpus se rafraîchit sous le lecteur. */
  const flags = { isOwnStory, showsSound, translatable: translations.available };
  useEffect(() => {
    if (story === undefined) return;
    setFrozen((current) => freezeStoryActionRail(current, railInputs(story, { isOwnStory, showsSound, translatable: translations.available })));
  }, [story, isOwnStory, showsSound, translations.available]);
  /* LA STORY PASSE, LE RAIL RESTE (#25828) : le gel de la story ENTRANTE se
     lit dès le rendu qui la montre. Attendre l'effet laissait une image sans
     rail — démonté puis remonté, il emportait le focus du lecteur d'écran sur
     la page, là où iOS garde le même rail (et le même bouton) d'une story à
     l'autre. */
  const current = story !== undefined && frozen?.storyId !== story.id ? freezeStoryActionRail(frozen, railInputs(story, flags)) : frozen;

  useEffect(() => {
    if (story === undefined) return;
    const count = story.commentCount ?? 0;
    if (count <= 0) return;
    setFrozen((current) =>
      current === null ? current : reconcileStoryActionRailComments(current, { storyId: story.id, commentCount: count }),
    );
  }, [story]);

  const handlers = useMemo<StoryActionRailHandlers>(() => {
    if (story === undefined) return {};
    const storyId = story.id;
    return {
      ...(showsSound ? { sound: toggleSound } : {}),
      react: () => {
        void storyReactionAction(storyId).then((result) => {
          const text = storyReactionAnnouncementText(language, result);
          if (text !== null) announce(text);
        });
      },
      /* « Répondre » (la capsule de la barre basse) et « Commentaires »
         ouvrent la MÊME feuille : une seule zone de saisie, et la réponse
         n'est donc jamais un second composeur (spécification porteur
         2026-05-28). Le rail ne porte plus de bouton « Répondre » (#8879). */
      comments: openComments,
      /* Le plan AUTEUR (`showsViews`) filtre « Vues » sur MA story SEULE ;
         « Imager » vaut pour tout lecteur (`useStoryOwnerRail`, loi 4).
         « Composer » et « Enregistrer » vivent au menu « … » (#25787). */
      ...ownerHandlers,
      /* « Envoyer » (`showsForward`, toute story) : la loi le déclarait sans
         qu'aucun hôte ne remette de gestionnaire (#8884). */
      ...forwardHandlers,
      ...bookmarkHandlers,
      ...(isOwnStory ? {} : repostHandlers),
      /* Garde 2 (§ loi 4) : un bouton n'existe que si la loi le dit ET
         qu'un gestionnaire l'atteint — ici structurellement la MÊME
         condition que le gel (`translations.available`), mais la tranche 2
         (hors ligne, `canRequestTranslation`) les dissociera. */
      ...(translations.available ? { translations: translations.onOpen } : {}),
    };
  }, [story, isOwnStory, showsSound, toggleSound, announce, language, openComments, ownerHandlers, forwardHandlers, bookmarkHandlers, repostHandlers, translations.available, translations.onOpen]);

  /* LE RAIL EST-IL PEINT ? Une seule réponse, lue par le rail ET par la
     légende qui doit lui laisser la place. */
  const shown = !visitor && story !== undefined && current !== null && current.storyId === story.id && Object.keys(handlers).length > 0;

  return { frozen: current, handlers, shown };
}

/**
 * **LA STORY PASSE, LE FOCUS RESTE DANS LE LECTEUR** (#25828) — iOS garde le
 * rail d'une story à l'autre, et VoiceOver avec lui le bouton qu'il lisait
 * (`StoryActionSidebarView`, jamais réidentifié par story). Le rail web reste
 * monté lui aussi (`use-story-action-rail.ts`) ; ce qui PART quand même — une
 * action que la story suivante n'offre pas, un contrôle de l'en-tête qui change
 * — ne doit pas rendre le focus à la page. Le lecteur suit l'élément focalisé ;
 * quand il quitte le DOM, le focus passe à l'action ÉQUIVALENTE
 * (`data-story-action`) si elle existe, sinon au lecteur lui-même.
 *
 * iOS ne met PAS la story en pause quand VoiceOver arrive sur le rail : il
 * annonce seulement le changement de diapo (`StoryViewerView.swift`, U6). Le
 * web ne la fige donc pas non plus au focus.
 */

const actionOf = (element: Element): string | null => element.closest('[data-story-action]')?.getAttribute('data-story-action') ?? null;

const lost = (): boolean => document.activeElement === null || document.activeElement === document.body;

const equivalentIn = (reader: HTMLElement, action: string | null): HTMLElement | null => {
  if (action === null) return null;
  const host = reader.querySelector<HTMLElement>(`[data-story-action="${CSS.escape(action)}"]`);
  if (host === null) return null;
  return host.matches('button, [tabindex]') ? host : host.querySelector<HTMLElement>('button, [tabindex]');
};

function watch(reader: HTMLElement): () => void {
  const held: { element: Element | null; action: string | null } = { element: null, action: null };
  const remember = (event: FocusEvent) => {
    if (!(event.target instanceof Element) || event.target === reader) return;
    held.element = event.target;
    held.action = actionOf(event.target);
  };
  const observer = new MutationObserver(() => {
    const element = held.element;
    if (element === null || element.isConnected || !lost()) return;
    held.element = null;
    (equivalentIn(reader, held.action) ?? reader).focus({ preventScroll: true });
  });
  reader.addEventListener('focusin', remember);
  observer.observe(reader, { childList: true, subtree: true });
  return () => {
    reader.removeEventListener('focusin', remember);
    observer.disconnect();
  };
}

/** La prise du lecteur (`ref`), posée sur un conteneur focalisable (`tabIndex={-1}`). */
export function useStoryFocusKeeper(): (node: HTMLElement | null) => void {
  const release = useRef<(() => void) | null>(null);
  return useCallback((node: HTMLElement | null) => {
    release.current?.();
    release.current = node === null ? null : watch(node);
  }, []);
}
