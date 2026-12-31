import { useState, type FormEvent } from 'react';

import { SECTION_CARD_STYLE } from '@/components/grouped-section';
import { Sheet } from '@/components/sheet';
import { TRACKING_NAME_MAX, TRACKING_UTM_MAX, todayDay, trackingLinkEditDraft, trackingLinkPatch, type MyTrackingLink, type TrackingLinkEditDraft, type TrackingLinkPatch } from '@/lib/api/my-tracking-links';
import { translate } from '@/lib/i18n-catalog';
import { translateLinkFamilies } from '@/lib/i18n-link-families-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { Field, SubmitButton } from '@/routes/link-family-form';

/**
 * **MODIFIER UN LIEN DE SUIVI** — miroir `TrackingLinkEditSheet.swift` : nom,
 * campagne, source, support et échéance, sur le PATCH que la fiche emploie déjà
 * pour la bascule. Seul ce qui a changé part ; la feuille se ferme à
 * l'enregistrement, la fiche annonce l'issue (optimiste, retour arrière).
 */
export function TrackingLinkEditSheet({
  language,
  link,
  onSave,
  onClose,
}: {
  readonly language: InterfaceLanguage;
  readonly link: MyTrackingLink;
  readonly onSave: (patch: TrackingLinkPatch) => void;
  readonly onClose: () => void;
}) {
  const [draft, setDraft] = useState<TrackingLinkEditDraft>(() => trackingLinkEditDraft(link));
  const edit = (field: keyof TrackingLinkEditDraft, value: string) => setDraft((current) => ({ ...current, [field]: value }));
  const patch = trackingLinkPatch(link, draft);
  const unchanged = Object.keys(patch).length === 0;
  const kept = trackingLinkEditDraft(link).expiresOn;
  const earliest = kept !== '' && kept < todayDay() ? kept : todayDay();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (unchanged) return;
    onSave(patch);
  };
  return (
    <Sheet
      title={translateLinkFamilies(language, 'linkFamilies.tracking.edit.title')}
      presentation="centered"
      bodyAs="div"
      closeLabel={translate(language, 'common.cancel')}
      dialogData={{ 'data-tracking-edit-sheet': '' }}
      onClose={onClose}
    >
      <form data-tracking-edit className="grid gap-4 px-4 pb-4 pt-1" onSubmit={submit}>
        <div className="grid divide-y overflow-hidden rounded-card" style={SECTION_CARD_STYLE}>
          <Field id="tracking-edit-name" maxLength={TRACKING_NAME_MAX} label={translateLinkFamilies(language, 'links.create.name')} placeholder={translateLinkFamilies(language, 'linkFamilies.tracking.create.name.placeholder')} value={draft.name} onChange={(value) => edit('name', value)} />
          <Field id="tracking-edit-campaign" maxLength={TRACKING_UTM_MAX} label={translateLinkFamilies(language, 'linkFamilies.tracking.campaign')} placeholder={translateLinkFamilies(language, 'linkFamilies.tracking.create.campaign.placeholder')} value={draft.campaign} onChange={(value) => edit('campaign', value)} />
          <Field id="tracking-edit-source" maxLength={TRACKING_UTM_MAX} label={translateLinkFamilies(language, 'linkFamilies.tracking.source')} placeholder={translateLinkFamilies(language, 'linkFamilies.tracking.create.source.placeholder')} value={draft.source} onChange={(value) => edit('source', value)} />
          <Field id="tracking-edit-medium" maxLength={TRACKING_UTM_MAX} label={translateLinkFamilies(language, 'linkFamilies.tracking.medium')} placeholder={translateLinkFamilies(language, 'linkFamilies.tracking.create.medium.placeholder')} value={draft.medium} onChange={(value) => edit('medium', value)} />
          <Field id="tracking-edit-expires" type="date" min={earliest} label={translateLinkFamilies(language, 'linkFamilies.tracking.edit.expiresOn')} placeholder="" value={draft.expiresOn} onChange={(value) => edit('expiresOn', value)} />
        </div>
        <SubmitButton label={translateLinkFamilies(language, 'linkFamilies.save')} disabled={unchanged} />
      </form>
    </Sheet>
  );
}
