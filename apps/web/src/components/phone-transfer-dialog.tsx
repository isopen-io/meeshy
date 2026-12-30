import { useState } from 'react';

import { Avatar } from '@/components/avatar';
import { FormDialog, FormDialogSubmit } from '@/components/form-dialog';
import { SmsCodeField } from '@/components/sms-code-field';
import type { PhoneOwnerInfo } from '@/lib/api/auth';
import { httpTransport } from '@/lib/api/client';
import { createPhoneRecoveryClient, type PhoneRecoveryClient, type TransferRequest } from '@/lib/api/phone-recovery';
import { loadPhoneRecoveryCatalog, translatePhoneRecovery } from '@/lib/i18n-phone-recovery-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { phoneRecoveryRefusal, resolvePhoneRecovery, type PhoneRecoveryRefusal } from '@/lib/view/phone-recovery-feedback';
import { Link } from '@/routes/route-table';

/**
 * **LE NUMÉRO EST DÉJÀ RATTACHÉ À UN COMPTE : TROIS SORTIES, PAS UNE PHRASE** (#6650) — se connecter à ce compte, le
 * reprendre en prouvant par SMS qu'on tient ce numéro, ou en saisir un autre. Du détenteur, seuls les traits que la
 * passerelle masque elle-même se montrent, avec ses
 * initiales. Ce que l'autre compte perd se dit avant la demande ET avant la confirmation (#26845). Le jeton rendu ne quitte pas l'écran d'inscription, qui rejoue son envoi.
 */

export type PhoneTransferDeps = Pick<PhoneRecoveryClient, 'initiateTransfer' | 'verifyTransfer'>;

const defaultDeps: PhoneTransferDeps = createPhoneRecoveryClient({ transport: httpTransport });

/** Les textes de la reprise : l'hôte les attend avant d'ouvrir la modale. */
export const preparePhoneTransfer = (language: InterfaceLanguage): Promise<unknown> => loadPhoneRecoveryCatalog(language);

/** Revendiquer une adresse et emporter un numéro repris s'excluent : la passerelle refuse les deux ensemble. */
export const claimWithTransferRefusal = (language: InterfaceLanguage): string => translatePhoneRecovery(language, 'phoneRecovery.transfer.claim');

export function PhoneTransferDialog({
  language,
  owner,
  request,
  online,
  expired,
  deps = defaultDeps,
  onProven,
  onClose,
}: {
  readonly language: InterfaceLanguage;
  readonly owner: PhoneOwnerInfo;
  readonly request: TransferRequest;
  readonly online: boolean;
  /** La reprise prouvée a été refusée à l'inscription : son jeton a vécu, un nouveau code est nécessaire. */
  readonly expired: boolean;
  readonly deps?: PhoneTransferDeps | undefined;
  readonly onProven: (transferToken: string) => void;
  readonly onClose: () => void;
}) {
  const [transferId, setTransferId] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<PhoneRecoveryRefusal | null>(() => (expired ? phoneRecoveryRefusal('session-expired', language) : null));

  const submit = async () => {
    if (busy || !online || (transferId !== null && code.length !== 6)) return;
    setBusy(true);
    setRefusal(null);
    const outcome = resolvePhoneRecovery(transferId === null ? await deps.initiateTransfer(request) : await deps.verifyTransfer({ transferId, code }), language);
    setBusy(false);
    if (outcome.kind === 'transfer') setTransferId(outcome.transferId);
    else if (outcome.kind === 'transfer-token') onProven(outcome.transferToken);
    else if ('message' in outcome) {
      setRefusal(outcome);
      setCode('');
      if (outcome.kind === 'session-expired' || outcome.kind === 'attempts-exhausted') setTransferId(null);
    }
  };

  const codeError = refusal?.kind === 'invalid-code' ? refusal.message : undefined;

  return (
    <FormDialog
      title={translatePhoneRecovery(language, 'phoneRecovery.transfer.title')}
      closeLabel={translatePhoneRecovery(language, 'phoneRecovery.transfer.otherNumber')}
      onClose={onClose}
      onSubmit={() => void submit()}
      submit={
        <FormDialogSubmit
          mark={{ 'data-phone-transfer-submit': '' }}
          label={translatePhoneRecovery(language, transferId === null ? 'phoneRecovery.transfer.action' : 'phoneRecovery.verify')}
          ready={online && (transferId === null || code.length === 6)}
          busy={busy}
        />
      }
    >
      <div className="flex items-center gap-3" data-phone-transfer-owner>
        <Avatar initials={owner.maskedDisplayName.slice(0, 1).toUpperCase()} color="var(--color-ios-brand)" size={40} />
        <div className="grid min-w-0">
          <span className="truncate text-body font-semibold">{owner.maskedDisplayName}</span>
          <span dir="ltr" className="truncate text-caption" style={{ color: 'var(--color-ios-ink-2)' }}>
            @{owner.maskedUsername} · {owner.maskedEmail}
          </span>
        </div>
      </div>
      <p className="text-body" style={{ color: 'var(--color-ios-ink-2)' }}>
        {translatePhoneRecovery(language, 'phoneRecovery.transfer.body')}
      </p>
      {transferId === null ? (
        <Link to="login" className="btn-press inline-flex min-h-11 items-center justify-self-start text-caption font-semibold" style={{ color: 'var(--color-ios-brand)' }}>
          {translatePhoneRecovery(language, 'phoneRecovery.transfer.signIn')}
        </Link>
      ) : (
        <>
          <p role="status" className="text-body" style={{ color: 'var(--color-ios-ink-2)' }}>
            {translatePhoneRecovery(language, 'phoneRecovery.sent', { phone: `⁦${owner.phoneNumber}⁩` })}
          </p>
          <SmsCodeField id="phone-transfer-code" label={translatePhoneRecovery(language, 'phoneRecovery.code')} value={code} onValue={setCode} error={codeError} />
        </>
      )}
      {!online ? (
        <p role="status" className="text-caption" style={{ color: 'var(--color-ios-ink-2)' }}>
          {translatePhoneRecovery(language, 'phoneRecovery.error.offline')}
        </p>
      ) : refusal === null || codeError !== undefined ? null : (
        <p role="alert" className="text-caption" style={{ color: 'var(--ios-error)' }}>
          {refusal.message}
        </p>
      )}
    </FormDialog>
  );
}

/**
 * **LE COMPTE EST NÉ, LE NUMÉRO N'A PAS SUIVI** (#26845) — l'inscription n'est pas perdue : l'écran le dit, et mène au
 * profil où un numéro s'ajoute avec sa propre preuve.
 */
export function PhoneNotMovedDialog({ language, onAdd, onContinue }: { readonly language: InterfaceLanguage; readonly onAdd: () => void; readonly onContinue: () => void }) {
  return (
    <FormDialog
      title={translatePhoneRecovery(language, 'phoneRecovery.transfer.notMoved')}
      closeLabel={translatePhoneRecovery(language, 'phoneRecovery.transfer.continue')}
      closeMark={{ 'data-phone-not-moved': '' }}
      onClose={onContinue}
      onSubmit={onAdd}
      submit={<FormDialogSubmit label={translatePhoneRecovery(language, 'phoneRecovery.transfer.addNumber')} ready busy={false} />}
    >
      {null}
    </FormDialog>
  );
}
