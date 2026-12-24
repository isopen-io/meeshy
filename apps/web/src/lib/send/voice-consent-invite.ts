import type { VoiceRightOutcome } from '@/lib/api/voice-rights';

/**
 * L'INVITE AU PREMIER VOCAL (#16352) — la loi, sans interface : quand on SAIT
 * que l'accord `voice-data` manque, on le propose avant l'envoi, une fois par
 * session et par compte. L'envoi n'en dépend jamais : refus, panne ou accord
 * sans réponse, le vocal part. L'accord se règle avant l'envoi parce que la
 * passerelle le lit en traitant le vocal.
 *
 * En bout en bout, rien n'est demandé : le serveur n'y transcrit rien.
 */
export const CONSENT_WAITS_AT_MOST_MS = 2_000;

export type VoiceConsentInviteDeps = {
  /** Le compte qui enregistre ses consentements ; `null` : visiteur ou démonstration, rien à demander. */
  readonly account: () => string | null;
  /** `true` si l'accord MANQUE, lu d'avance ; pas encore lu ou illisible rend `false`, jamais un manque deviné. */
  readonly knownMissing: () => boolean;
  /** Pose la question ; se règle quand on l'a refermée. `accept` enregistre l'accord, la question restant ouverte jusque-là. */
  readonly ask: (accept: () => Promise<void>) => Promise<void>;
  readonly grant: () => Promise<VoiceRightOutcome>;
  readonly onNotSaved: () => void;
  readonly waitAtMostMs?: number;
};

type SentPiece = { readonly file: { readonly type: string } };

export const carriesVoice = (attachments: readonly SentPiece[]): boolean => attachments.some(({ file }) => file.type.startsWith('audio/'));

function within(ms: number, work: Promise<void>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const silence = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, ms);
  });
  return Promise.race([work, silence]).finally(() => clearTimeout(timer));
}

export type VoiceConsentInvite = {
  /** Ce qui doit se régler avant l'envoi ; `null` : l'envoi part tout de suite. Ne rejette jamais. */
  readonly before: (input: { readonly attachments: readonly SentPiece[]; readonly endToEnd: () => boolean }) => Promise<void> | null;
};

export function createVoiceConsentInvite(deps: VoiceConsentInviteDeps): VoiceConsentInvite {
  const invited = new Set<string>();
  const waitAtMostMs = deps.waitAtMostMs ?? CONSENT_WAITS_AT_MOST_MS;

  /**
   * L'accord est celui du compte à qui la question a été posée, dans une
   * conversation encore en clair : sinon rien ne s'écrit. On ne l'attend qu'un
   * temps ; seul un échec CONSTATÉ se dit, même s'il arrive après l'envoi.
   */
  const acceptFor = (account: string, endToEnd: () => boolean) => async (): Promise<void> => {
    if (deps.account() !== account || endToEnd()) return;
    const settled = deps.grant().then(
      ({ status }) => {
        if (status !== 'saved') deps.onNotSaved();
      },
      () => deps.onNotSaved(),
    );
    await within(waitAtMostMs, settled);
  };

  return {
    before: ({ attachments, endToEnd }) => {
      if (endToEnd() || !carriesVoice(attachments)) return null;
      const account = deps.account();
      if (account === null || invited.has(account) || !deps.knownMissing()) return null;
      invited.add(account);
      return deps.ask(acceptFor(account, endToEnd)).catch(() => undefined);
    },
  };
}
