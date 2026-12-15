import type { SignupPhoneRefusal } from '../signup-form';

/**
 * L'INSCRIPTION EN PHASES VIVANTES (#8288), ÉPURÉE (#23998) — ce qui est
 * VISIBLE, et quand.
 *
 * Directive porteur 2026-09-27 : « réagencer en 3–4 phases rapides ». Puis
 * directive porteur 2026-12-15 : « éviter trop d'information », « le chemin
 * le plus court avec le plus d'information ». Trois temps, dans l'ordre de
 * l'app iOS :
 *
 * | phase | ce qu'elle rend | ce qui l'ouvre |
 * |---|---|---|
 * | `phone` | le numéro en verre liquide, le pays | rien — dès l'ouverture |
 * | `email` | l'adresse | un numéro DONNÉ (présent et plausible) — il ne se passe plus (#9343) |
 * | `identity` | deux puces : `@pseudo` et la langue de lecture | une adresse cohérente |
 *
 * La carte « Votre compte », son code et son feu d'artifice (#8288) ont
 * quitté l'écran (D-252) : le compte se crée d'UN bouton, et la preuve de
 * l'adresse appartient à l'onboarding et au délai de grâce (#8238).
 *
 * **La monotonie de #6405 survit** : un champ paru ne disparaît jamais.
 * `nextSignupProgress` rend l'objet PRÉCÉDENT à l'identique quand rien ne
 * s'ouvre — l'écran dérive l'état pendant le rendu sans boucler.
 */

export type SignupProgress = {
  readonly emailShown: boolean;
  readonly identityShown: boolean;
};

export const INITIAL_SIGNUP_PROGRESS: SignupProgress = { emailShown: false, identityShown: false };

/** Ce que l'écran OBSERVE, à l'instant du rendu. */
export type SignupObservation = {
  /** Un numéro présent et plausible est saisi (`isPhoneValid`, `signup-form.ts`). */
  readonly phoneGiven: boolean;
  /** L'adresse passe `isEmailValid` — la MÊME loi que le bouton d'envoi. */
  readonly emailValid: boolean;
};

export function nextSignupProgress(previous: SignupProgress, observation: SignupObservation): SignupProgress {
  const emailShown = previous.emailShown || observation.phoneGiven;
  const identityShown = previous.identityShown || (emailShown && observation.emailValid);
  if (emailShown === previous.emailShown && identityShown === previous.identityShown) return previous;
  return { emailShown, identityShown };
}

export type SignupPhase = 'phone' | 'email' | 'identity';

export function signupPhase(progress: SignupProgress): SignupPhase {
  if (progress.identityShown) return 'identity';
  return progress.emailShown ? 'email' : 'phone';
}

/**
 * « CRÉER MON COMPTE » EST-IL ACTIF ? — présent dès l'ouverture, actif dès que les
 * puces sont parues et que le formulaire tient ses bornes, réseau compris.
 */
export function signupReady(input: { readonly progress: SignupProgress; readonly formReady: boolean }): boolean {
  return input.progress.identityShown && input.formReady;
}

/**
 * LA ZONE QUE LA PUCE `@pseudo` REPLIE EST-ELLE OUVERTE ? (#23998)
 *
 * Ouverte quand on l'a demandé — ou D'ELLE-MÊME dès qu'un de ses champs (nom
 * affiché, pseudo, mot de passe) porte un refus : un refus replié serait un
 * bouton éteint sans raison lisible. Tant que le refus tient, elle ne se
 * referme pas.
 */
export function identityEditorOpen(input: { readonly requested: boolean; readonly refused: boolean }): boolean {
  return input.requested || input.refused;
}

/**
 * LE REFUS DU NUMÉRO SE DIT-IL ? (#9343) — sous le champ, jamais pendant la
 * première frappe (« trop court » au troisième chiffre ne dirait rien d'utile),
 * mais dès que le champ a été QUITTÉ avec une saisie, qu'un envoi a été tenté,
 * ou qu'un numéro donné a été retiré — l'adresse, déjà parue, ne se referme
 * pas (#6405), et l'inscription doit alors dire pourquoi elle ne part plus.
 */
export function phoneRefusalShown(input: {
  readonly refusal: SignupPhoneRefusal | null;
  readonly checked: boolean;
  readonly progress: SignupProgress;
}): boolean {
  return input.refusal !== null && (input.checked || input.progress.emailShown);
}
