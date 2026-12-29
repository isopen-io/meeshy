import { STORY_LIMITS } from '@meeshy/shared/utils/story-limits';
import type { ReactNode } from 'react';
import { useStore } from 'zustand/react';

import { Glyph } from '@/components/glyph';
import { MeeshyButton } from '@/components/kit/meeshy-button';
import { MeeshyGlass } from '@/components/kit/meeshy-glass-tone';
import { MeeshyProgressRing } from '@/components/kit/meeshy-progress-ring';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import type { PublicationRefusal } from '@/lib/stories/publication-kind';
import type { PublishChoice } from '@/lib/stories/publication-layout';
import { publishChoiceTitleKey } from '@/lib/stories/publish-also-as-reel';
import type { StudioPlane } from '@/lib/stories/story-document';
import type { StudioDoor, StudioFailureKey, StudioPage } from '@/lib/stories/studio-page';
import { chromeFade } from '@/routes/story-compose-chrome';
import { StudioAssetRow, StudioSoundPlaneToggle } from '@/routes/story-compose-parts';
import type { RetouchRenderProgress } from '@/routes/use-studio-retouch';

/**
 * **LE PIED DU STUDIO** (#6900, extrait par la revue-correction de #7684) —
 * présentation pure : les médias de la page COURANTE et la ligne de message.
 * `story-compose.tsx` dépassait mille lignes ; l'orchestration y reste, le
 * rendu du pied vit ici.
 */

const VISUAL_DOORS = ['visual', 'overlay'] as const;

const REFUSAL_KEY: Readonly<Record<PublicationRefusal, 'story.studio.refusal.reel'>> = {
  'reel-without-qualifying-media': 'story.studio.refusal.reel',
};

/** La raison d'un format refusé, dans la langue de l'interface — UNE raison
 * par refus (#7684), jamais le libellé du réel pour tout. */
export const publicationRefusalText = (lang: InterfaceLanguage, refusal: PublicationRefusal): string => translate(lang, REFUSAL_KEY[refusal]);

/** `count` : les fichiers écartés d'un import multiple (#8533) — le pied dit
 * combien, jamais un refus muet. */
export type StudioPlaceRefusalNotice = { readonly door?: StudioDoor; readonly reason: 'door' | 'media-max' | 'import-max' | 'text-max' | 'text-length'; readonly count?: number };

/** La carte des médias a-t-elle une ligne à montrer ? */
export const studioAssetsShown = (page: StudioPage): boolean =>
  page.sound !== null || [page.background, page.overlay].some((asset) => asset !== null && asset.upload.phase !== 'ready');

/** Les médias de la page COURANTE — une ligne par porte occupée, SAUF un
 * visuel PRÊT (lot 6, « plus de détails en bas ») : sa légende vit dans
 * son panneau (Cadre pour le fond, édition pour le calque). Un visuel en
 * montée ou en échec garde sa ligne — c'est là qu'on réessaie. Le son garde
 * la sienne (il n'est pas un objet de la scène). */
export function StudioPageAssets({
  lang,
  page,
  onRetry,
  onRemove,
  onSoundPlane,
  locked = false,
}: {
  readonly lang: InterfaceLanguage;
  readonly page: StudioPage;
  readonly onRetry: (door: StudioDoor) => void;
  readonly onRemove: (door: StudioDoor) => void;
  readonly onSoundPlane: (plane: StudioPlane) => void;
  /** VERROUILLÉ pendant l'envoi (#7707, revue-correction) — le plan que la
   * séquence publie est figé au premier clic sur Publier ; retirer, réessayer
   * ou légender un média après coup ne change plus rien à ce qui part. */
  readonly locked?: boolean;
}) {
  if (page.background === null && page.overlay === null && page.sound === null) return null;
  return (
    <ul className="flex flex-col gap-1">
      {VISUAL_DOORS.map((door) => {
        const asset = door === 'visual' ? page.background : page.overlay;
        if (asset === null) return null;
        return (
          <StudioAssetRow
            key={door}
            lang={lang}
            glyph={door === 'visual' ? 'image' : 'layer'}
            label={translate(lang, door === 'visual' ? 'story.studio.background.label' : 'story.studio.overlay.label')}
            removeLabel={translate(lang, door === 'visual' ? 'story.studio.background.remove' : 'story.studio.overlay.remove')}
            upload={asset.upload}
            discreet={asset.upload.phase === 'ready'}
            onRetry={asset.file !== undefined ? () => onRetry(door) : undefined}
            onRemove={() => onRemove(door)}
            locked={locked}
          />
        );
      })}
      {page.sound !== null ? (
        <StudioAssetRow
          lang={lang}
          glyph="microphone"
          label={translate(lang, 'story.studio.sound.label')}
          removeLabel={translate(lang, 'story.studio.sound.remove')}
          upload={page.sound.upload}
          onRetry={page.sound.file !== undefined ? () => onRetry('sound') : undefined}
          onRemove={() => onRemove('sound')}
          locked={locked}
        >
          <StudioSoundPlaneToggle lang={lang} plane={page.sound.plane} onChange={onSoundPlane} locked={locked} />
        </StudioAssetRow>
      ) : null}
    </ul>
  );
}

/** **LE LIBELLÉ DE PUBLIER** — extrait de `story-compose.tsx` (budget de taille, #13422) :
 * « Publication k/N… » pendant une séquence, l'attente du réseau, sinon le format armé.
 * `spoken` est la phrase entière, lue par le statut ; `capsule` celle que la capsule
 * peint — l'attente y est COURTE, pour tenir sur une ligne à 320 px (#25518). */
export function studioPublishLabels(params: Parameters<typeof studioPublishLabel>[0]): { readonly spoken: string; readonly capsule: string } {
  const spoken = studioPublishLabel(params);
  const waiting = !params.publishing && params.awaitingNetwork;
  return { spoken, capsule: waiting ? translate(params.lang, 'story.studio.publish.waiting.short') : spoken };
}

function studioPublishLabel(params: {
  readonly lang: InterfaceLanguage;
  readonly publishing: boolean;
  readonly progress: { readonly published: number; readonly total: number } | null;
  readonly awaitingNetwork: boolean;
  readonly editing: boolean;
  readonly armed: PublishChoice;
}): string {
  const { lang, progress, editing } = params;
  if (params.publishing && progress !== null && progress.total > 1) {
    return translate(lang, 'story.studio.publishing.progress', { current: String(Math.min(progress.published + 1, progress.total)), total: String(progress.total) });
  }
  if (params.publishing) return translate(lang, editing ? 'story.studio.edit.saving' : 'story.studio.publishing');
  if (params.awaitingNetwork) return translate(lang, 'story.studio.publish.waiting');
  return translate(lang, editing ? 'story.studio.edit.save' : publishChoiceTitleKey(params.armed));
}

/** **L'ÉCHEC D'UN ENVOI** — UN seul état, jamais deux à tenir d'accord :
 * `published === 0` ⇒ rien n'est parti (« La story n'a pas pu être
 * publiée. ») ; sinon une panne EN COURS DE SÉQUENCE (#7707, canal `scene`) —
 * les pages parties le sont, l'écran le dit (« k sur N publiées ») plutôt que
 * de taire ce qui a réussi. */
export type StudioPublishFailureNotice = { readonly failure: StudioFailureKey; readonly published: number; readonly total: number };

export function studioFooterSpeaks(params: {
  readonly placeRefusal: StudioPlaceRefusalNotice | null;
  readonly kindRefusal: PublicationRefusal | null;
  readonly publishFailure: StudioPublishFailureNotice | null;
}): boolean {
  return params.placeRefusal !== null || params.kindRefusal !== null || params.publishFailure !== null;
}

export function StudioSocleCard({ shown, yielded = false, children }: { readonly shown: boolean; readonly yielded?: boolean; readonly children: ReactNode }) {
  return shown ? (
    <MeeshyGlass tone="theme" data-story-studio-socle-card="" {...chromeFade(!yielded)} className="flex flex-col gap-1 rounded-2xl px-2.5 py-2">
      {children}
    </MeeshyGlass>
  ) : (
    <div className="sr-only">{children}</div>
  );
}

/** LE MESSAGE du pied (aide, refus, échec) a sa PROPRE ligne, pleine largeur :
 * partagée avec la pastille et la capsule Publier, elle ne gardait que
 * quelques pixels à 320 px. */
export function StudioFooterMessage({
  lang,
  placeRefusal,
  kindRefusal,
  publishFailure,
}: {
  readonly lang: InterfaceLanguage;
  readonly placeRefusal: StudioPlaceRefusalNotice | null;
  readonly kindRefusal: PublicationRefusal | null;
  readonly publishFailure: StudioPublishFailureNotice | null;
}) {
  if (!studioFooterSpeaks({ placeRefusal, kindRefusal, publishFailure })) return null;
  return (
    <div className="text-caption">
      {placeRefusal !== null ? (
        <p role="alert" data-place-refusal={placeRefusal.reason} style={{ color: 'var(--color-error)' }}>
          {placeRefusal.reason === 'import-max'
            ? translate(lang, 'story.studio.refusal.import-max', { count: String(placeRefusal.count ?? 0) })
            : placeRefusal.reason === 'media-max'
            ? translate(lang, 'story.studio.refusal.media-max')
            : placeRefusal.reason === 'text-max'
            ? translate(lang, 'story.studio.refusal.text-max', { count: String(STORY_LIMITS.maxTextsPerScene) })
            : placeRefusal.reason === 'text-length'
            ? translate(lang, 'story.studio.refusal.text-length', { count: String(STORY_LIMITS.maxTextCharacters) })
            : translate(lang, placeRefusal.door === 'sound' ? 'story.studio.refusal.door.sound' : 'story.studio.refusal.door.visual')}
        </p>
      ) : kindRefusal !== null ? (
        <p data-publish-refusal={kindRefusal} style={{ color: 'var(--color-ios-ink)' }}>
          {publicationRefusalText(lang, kindRefusal)}
        </p>
      ) : publishFailure !== null && publishFailure.published > 0 ? (
        <p
          role="alert"
          data-publish-outcome="partial"
          data-published={publishFailure.published}
          data-total={publishFailure.total}
          style={{ color: 'var(--color-error)' }}
        >
          {translate(lang, 'story.studio.outcome.partial', { published: String(publishFailure.published), total: String(publishFailure.total) })}{' '}
          {translate(lang, publishFailure.failure)}
        </p>
      ) : publishFailure !== null ? (
        <p role="alert" style={{ color: 'var(--color-error)' }}>
          {translate(lang, 'story.studio.error.publish')} {translate(lang, publishFailure.failure)}
        </p>
      ) : null}
    </div>
  );
}

function RetouchRenderRing({ lang, progress }: { readonly lang: InterfaceLanguage; readonly progress: RetouchRenderProgress }) {
  const fraction = useStore(progress, (state) => state.fraction);
  if (fraction === null) return null;
  return <MeeshyProgressRing progress={fraction} label={translate(lang, 'story.studio.retouch.exporting')} diameter={40} />;
}

/**
 * LE SOCLE D'UNE RETOUCHE (#8416) — « Terminé » seul, et la raison d'un rendu
 * manqué. Sorti de `story-compose.tsx` (#23033, budget de taille) : on extrait
 * d'abord, on ajoute ensuite.
 */
export function StudioRetouchDoneRow({
  lang,
  shown,
  failed,
  finishing,
  onDone,
}: {
  readonly lang: InterfaceLanguage;
  readonly shown: boolean;
  readonly failed: boolean;
  /** Le rendu en cours — et sa part, quand elle se mesure (une vidéo, #26812). */
  readonly finishing: boolean | RetouchRenderProgress;
  readonly onDone: () => void;
}) {
  return (
    <div data-story-socle-row {...chromeFade(shown)} className="flex items-center justify-end gap-2.5 pb-3">
      {failed ? (
        <p role="alert" className="flex-1 text-caption" style={{ color: 'var(--color-error)' }}>
          {translate(lang, 'story.studio.retouch.failed')}
        </p>
      ) : null}
      {typeof finishing === 'boolean' ? null : <RetouchRenderRing lang={lang} progress={finishing} />}
      <MeeshyButton
        title={translate(lang, finishing !== false ? 'story.studio.retouch.exporting' : 'story.studio.retouch.done')}
        glyph={<Glyph name="check" size={16} />}
        kind="primary"
        size={44}
        isPending={finishing !== false}
        onPress={onDone}
        data={{ 'data-story-retouch-done': '' }}
      />
    </div>
  );
}
