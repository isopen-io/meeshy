import type { VoiceRightOutcome } from '@/lib/api/voice-rights';

/**
 * L'INVITE AU PREMIER VOCAL (#16352) — la loi, sans interface : quand la
 * passerelle ne peut pas transcrire un vocal faute de `voice-data`, on le
 * propose AVANT l'envoi, une fois par session et par compte. L'envoi n'en
 * dépend jamais : refus, panne, lecture muette ou accord sans réponse, le
 * vocal part. L'accord se règle avant l'envoi parce que la passerelle le lit
 * en traitant le vocal.
 *
 * En bout en bout, rien n'est demandé : le serveur n'y transcrit rien.
 */
export const CONSENT_WAITS_AT_MOST_MS = 2_000;

export type VoiceInviteAnswer = 'grant' | 'later';

export type VoiceConsentInviteDeps = {
  /** Le compte qui enregistre ses consentements ; `null` : visiteur ou démonstration, rien à demander. */
  readonly account: () => string | null;
  /** `true` si l'accord MANQUE ; un échec de lecture rend `false`, jamais un manque deviné. */
  readonly missing: () => Promise<boolean>;
  /** L'accord est déjà connu ici, sans rien lire : l'envoi n'attend rien. */
  readonly knownGranted?: () => boolean;
  readonly ask: () => Promise<VoiceInviteAnswer>;
  readonly grant: () => Promise<VoiceRightOutcome>;
  readonly onNotSaved: () => void;
  readonly waitAtMostMs?: number;
};

type SentPiece = { readonly file: { readonly type: string } };

const carriesVoice = (attachments: readonly SentPiece[]): boolean => attachments.some(({ file }) => file.type.startsWith('audio/'));

function within<T>(ms: number, work: Promise<T>, otherwise: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const silence = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(otherwise), ms);
  });
  return Promise.race([work.catch(() => otherwise), silence]).finally(() => clearTimeout(timer));
}

export type VoiceConsentInvite = {
  /** Ce qui doit se régler avant l'envoi ; `null` : l'envoi part tout de suite. Ne rejette jamais. */
  readonly before: (input: { readonly attachments: readonly SentPiece[]; readonly endToEnd: boolean }) => Promise<void> | null;
};

export function createVoiceConsentInvite(deps: VoiceConsentInviteDeps): VoiceConsentInvite {
  const invited = new Set<string>();
  const waitAtMostMs = deps.waitAtMostMs ?? CONSENT_WAITS_AT_MOST_MS;

  const propose = async (account: string): Promise<void> => {
    if (!(await within(waitAtMostMs, deps.missing(), false)) || invited.has(account)) return;
    invited.add(account);
    const answer = await deps.ask().catch((): VoiceInviteAnswer => 'later');
    if (answer === 'later') return;
    const outcome = await within<VoiceRightOutcome>(waitAtMostMs, deps.grant(), { status: 'refused' });
    if (outcome.status !== 'saved') deps.onNotSaved();
  };

  return {
    before: ({ attachments, endToEnd }) => {
      if (endToEnd || !carriesVoice(attachments)) return null;
      const account = deps.account();
      return account === null || invited.has(account) || deps.knownGranted?.() === true ? null : propose(account);
    },
  };
}
