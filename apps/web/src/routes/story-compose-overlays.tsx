import { lazy, Suspense, useEffect, useRef, type CSSProperties } from 'react';

import { GlyphSvg } from '@/components/glyph';
import { GLYPHS } from '@/components/glyphs';
import { MeeshyGlassButton } from '@/components/kit/meeshy-glass-button';
import { MeeshyGlass } from '@/components/kit/meeshy-glass-tone';
import { Sheet } from '@/components/sheet';
import type { SceneCarrier } from '@/lib/canvas/carrier';
import type { CanvasDocument } from '@/lib/canvas/document';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { layerMotion } from '@/lib/view/dialog-exit';
import { useBackDismiss } from '@/lib/view/use-back-dismiss';
import { STUDIO_PLATE } from '@/routes/story-compose-chrome';

export { StudioManipulationLimits } from '@/routes/story-compose-limits';

/** Le cadre redescend de ce dont il est monté (`studioPlaqueRise`). */
const FRAME_SINK = { '--layer-shift': '0 24px', '--layer-scale': '1' } as CSSProperties;

const ScenePlayer = lazy(() => import('@/components/scene-player'));

/**
 * **LES DEUX COUCHES DU COMPOSER QUI S'OUVRENT À LA DEMANDE** (#8413) —
 * chargées avec ce fichier, jamais avec le chunk du studio : un auteur qui ne
 * touche ni ⋯ › Aperçu ni le texte du post ne les télécharge pas.
 */

/**
 * **L'APERÇU — voir la scène COMME ELLE SERA LUE** (`⋯ › Aperçu`, miroir
 * `MeeshyComposerHost.preview`). Le MÊME moteur (`ScenePlayer`, loi 6 : « le
 * player est l'aperçu ») en mode `story`, sur le document que Publier
 * enverra, sans aucun contrôle du plateau par-dessus. Échap, le retour
 * matériel et ✕ ferment (`Sheet`).
 */
export function StudioPreviewSheet({
  lang,
  document,
  carrier,
  preferredLanguages,
  muted,
  onClose,
}: {
  readonly lang: InterfaceLanguage;
  readonly document: CanvasDocument;
  readonly carrier: SceneCarrier;
  readonly preferredLanguages: readonly string[];
  readonly muted: boolean;
  readonly onClose: () => void;
}) {
  return (
    <Sheet title={translate(lang, 'story.studio.preview')} bodyAs="div" onClose={onClose}>
      <div data-story-studio-preview className="grid min-h-0 flex-1 place-items-center px-4 pb-4" style={{ containerType: 'size' }}>
        <div
          className="relative overflow-hidden rounded-[22px]"
          style={{ width: 'min(100cqw, 100cqh * 9 / 16)', height: 'min(100cqh, 100cqw * 16 / 9)', containerType: 'inline-size' }}
        >
          <Suspense fallback={null}>
            <ScenePlayer document={document} sceneIndex={0} mode="story" playing carrier={carrier} preferredLanguages={preferredLanguages} muted={muted} />
          </Suspense>
        </div>
      </div>
    </Sheet>
  );
}


/**
 * **LE TEXTE DU POST** (#8413) — `Post.content`, le corps de la publication :
 * distinct du texte posé sur la scène et de la légende d'un média. Écrire
 * applique sur-le-champ (le brouillon est persisté à chaque changement) ;
 * « Terminé » ne fait que fermer, comme Échap et le retour matériel (#8517).
 *
 * **UN CADRE DE VERRE QUI MONTE DU BAS** (lot 7, directive porteur
 * 2026-09-28, miroir `ComposerSceneDescriptionEditor.swift`) — le même verre
 * que les légendes et le socle, posé à la place de la rangée du socle, sur la
 * scène : jamais une feuille opaque qui coupe l'écran. L'entrée glisse du bas
 * (coupée par `prefers-reduced-motion`), et la sortie y redescend (`leaving`).
 */
export function StudioPostTextFrame({
  lang,
  value,
  onChange,
  onClose,
  leaving = false,
}: {
  readonly lang: InterfaceLanguage;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly onClose: () => void;
  readonly leaving?: boolean;
}) {
  const fieldRef = useRef<HTMLTextAreaElement | null>(null);
  const label = translate(lang, 'story.studio.postText');
  useBackDismiss(onClose, { escape: true, active: !leaving });

  useEffect(() => {
    fieldRef.current?.focus();
  }, []);

  return (
    <MeeshyGlass
      tone="theme"
      data-story-post-text-frame
      role="group"
      aria-label={label}
      {...(leaving ? layerMotion(true, FRAME_SINK) : {})}
      className={`${STUDIO_PLATE} studio-plaque-rise field-box flex items-end gap-2 rounded-[22px] px-3 py-2.5`}
    >
      <textarea
        ref={fieldRef}
        id="story-studio-post-text"
        aria-label={label}
        value={value}
        rows={3}
        placeholder={translate(lang, 'story.studio.postText.placeholder')}
        onInput={(event) => onChange(event.currentTarget.value)}
        className="max-h-[40dvh] min-h-11 flex-1 resize-none bg-transparent py-2 text-body outline-none"
        style={{ color: 'var(--color-ios-ink)' }}
      />
      <MeeshyGlassButton
        label={translate(lang, 'story.studio.postText.done')}
        glyph={<GlyphSvg glyph={GLYPHS.check} size={18} />}
        size={44}
        tone="theme"
        kind="active"
        className="btn-press shrink-0"
        data={{ 'data-story-post-text-done': '' }}
        onPress={onClose}
      />
    </MeeshyGlass>
  );
}
