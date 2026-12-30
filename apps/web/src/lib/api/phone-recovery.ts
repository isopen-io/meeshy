import * as authEndpoints from '@meeshy/shared/api/endpoints/auth';

import type { AuthTransport } from './auth';
import type { ApiResult } from './http';

/**
 * **LA VOIE TÉLÉPHONE DE L'ACCÈS AU COMPTE** (#6650) — mot de passe oublié par SMS (`routes/password-reset.ts`), et
 * reprise à l'inscription d'un numéro déjà rattaché (`routes/auth/phone-transfer.ts`).
 *
 * Un client à part, chargé avec l'écran qui s'en sert : il ne reçoit aucun magasin, parce qu'aucun de ces appels
 * n'ouvre de session. Chaque preuve (identité complète, code SMS) est jugée par la passerelle ; rien n'est gardé ici.
 */

/** Les traits que la passerelle MASQUE elle-même : l'écran les montre tels quels. */
export type MaskedAccount = { readonly displayName?: string; readonly username?: string; readonly email?: string };

export type PhoneNumber = { readonly phoneNumber: string; readonly countryCode: string };

export type TransferRequest = {
  readonly phoneNumber: string;
  readonly phoneCountryCode: string;
  readonly pendingUsername: string;
  readonly pendingEmail: string;
};

export function createPhoneRecoveryClient({ transport }: { readonly transport: AuthTransport }) {
  const post = <T,>(path: string, body: unknown): Promise<ApiResult<T>> => transport.request<T>({ method: 'POST', path, body });
  return {
    lookup: (input: PhoneNumber) => post<{ readonly tokenId: string; readonly maskedUserInfo: MaskedAccount }>(authEndpoints.forgotPasswordPhoneLookup, input),
    verifyIdentity: (input: { readonly tokenId: string; readonly fullUsername: string; readonly fullEmail: string }) =>
      post<{ readonly codeSent: boolean }>(authEndpoints.forgotPasswordPhoneVerifyIdentity, input),
    verifyCode: (input: { readonly tokenId: string; readonly code: string }) => post<{ readonly resetToken: string }>(authEndpoints.forgotPasswordPhoneVerifyCode, input),
    resendCode: (tokenId: string) => post<unknown>(authEndpoints.forgotPasswordPhoneResend, { tokenId }),
    initiateTransfer: (input: TransferRequest) => post<{ readonly transferId: string }>(authEndpoints.phoneTransferInitiateRegistration, input),
    verifyTransfer: (input: { readonly transferId: string; readonly code: string }) =>
      post<{ readonly verified: boolean; readonly transferToken: string }>(authEndpoints.phoneTransferVerifyRegistration, input),
  };
}

export type PhoneRecoveryClient = ReturnType<typeof createPhoneRecoveryClient>;
