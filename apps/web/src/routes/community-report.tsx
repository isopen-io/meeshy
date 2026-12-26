import { useState } from 'react';

import { ReportSheet } from '@/components/report-sheet';
import { Sheet } from '@/components/sheet';
import type { CommunitySummary } from '@/lib/api/communities';
import type { CommunityReportOutcome, ReportReason } from '@/lib/api/reports';
import { translate } from '@/lib/i18n-catalog';
import { translateMembership } from '@/lib/i18n-community-membership-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { PRESS_FEEDBACK } from '@/lib/view/press-feedback';
import type { AnnouncementTone } from '@/lib/view/use-live-announcer';

/**
 * **LE MENU « PLUS » D'UNE COMMUNAUTÉ, ET SON SIGNALEMENT** (#21975) — miroir
 * du `headerMenu` d'Android (#21976) : « Signaler la communauté » ouvre la
 * feuille des motifs du signalement d'un compte (`ReportSheet`), titrée pour
 * la communauté. Choisir un motif EST la confirmation (#7187) ; la feuille se
 * ferme dès l'envoi, et l'issue se dit dans la pastille du détail.
 *
 * Chargée à la demande, comme la feuille Inviter : le détail ne paie ni ces
 * feuilles ni leurs motifs tant que personne n'ouvre « Plus ».
 */
export default function CommunityMoreSheet({
  community,
  language,
  report,
  keep = null,
  onClose,
  onSettled,
}: {
  readonly community: Pick<CommunitySummary, 'id' | 'name'>;
  readonly language: InterfaceLanguage;
  /** `null` ⇒ aucune entrée : le créateur ne signale pas la sienne. */
  readonly report: ((reason: ReportReason) => Promise<CommunityReportOutcome>) | null;
  /** « Ajouter au Kernel » (#26059) — son lien ; `null` ⇒ aucune entrée. */
  readonly keep?: { readonly label: string; readonly run: () => void } | null;
  readonly onClose: () => void;
  readonly onSettled: (text: string, tone: AnnouncementTone) => void;
}) {
  const [reporting, setReporting] = useState(false);
  const [busy, setBusy] = useState(false);

  const pick = (reason: ReportReason) => {
    if (busy || report === null) return;
    setBusy(true);
    void report(reason).then((outcome) => {
      setBusy(false);
      onClose();
      const notice = communityReportNotice(language, outcome);
      onSettled(notice.text, notice.tone);
    });
  };

  if (reporting) {
    return <ReportSheet name={community.name} title={translateMembership(language, 'community.report.title')} busy={busy} onPick={pick} onClose={onClose} />;
  }

  return (
    <Sheet title={community.name} presentation="bottom" onClose={onClose}>
      {keep === null ? null : (
        <MoreEntry
          probe={{ 'data-community-keep': '' }}
          label={keep.label}
          onSelect={() => {
            onClose();
            keep.run();
          }}
        />
      )}
      {report === null ? null : <MoreEntry probe={{ 'data-community-report-open': '' }} label={translateMembership(language, 'community.report.open')} onSelect={() => setReporting(true)} destructive />}
    </Sheet>
  );
}

function MoreEntry({ label, onSelect, probe, destructive = false }: { readonly label: string; readonly onSelect: () => void; readonly probe: Readonly<Record<`data-${string}`, string>>; readonly destructive?: boolean }) {
  return (
    <li>
      <button
        type="button"
        {...probe}
        onClick={onSelect}
        className={`${PRESS_FEEDBACK} flex w-full items-center rounded-chip px-4 text-body focus-visible:outline-2 focus-visible:outline-offset-2`}
        style={{ minHeight: 44, color: destructive ? 'var(--color-error)' : 'var(--color-ios-ink)', outlineColor: 'var(--color-ios-brand)' }}
      >
        {label}
      </button>
    </li>
  );
}

/** L'issue d'un signalement, dans la langue du lecteur : le débit n'est pas un échec, un 404 se dit « introuvable » sans dire pourquoi. */
export function communityReportNotice(language: InterfaceLanguage, outcome: CommunityReportOutcome): { readonly text: string; readonly tone: AnnouncementTone } {
  switch (outcome) {
    case 'done':
      return { text: translate(language, 'report.done'), tone: 'neutral' };
    case 'throttled':
      return { text: translate(language, 'report.throttled'), tone: 'error' };
    case 'offline':
      return { text: translate(language, 'discover.announce.offline'), tone: 'error' };
    case 'unreachable':
      return { text: translateMembership(language, 'community.report.notFound'), tone: 'error' };
    case 'failed':
      return { text: translate(language, 'report.failed'), tone: 'error' };
  }
}
