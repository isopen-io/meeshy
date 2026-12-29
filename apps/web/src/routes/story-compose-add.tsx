import { useEffect, useRef } from 'react';

import { ComposerAttachmentPanel, type ComposerSceneSource } from '@/components/composer-attachment-panel';
import { MeeshyGlass } from '@/components/kit/meeshy-glass-tone';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { useBackDismiss } from '@/lib/view/use-back-dismiss';
import { STUDIO_PLATE } from '@/routes/story-compose-chrome';

/**
 * **LE PANNEAU DE LA PORTE « AJOUTER »** (#23033, jumelle de #22454 sur iOS) —
 * le studio monte LE composant de la barre de saisie (`ComposerAttachmentPanel`),
 * sans copie : seul le contenant change, une carte de verre posée à la place de
 * la rangée du socle, comme le texte du post. Ce qu'on y choisit se pose sur la
 * scène (`studioAddPlan`) au lieu de partir dans un message.
 *
 * Il n'y sert que ce qui a un effet sur une scène (loi 4) : Photos, Caméra,
 * Fichier, puis un lien, une mention, une publication (#26804, #26805,
 * #26806). Contact, Position et Sondage n'y ont pas de tuile ; Sticker et Emoji
 * viendront quand le studio saura poser un sticker (#9081), GIF quand le GIF
 * sera un objet de scène.
 *
 * Choisir referme le panneau ; Échap et le retour matériel aussi. La caméra
 * s'ouvre PAR-DESSUS lui : l'annuler y ramène, et la prise le referme.
 */
export function StudioAddPanel({
  lang,
  onAdd,
  onCamera,
  onClose,
  scene,
}: {
  readonly lang: InterfaceLanguage;
  readonly onAdd: (files: readonly File[]) => void;
  readonly onCamera: () => void;
  readonly onClose: () => void;
  /** Un lien, une mention, une publication — chacun ouvre son panneau. */
  readonly scene: readonly ComposerSceneSource[];
}) {
  const frameRef = useRef<HTMLDivElement | null>(null);
  useBackDismiss(onClose, { escape: true });

  useEffect(() => {
    frameRef.current?.querySelector<HTMLElement>('[data-composer-source] input, button[data-composer-source]')?.focus();
  }, []);

  const take = (files: readonly File[]) => {
    onClose();
    if (files.length > 0) onAdd(files);
  };

  return (
    <div ref={frameRef} data-story-studio-add aria-label={translate(lang, 'story.studio.add')} role="group" className={`${STUDIO_PLATE} studio-plaque-rise`}>
      <MeeshyGlass className="rounded-[22px]">
        <ComposerAttachmentPanel
          onPickPhotos={(files) => take([...(files ?? [])])}
          onPickCamera={take}
          onOpenCamera={onCamera}
          onPickFile={(files) => take([...(files ?? [])])}
          canLocate={false}
          scene={scene}
        />
      </MeeshyGlass>
    </div>
  );
}
