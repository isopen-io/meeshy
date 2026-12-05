import { useMemo } from 'react';

import { currentInterfaceLanguage } from '@/lib/interface-language';
import type { Message } from '@/lib/api/types';

import { quotedAudioOf, type QuotedAudio } from './quoted-audio';
import { quotedPreviewOf, type QuotedMedia, type QuotedMediaKind } from './quoted-preview';
import { useViewer } from './use-viewer';

/**
 * LA CITATION PRÉ-ADRESSÉE DU COMPOSEUR — ce que `thread.tsx` transmet à
 * `Composer` (`replyTo`) pour bâtir sa bande de réponse. `language` est
 * OMISE (jamais posée à `undefined`, `exactOptionalPropertyTypes`) quand le
 * texte servi est déjà dans la langue du document.
 */
export type ReplyToPreview = {
  readonly author: string;
  readonly excerpt: string;
  readonly language?: string;
  /** Les AUTRES pièces du message cité en entier (#9911) — la bande les dit « +N ». */
  readonly more?: number;
  /**
   * LE MÉDIA CITÉ (#18392, miroir `composerReplyAttachmentPreview` iOS) — son
   * genre (le glyphe devant le nom) et sa vignette (la case sous le libellé).
   * OMIS pour un message protégé : son placeholder porte déjà son icône, et
   * aucune vignette ne sort du site unique pour lui.
   */
  readonly media?: ReplyBandMedia;
  readonly open?: ReplyBandOpen;
};

export type ReplyBandOpen = {
  readonly quote: Message;
  readonly media: QuotedMedia & { readonly openable: NonNullable<QuotedMedia['openable']> };
  readonly audio: QuotedAudio | null;
  readonly languages: readonly string[];
};

export type ReplyBandMedia = {
  readonly kind: QuotedMediaKind;
  readonly thumbnailSrc: string | null;
  readonly placeholderSrc: string | null;
  readonly timebased: boolean;
};

/**
 * LA CITATION DU COMPOSEUR PRÉ-ADRESSÉ, MÉMOÏSÉE (#5695, écart 8 ;
 * revue-correction #6175, défaut majeur 2) — extrait de `thread.tsx` pour
 * que le memo soit TESTABLE seul (`use-reply-preview.test.tsx`), hors du
 * graphe de dépendances entier de l'écran (routeur, TanStack Query,
 * virtualiseur…).
 *
 * `served()` (`lib/api/prism.ts`) rend un littéral NEUF à CHAQUE appel — deux
 * `return` distincts, aucun cache. Il doit donc être invoqué DANS le corps
 * du `useMemo`, jamais passé en dépendance d'un memo qui l'engloberait :
 * placé en dépendance, il défait le memo à CHAQUE rendu — précisément
 * pendant qu'une citation est armée, le seul cas que ce memo prétend
 * couvrir. `message` et `readerLanguages` sont les deux seules dépendances,
 * et les deux sont STABLES : `message` vient d'un tableau mémoïsé
 * (`mergeTimeline`, `thread.tsx`), `readerLanguages` de
 * `useReaderLanguages()` (également mémoïsé).
 */
export function useReplyToPreview(params: {
  readonly message: Message | undefined;
  readonly readerLanguages: readonly string[];
}): ReplyToPreview | undefined {
  const { message, readerLanguages } = params;
  /* LU DANS LE CORPS, pas dans le memo (#7556) : une valeur lue à l'intérieur
     sans être en dépendance survivrait à son propre changement. C'est une
     primitive — l'identité du memo reste stable d'un rendu à l'autre. */
  const interfaceLanguage = currentInterfaceLanguage();
  const viewerId = useViewer().id;
  return useMemo(() => {
    if (message === undefined) return undefined;
    /* LE SITE UNIQUE (#7556) — `quotedPreviewOf` (`quoted-preview.ts`), la
       MÊME fonction que `Quote` (`components/message-blocks.tsx`) : le
       bandeau du composeur et la bulle gravée doivent citer le même message
       dans la MÊME langue, et un média SANS légende doit s'y nommer par son
       genre plutôt que de laisser la bande vide. Deux descentes parallèles
       sont exactement le défaut que le cycle 128 a fermé. */
    const preview = quotedPreviewOf({ quoted: message, readerLanguages, interfaceLanguage, viewerId });
    return {
      author: message.sender?.displayName ?? message.senderId,
      excerpt: preview.text,
      /* La PAIRE, jamais le seul texte : la descente rend `language`
         précisément pour que l'hôte puisse DIRE dans quelle langue il sert
         (`lang`), comme `bubble.tsx` et `focal-row.tsx`. */
      ...(preview.language === '' ? {} : { language: preview.language }),
      ...(preview.media !== null && preview.media.more > 0 ? { more: preview.media.more } : {}),
      ...(preview.media === null || preview.isProtected
        ? {}
        : {
            media: {
              kind: preview.media.kind,
              thumbnailSrc: preview.media.thumbnailSrc,
              placeholderSrc: preview.media.placeholderSrc,
              timebased: preview.media.timebased,
            },
          }),
      ...(preview.media === null || preview.isProtected || preview.media.openable === null
        ? {}
        : {
            open: {
              quote: message,
              media: { ...preview.media, openable: preview.media.openable },
              audio: preview.media.kind === 'audio' ? quotedAudioOf({ quoted: message, readerLanguages, now: new Date() }) : null,
              languages: readerLanguages,
            },
          }),
    };
  }, [message, readerLanguages, interfaceLanguage, viewerId]);
}
