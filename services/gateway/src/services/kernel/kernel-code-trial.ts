/**
 * Un nouveau code n'est posé qu'après avoir OUVERT une fois (#26067).
 *
 * Le serveur ne peut pas voir une enveloppe altérée : le bon code échouerait alors à chaque essai, jusqu'à
 * l'effacement du Kernel. Avant de remplacer l'ancien, l'appareil rejoue donc une ouverture sur CE qu'il propose, tel
 * que la passerelle l'a reçu, puis prouve qu'elle a abouti.
 *
 * Rien n'est stocké : le jeton d'essai porte, chiffrés, l'état de l'échange et l'empreinte de la proposition. La fin
 * n'écrit que ces octets-là. L'essai ne touche ni le compteur d'échecs ni le code en place.
 *
 * Il évalue pourtant un code au choix sous l'identifiant du code en vigueur : il pourrait donc servir à deviner celui-ci
 * sans être compté. D'où ses deux bornes, communes à `startCodeChange` : un dossier à code propre doit être ouvert
 * (`openedFolderKey`), et les routes limitent le nombre d'essais par compte (`codeChangeRateLimit`).
 */
import { createHash } from 'node:crypto';
import { KernelServiceError } from './kernel-errors';
import { hasOpaqueShape, type KernelOpaqueServer } from './KernelOpaqueServer';

export const KERNEL_CODE_TRIAL_MS = 2 * 60 * 1000;

/** Ce que la fin écrira : l'enregistrement, puis chaque clé enveloppée, dans un ordre fixe. */
export type KernelCodeProposal = { readonly credentialId: string; readonly registrationRecord: string; readonly sealed: readonly string[] };
export type KernelCodeProof = { readonly trialToken: string; readonly finishLoginRequest: string };
/** `wrappedKey` : la clé enveloppée telle que la passerelle l'a REÇUE ; c'est elle que l'appareil ouvre. */
export type KernelCodeTrial = {
  readonly wrappedKey: string;
  readonly loginResponse: string;
  readonly trialToken: string;
  readonly expiresAt: string;
  /** À la création : les clés de dossier REÇUES, que l'appareil ouvre toutes avant de finir (#26438). */
  readonly categories?: readonly { readonly category: string; readonly wrappedKey: string }[];
};

type Sealed = { readonly digest: string; readonly state: string; readonly until: number };

const refused = (reason: string) => new KernelServiceError('INVALID_INPUT', { reason });

const digestOf = ({ credentialId, registrationRecord, sealed }: KernelCodeProposal): string =>
  createHash('sha256').update(JSON.stringify([credentialId, registrationRecord, ...sealed]), 'utf8').digest('base64url');

/**
 * Retirer le code propre d'un dossier (#26438) : aucun code à éprouver, seulement la clé reçue, que l'appareil rouvre
 * avec sa clé maîtresse. `readCodeChange` est seul à produire cette proposition : partout ailleurs, l'enregistrement
 * est exigé avant l'essai comme avant l'écriture.
 */
const hasNoCode = (proposal: KernelCodeProposal): boolean => proposal.registrationRecord === '';

/** L'ouverture d'essai : la réponse OPAQUE, comme si le nouveau code était déjà posé. */
export async function startCodeTrial(opaque: KernelOpaqueServer, proposal: KernelCodeProposal, startLoginRequest: string, now: Date): Promise<KernelCodeTrial> {
  if (!hasNoCode(proposal) && !hasOpaqueShape('startLoginRequest', startLoginRequest)) throw refused('startLoginRequest');
  const started = hasNoCode(proposal)
    ? { loginResponse: '', serverLoginState: '' }
    : await opaque.startLogin(proposal.credentialId, proposal.registrationRecord, startLoginRequest).catch(() => { throw refused('opaque'); });
  const until = now.getTime() + KERNEL_CODE_TRIAL_MS;
  const content: Sealed = { digest: digestOf(proposal), state: started.serverLoginState, until };
  return { wrappedKey: proposal.sealed[0]!, loginResponse: started.loginResponse, trialToken: opaque.sealTrial(JSON.stringify(content)), expiresAt: new Date(until).toISOString() };
}

/** `undefined` : un client d'avant #26067 n'essaie rien, et pose son code comme il l'a toujours fait. */
export async function requireCodeTrial(opaque: KernelOpaqueServer, proposal: KernelCodeProposal, proof: KernelCodeProof | undefined, now: Date): Promise<void> {
  if (!proof) return;
  const content = opaque.openTrial(proof.trialToken);
  if (!content || (!hasNoCode(proposal) && !hasOpaqueShape('finishLoginRequest', proof.finishLoginRequest))) throw refused('trial');
  const { digest, state, until } = JSON.parse(content) as Sealed;
  if (until <= now.getTime()) throw refused('trial-expired');
  if (digest !== digestOf(proposal)) throw refused('trial');
  if (!hasNoCode(proposal) && !(await opaque.finishLogin(state, proof.finishLoginRequest))) throw refused('trial');
}

/** La preuve telle qu'elle arrive : absente chez un ancien client ; présente mais mal formée, elle se refuse. */
export function readCodeProof(value: unknown): KernelCodeProof | undefined {
  if (value === undefined || value === null) return undefined;
  const { trialToken, finishLoginRequest } = value as Record<string, unknown>;
  if (typeof trialToken !== 'string' || typeof finishLoginRequest !== 'string') throw refused('trial');
  return { trialToken, finishLoginRequest };
}
