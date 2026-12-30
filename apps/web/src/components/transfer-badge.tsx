import { useSyncExternalStore, type ReactElement } from 'react';

import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { downloadProgressStore } from '@/lib/media/download-progress';
import { abortSend } from '@/lib/send/send-cancel';
import { sendProgressStore } from '@/lib/send/send-progress';
import { fileWeightLabel } from '@/lib/view/file-weight';

import { MeeshyProgressRing } from './kit/meeshy-progress-ring';

/**
 * LE DÉTAIL D'UN TRANSFERT, SUR LE CONTENU (#25141, directive porteur : « si le
 * contenu est lourd, le détail de l'upload doit se faire sur le contenu même,
 * tout comme son téléchargement ») — référence : `DownloadBadgeView.swift`. UNE
 * vue pour l'envoi ET l'enregistrement : un anneau, le pourcentage, « octets /
 * total » quand la place le permet, et toucher l'anneau ANNULE.
 *
 * `placement` — où la tuile le pose : `center` en bulle (anneau + octets sous
 * lui), `corner` en bas à droite en Focal/Script (anneau seul, les octets restent
 * dits au lecteur d'écran), `inline` dans une carte (audio, fichier). La
 * pastille de pied (`send-progress-pastille.tsx`) reste : elle porte l'accusé du
 * MESSAGE ; ceci porte la progression de la PIÈCE, hors de `.focal-meta` — donc
 * visible au repos, sans révélation de la rangée.
 */
export type TransferPlacement = 'center' | 'corner' | 'inline';

const DIAMETER: Readonly<Record<TransferPlacement, number>> = { center: 48, corner: 32, inline: 28 };

const WRAP: Readonly<Record<TransferPlacement, string>> = {
  center: 'pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-1.5',
  corner: 'pointer-events-none absolute bottom-1.5 end-1.5 z-10 flex items-center',
  inline: 'inline-flex shrink-0 items-center gap-1.5',
};

const BUTTON: Readonly<Record<TransferPlacement, string>> = {
  center: 'pointer-events-auto absolute -inset-2 rounded-full',
  corner: 'pointer-events-auto absolute -inset-2 rounded-full',
  inline: 'pointer-events-auto absolute -inset-2 rounded-full',
};

export function TransferBadge({
  percent,
  sent,
  total,
  label,
  placement,
  cancelLabel,
  onCancel,
}: {
  /** `null` ⇒ indéterminé (flux sans longueur). */
  readonly percent: number | null;
  readonly sent?: number;
  readonly total?: number;
  readonly label: string;
  readonly placement: TransferPlacement;
  readonly cancelLabel?: string;
  readonly onCancel?: () => void;
}): ReactElement {
  const language = currentInterfaceLanguage();
  const known = percent !== null && sent !== undefined && total !== undefined && total > 0;
  const bytes = known ? `${fileWeightLabel(sent, language)} / ${fileWeightLabel(total, language)}` : undefined;
  const diameter = DIAMETER[placement];
  return (
    <span data-transfer-badge="" data-placement={placement} className={WRAP[placement]}>
      <span className="relative inline-grid place-items-center" style={{ width: diameter, height: diameter }}>
        <MeeshyProgressRing
          progress={percent === null ? null : percent / 100}
          label={label}
          diameter={diameter}
          showsPercent
          scrim
          busyText={label}
          {...(bytes === undefined ? {} : { valueText: bytes })}
        />
        {onCancel === undefined || cancelLabel === undefined ? null : (
          <button
            type="button"
            data-transfer-cancel=""
            aria-label={cancelLabel}
            className={`${BUTTON[placement]} active:opacity-80`}
            onClick={(event) => {
              /* dans la carte d'un fichier (un lien), annuler n'ouvre rien */
              event.preventDefault();
              event.stopPropagation();
              onCancel();
            }}
          />
        )}
      </span>
      {bytes !== undefined && placement === 'center' ? (
        <span
          aria-hidden="true"
          data-transfer-bytes=""
          className="rounded-full px-2 py-0.5 text-time font-semibold text-on-media"
          style={{ backgroundColor: 'var(--color-scrim)' }}
        >
          {bytes}
        </span>
      ) : null}
    </span>
  );
}

const NONE = -2;
const INDETERMINATE = -1;

const subscribe = (notify: () => void): (() => void) => {
  const offSend = sendProgressStore.subscribe(notify);
  const offDownload = downloadProgressStore.subscribe(notify);
  return () => {
    offSend();
    offDownload();
  };
};

/** Le pourcentage entier de CETTE pièce (envoi d'abord, sinon enregistrement) — la seule valeur qui redessine la tuile. Une pièce qui se compresse n'en a pas. */
function snapshotOf(attachmentId: string): number {
  const piece = sendProgressStore.getState().pieces[attachmentId];
  if (piece !== undefined) return piece.isPreparing === true ? INDETERMINATE : Math.round((piece.sent / piece.total) * 100);
  const entry = downloadProgressStore.getState().entries[attachmentId];
  if (entry === undefined) return NONE;
  return entry.fraction === null ? INDETERMINATE : Math.round(entry.fraction * 100);
}

/**
 * LE TRANSFERT D'UNE PIÈCE, LU PAR PIÈCE (#25141) — `null` quand la pièce ne
 * transfère rien : la tuile le pose sans condition, et seule la tuile dont le
 * pourcentage change se redessine (le snapshot est un entier).
 */
export function PieceTransfer({
  attachmentId,
  placement,
  isCancellable = true,
}: {
  readonly attachmentId: string;
  readonly placement: TransferPlacement;
  /** Dans la feuille d'envoi, la croix de la tuile annule le fichier (#26814) : le cercle n'y a pas de geste. */
  readonly isCancellable?: boolean;
}): ReactElement | null {
  const read = (): number => snapshotOf(attachmentId);
  const percent = useSyncExternalStore(subscribe, read, read);
  if (percent === NONE) return null;
  const language = currentInterfaceLanguage();
  const piece = sendProgressStore.getState().pieces[attachmentId];
  if (piece !== undefined) {
    return (
      <TransferBadge
        percent={percent === INDETERMINATE ? null : percent}
        sent={piece.sent}
        total={piece.total}
        label={translate(language, 'message.status.sending')}
        placement={placement}
        {...(isCancellable ? { cancelLabel: translate(language, 'transfer.upload.cancel'), onCancel: () => void abortSend(piece.clientMessageId) } : {})}
      />
    );
  }
  const entry = downloadProgressStore.getState().entries[attachmentId];
  const percentOrNull = percent === INDETERMINATE ? null : percent;
  return (
    <TransferBadge
      percent={percentOrNull}
      {...(entry !== undefined && entry.total > 0 && percentOrNull !== null ? { sent: (entry.total * percentOrNull) / 100, total: entry.total } : {})}
      label={translate(language, 'transfer.download.label')}
      placement={placement}
      cancelLabel={translate(language, 'transfer.download.cancel')}
      onCancel={() => downloadProgressStore.getState().cancel(attachmentId)}
    />
  );
}
