import { useRef, useState } from 'react';

import type { AdminSettableVisibility } from '@meeshy/shared/types/admin-publication-states';

import { translate } from '@/lib/i18n-catalog';
import { translateModerationVisibility } from '@/lib/i18n-moderation-visibility-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { audienceLabelKey } from '@/lib/stories/publication-audience';
import type { ReasonRule } from '@/lib/view/content-removal';

import { AudienceIcon } from './audience-icon';
import { ContentRemovalSheet } from './content-removal-sheet';
import { Sheet } from './sheet';

const NOTICE = { 'optional-told': 'moderationVisibility.reason.told', 'optional-silent': 'moderationVisibility.reason.notice' } as const;

/**
 * **« VISIBILITÉ… » DE LA MODÉRATION** (#26974) — le niveau d'abord, PUIS le motif, dans la feuille de motif commune.
 * `onConfirm` reçoit `null` quand aucun motif n'est écrit, ce que la règle du rang décide (`ReasonRule`).
 */
export function ModerationVisibilitySheet({
  audiences,
  reasonRule,
  busy = false,
  onConfirm,
  onCancel,
}: {
  readonly audiences: readonly AdminSettableVisibility[];
  readonly reasonRule: ReasonRule;
  readonly busy?: boolean;
  readonly onConfirm: (visibility: AdminSettableVisibility, reason: string | null) => void;
  readonly onCancel: () => void;
}) {
  const language = currentInterfaceLanguage();
  const [chosen, setChosen] = useState<AdminSettableVisibility | null>(null);
  /* La feuille des niveaux, remplacée par celle du motif, annonce encore sa fermeture APRÈS coup (le navigateur
     poste `close`, et Preact garde l'écouteur du nœud parti) : ce n'est pas une annulation. */
  const moved = useRef(false);

  if (chosen !== null) {
    return (
      <ContentRemovalSheet
        copy={{
          title: translateModerationVisibility(language, 'moderationVisibility.title', { audience: translate(language, audienceLabelKey(chosen)) }),
          label: translateModerationVisibility(language, reasonRule === 'required' ? 'moderationVisibility.reason' : 'moderationVisibility.reason.optional'),
          notice: reasonRule === 'required' ? translate(language, 'moderation.remove.reason.notice') : translateModerationVisibility(language, NOTICE[reasonRule]),
          confirm: translateModerationVisibility(language, 'moderationVisibility.accept'),
          optional: reasonRule !== 'required',
        }}
        busy={busy}
        onConfirm={(reason) => onConfirm(chosen, reason === '' ? null : reason)}
        onCancel={onCancel}
      />
    );
  }
  return (
    <Sheet title={translateModerationVisibility(language, 'moderationVisibility.choose')} presentation="bottom" onClose={() => (moved.current ? undefined : onCancel())}>
      {audiences.map((audience) => (
        <li key={audience}>
          <button
            type="button"
            data-moderation-audience={audience}
            onClick={() => {
              moved.current = true;
              setChosen(audience);
            }}
            className="btn-press flex w-full items-center gap-3 px-4 text-start text-body font-medium focus-visible:outline-2 focus-visible:-outline-offset-2"
            style={{ minHeight: 48, color: 'var(--color-ios-ink)', outlineColor: 'var(--color-ios-brand)' }}
          >
            <AudienceIcon visibility={audience} size={22} />
            <span data-moderation-audience-name>{translate(language, audienceLabelKey(audience))}</span>
          </button>
        </li>
      ))}
    </Sheet>
  );
}
