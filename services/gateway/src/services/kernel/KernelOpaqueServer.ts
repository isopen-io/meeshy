/**
 * Le côté serveur d'OPAQUE (RFC 9807) pour My Kernel.
 *
 * Le serveur ne voit JAMAIS le code : il détient la clé OPRF (`serverSetup`) et
 * l'enregistrement OPAQUE de chaque porte (coffre, catégorie à code propre). Le
 * client et le serveur calculent ensemble une `export_key` que seul le client
 * connaît, et dont il dérive la clé qui enveloppe la clé maîtresse du coffre.
 * Sans ce serveur, aucun essai n'est possible : chaque essai passe donc par le
 * compteur (`KernelVaultService`).
 *
 * Implémentation : `@serenity-kit/opaque` (opaque-ke compilé en WebAssembly,
 * suite Ristretto255 + TripleDH/SHA-512, MIT). Le client iOS emploie le même
 * opaque-ke (4.x) par `packages/KernelOpaque` (UniFFI), avec la même suite.
 *
 * `KERNEL_OPAQUE_SERVER_SETUP` : à générer une fois par environnement
 * (`npx @serenity-kit/opaque create-server-setup`), à garder hors de la base
 * (gestionnaire de secrets, idéalement KMS). Le perdre rend tous les coffres
 * inouvrables ; le divulguer AVEC la base permet de tenter les codes hors ligne
 * (conception § 5.4). Sans lui, les routes Kernel répondent 503 (fail-closed).
 */
import * as opaque from '@serenity-kit/opaque';

/** L'identité serveur liée à chaque échange : un échange d'un autre service ne se rejoue pas ici. */
export const KERNEL_OPAQUE_SERVER_IDENTIFIER = 'meeshy-kernel';

/**
 * La taille en base64url des messages que dépose un client. La suite est
 * fixée (Ristretto255, TripleDH/SHA-512), donc chacune l'est aussi, quel que
 * soit le code : le client de la passerelle et le crate `packages/KernelOpaque`
 * (iOS et Android) sérialisent les mêmes structures d'opaque-ke 4.x.
 */
const MESSAGE_LENGTH = { registrationRequest: 43, registrationRecord: 256, startLoginRequest: 128, finishLoginRequest: 86 } as const;
export type KernelOpaqueMessage = keyof typeof MESSAGE_LENGTH;

export const hasOpaqueShape = (message: KernelOpaqueMessage, value: unknown): value is string =>
  typeof value === 'string' && value.length === MESSAGE_LENGTH[message] && /^[A-Za-z0-9_-]+$/.test(value);

export interface KernelOpaqueServer {
  createRegistrationResponse(credentialId: string, registrationRequest: string): Promise<string>;
  /** Un enregistrement illisible rendrait la porte inouvrable, et chaque essai compterait jusqu'à la destruction du coffre. */
  canReadRecord(registrationRecord: string): Promise<boolean>;
  startLogin(
    credentialId: string,
    registrationRecord: string,
    startLoginRequest: string
  ): Promise<{ loginResponse: string; serverLoginState: string }>;
  /** `true` si le client a prouvé le bon code, `false` sinon (jamais d'exception pour un mauvais code). */
  finishLogin(serverLoginState: string, finishLoginRequest: string): Promise<boolean>;
}

export function serenityKernelOpaqueServer(serverSetup: string): KernelOpaqueServer {
  const identifiers = { server: KERNEL_OPAQUE_SERVER_IDENTIFIER };
  return {
    async createRegistrationResponse(credentialId, registrationRequest) {
      await opaque.ready;
      return opaque.server.createRegistrationResponse({
        serverSetup,
        userIdentifier: credentialId,
        registrationRequest,
      }).registrationResponse;
    },
    async canReadRecord(registrationRecord) {
      await opaque.ready;
      const { startLoginRequest } = opaque.client.startLogin({ password: '' });
      try {
        opaque.server.startLogin({ serverSetup, userIdentifier: KERNEL_OPAQUE_SERVER_IDENTIFIER, registrationRecord, startLoginRequest, identifiers });
        return true;
      } catch {
        return false;
      }
    },
    async startLogin(credentialId, registrationRecord, startLoginRequest) {
      await opaque.ready;
      return opaque.server.startLogin({
        serverSetup,
        userIdentifier: credentialId,
        registrationRecord,
        startLoginRequest,
        identifiers,
      });
    },
    async finishLogin(serverLoginState, finishLoginRequest) {
      await opaque.ready;
      try {
        opaque.server.finishLogin({ serverLoginState, finishLoginRequest, identifiers });
        return true;
      } catch {
        return false;
      }
    },
  };
}

let processServer: KernelOpaqueServer | null | undefined;

/** L'instance du processus, `null` si `KERNEL_OPAQUE_SERVER_SETUP` manque : les routes répondent alors 503. */
export function processKernelOpaqueServer(): KernelOpaqueServer | null {
  if (processServer !== undefined) return processServer;
  const setup = process.env.KERNEL_OPAQUE_SERVER_SETUP?.trim();
  processServer = setup ? serenityKernelOpaqueServer(setup) : null;
  return processServer;
}

/**
 * L'identifiant de justificatif OPAQUE d'une porte : coffre et époque compris,
 * pour qu'un enregistrement d'un coffre détruit ne serve jamais au suivant.
 */
export function kernelCredentialId(vaultId: string, epoch: number, target: string): string {
  return `kernel:${vaultId}:${epoch}:${target}`;
}
