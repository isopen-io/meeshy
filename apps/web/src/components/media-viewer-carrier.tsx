import type { ReactNode } from 'react';

import type { SceneGalleryEntry } from '@/lib/feed/gallery-lot';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import { READER_LOCALE } from '@/lib/reader';
import { initialsOf } from '@/lib/view/conversation';
import type { MediaCarrier } from '@/lib/view/media';

import { ViewerCaption } from './viewer-caption';
import type { ViewerIdentityModel } from './viewer-chrome';

/**
 * LE PORTEUR D'UNE PAGE DE LA VISIONNEUSE (#21601) — ce que la pièce dit
 * d'elle-même : son nom pour un lecteur d'écran, sa légende, son auteur et
 * son heure. Extrait de `media-viewer.tsx`, qui ne garde que l'orchestration.
 */

/**
 * LE NOM D'UNE PAGE SCÈNE POUR UN LECTEUR D'ÉCRAN (revue-correction #6902) —
 * sa LÉGENDE, sinon « Scène partagée par … » (miroir `ConversationMedia
 * GalleryView.swift:294-309`). La clé `feed.scene.shared_by` existe déjà dans
 * les sept catalogues, posée par #6898 pour la carte du fil : la page plein
 * écran en est le SECOND lecteur, jamais une seconde formulation.
 */
export function scenePageLabel(entry: SceneGalleryEntry, carrier: MediaCarrier | undefined, language: InterfaceLanguage): string {
  if (entry.caption !== undefined && entry.caption !== '') return entry.caption;
  return translate(language, 'feed.scene.shared_by', { author: carrier?.sender?.displayName ?? '' });
}

/**
 * LE PIED DE LA PAGE (`bottomMetadataOverlay`) — la LÉGENDE ; ABSENT sans
 * `carrier` (loi 4). L'AUTEUR et la DATE montent dans la barre haute
 * (`carrierIdentity`, #8879 — l'identité qualifie le média, elle ne se répète
 * pas sous lui). Les cotes, le poids et la durée ne sont plus ici (#9577) :
 * ils forment la ligne d'informations (`ViewerInfoLine`), sous la barre de
 * progression.
 *
 * `sceneEntry` (#6902) — la légende d'une page scène vient de `sceneEntry`
 * (`resolveSceneCaption`, PAR PAGE) plutôt que du `carrier` FIXE de toute la
 * visionneuse — deux scènes voisines d'un même lot peuvent porter des
 * légendes différentes, un `carrier.caption` unique ne le pourrait pas.
 */
export function carrierFooter(params: { readonly carrier: MediaCarrier | undefined; readonly sceneEntry?: SceneGalleryEntry }): ReactNode {
  const { carrier, sceneEntry } = params;
  if (carrier === undefined) return undefined;
  const captionText = sceneEntry !== undefined ? sceneEntry.caption : carrier.caption !== null ? carrier.caption.text : undefined;
  // UNE SEULE RÈGLE POUR `lang`, quelle que soit la nature de la page
  // (revue-correction #6902) : l'attribut ne se pose que sur un texte servi
  // dans une AUTRE langue que le document — la première forme du lot le posait
  // inconditionnellement sur une légende de scène, y compris `lang="fr"` sur
  // une page française.
  const captionSource = sceneEntry !== undefined ? sceneEntry.captionLanguage : (carrier.caption?.language ?? undefined);
  const captionLang = captionSource !== undefined && captionSource !== READER_LOCALE ? captionSource : undefined;
  if (captionText === undefined || captionText === '') return undefined;

  return (
    <ViewerCaption
      probe={{ 'data-viewer-caption-text': '' }}
      text={captionText}
      trackingLinks={carrier.trackingLinks}
      className="line-clamp-4 text-body"
      lang={captionLang}
    />
  );
}

/**
 * L'IDENTITÉ DU PORTEUR (#8879) — l'auteur et l'heure de la pièce, en haut,
 * comme story et réel. LA PHOTO DE L'AUTEUR (#6985) VOYAGE dans le carrier,
 * résolue par l'hôte : `initialsOf` reste le repli quand `avatarUrl` est nul,
 * un visage s'affiche toujours, jamais un trou. Pas de `profileUsername` : le
 * carrier ne porte que le nom affiché (suivi : le porter pour le lien profil).
 */
export function carrierIdentity(carrier: MediaCarrier | undefined): ViewerIdentityModel | undefined {
  if (carrier === undefined || carrier.sender === null) return undefined;
  return {
    name: carrier.sender.displayName,
    initials: initialsOf(carrier.sender.displayName),
    avatarColor: 'var(--accent, var(--color-ios-brand))',
    ...(carrier.sender.avatarUrl === null ? {} : { avatarSrc: carrier.sender.avatarUrl }),
    ...(carrier.sender.presenceKey === undefined ? {} : { presenceKey: carrier.sender.presenceKey }),
    ...(carrier.sender.ringRef === undefined ? {} : { ringRef: carrier.sender.ringRef }),
    time: {
      iso: carrier.sentAt,
      label: new Date(carrier.sentAt).toLocaleString(currentInterfaceLanguage(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }),
    },
  };
}
