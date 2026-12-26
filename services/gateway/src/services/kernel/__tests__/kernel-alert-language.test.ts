/** Les courriels du Kernel s'adressent au propriétaire dans SA langue (#26091) : le rang le plus haut renseigné, dates comprises. */
import type { KernelAlertRequest } from '../KernelVaultService';
import { kernelNotices } from '../kernel-effects';

const AT = new Date('2026-12-04T11:00:00Z');

type Languages = { systemLanguage?: string | null; regionalLanguage?: string | null; customDestinationLanguage?: string | null; deviceLocale?: string | null };

function mailbox(languages: Languages) {
  const row = { email: 'awa@example.com', firstName: 'Awa', displayName: null, timezone: 'Europe/Paris', systemLanguage: null, regionalLanguage: null, customDestinationLanguage: null, deviceLocale: null, ...languages };
  const user = { findUnique: async ({ select }: { select: Record<string, boolean> }) => Object.fromEntries(Object.entries(row).filter(([column]) => select[column])) };
  const securityEvent = { create: async () => ({ id: 'marque' }), findFirst: async () => null, deleteMany: async () => ({ count: 0 }) };
  const sent: Array<{ language?: string; when?: string; retryAt?: string | null }> = [];
  const send = async (data: { language?: string }) => { sent.push(data); return { success: true }; };
  const notices = kernelNotices({ user, securityEvent } as never, { sendKernelAlertEmail: send, sendKernelInterruptedEmail: send } as never);
  return { sent, notices };
}

const alert: KernelAlertRequest = { userId: 'u', vaultId: 'v', email: 'offer-destroy', consecutiveFailures: 5, lockedUntil: null, destroyAt: 10, context: null, destroyToken: 'jeton', at: AT };

describe('la langue des courriels du Kernel', () => {
  it.each([
    [{ systemLanguage: 'es' }, 'es', 'diciembre'],
    [{ systemLanguage: 'de' }, 'de', 'Dezember'],
    [{ systemLanguage: 'ar' }, 'ar', 'ديسمبر'],
    [{ regionalLanguage: 'it' }, 'it', 'dicembre'],
    [{ deviceLocale: 'pt-BR' }, 'pt', 'dezembro'],
    [{ systemLanguage: 'ja' }, 'en', 'December'],
    [{}, 'en', 'December'],
  ] as ReadonlyArray<readonly [Languages, string, string]>)('%p se lit en %s', async (languages, language, month) => {
    const { sent, notices } = mailbox(languages);
    await notices.sendAlert(alert);
    await notices.sendInterruptedNotice!({ userId: 'u', interruptions: 5, retryAt: AT, at: AT });
    expect(sent.map((mail) => mail.language)).toEqual([language, language]);
    expect(sent[0].when).toContain(month);
    expect(sent[1].retryAt).toContain(month);
  });
});
