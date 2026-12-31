import type { AccountHold } from '@/lib/api/account-hold';

/** Une prise de compte de témoin : `leave()` joue le départ du compte pendant l'envoi. */
export function heldAccount(identity: string | null = 'u:a'): AccountHold & { readonly leave: () => void } {
  const controller = new AbortController();
  return { identity, signal: controller.signal, held: () => !controller.signal.aborted, leave: () => controller.abort() };
}
