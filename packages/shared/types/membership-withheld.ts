/**
 * POURQUOI UNE LEVÉE DE BANNISSEMENT NE REND PAS L'APPARTENANCE (#23621, #23654).
 *
 * Lever un bannissement lève TOUJOURS le bannissement ; rendre l'appartenance
 * est une seconde décision, que plusieurs lois peuvent retenir. La passerelle
 * sert alors `membershipWithheld { code, message, … }` à côté de
 * `membershipRestored: false`, et le modérateur lit la cause au lieu de croire
 * la personne réintégrée.
 *
 * Ce fichier porte les codes que la levée pose ELLE-MÊME et la phrase qu'un
 * client sans table affiche. Les refus de la PAIRE d'un tête-à-tête gardent
 * leurs codes d'origine (`E2EE_ERROR_CODES`, `DIRECT_PAIR_ERROR_CODES`,
 * `EXTERNAL_CONVERSATION_ERROR_CODES`) : ce sont les mêmes refus qu'aux portes
 * d'entrée, et un client qui les connaît déjà n'a rien à réapprendre.
 *
 * Les codes de communauté reprennent ceux des portes d'ajout
 * (`COMMUNITY_INVITE_FORBIDDEN`, `COMMUNITY_PARTICIPANT_NOT_ADDABLE`,
 * `COMMUNITY_ADDITION_BUDGET_EXCEEDED`, `COMMUNITY_MEMBERSHIP_UNVERIFIABLE`) :
 * la même cause porte le même mot, d'où qu'elle soit servie.
 */
export const MEMBERSHIP_WITHHELD_CODES = {
  /** La conversation est close ou obsolète : une levée de bannissement ne la rouvre pas. */
  CONVERSATION_CLOSED: 'CONVERSATION_CLOSED',
  /** L'état de la conversation n'a pas pu être relu après l'écriture : l'appartenance est retenue (fail-closed). */
  CONVERSATION_STATE_UNVERIFIABLE: 'CONVERSATION_STATE_UNVERIFIABLE',
  /** La communauté privée qui garde le salon refuse que ce modérateur y fasse entrer quelqu'un. */
  COMMUNITY_INVITE_FORBIDDEN: 'COMMUNITY_INVITE_FORBIDDEN',
  /** La personne ne peut plus entrer dans la communauté (compte indisponible, blocage). */
  COMMUNITY_PARTICIPANT_NOT_ADDABLE: 'COMMUNITY_PARTICIPANT_NOT_ADDABLE',
  /** Le budget des ajouts sans accord (celui du modérateur ou de la personne) est épuisé : `retryAfter` dit quand réessayer. */
  COMMUNITY_ADDITION_BUDGET_EXCEEDED: 'COMMUNITY_ADDITION_BUDGET_EXCEEDED',
  /** L'adhésion à la communauté a échoué : l'appartenance au salon est retenue, réessayer. */
  COMMUNITY_ADMISSION_FAILED: 'COMMUNITY_ADMISSION_FAILED',
  /** La personne a été retirée de la communauté pendant la levée. */
  COMMUNITY_MEMBERSHIP_WITHDRAWN: 'COMMUNITY_MEMBERSHIP_WITHDRAWN',
  /** L'appartenance à la communauté n'a pas pu être relue après l'écriture (fail-closed). */
  COMMUNITY_MEMBERSHIP_UNVERIFIABLE: 'COMMUNITY_MEMBERSHIP_UNVERIFIABLE',
} as const;

export type MembershipWithheldCode = (typeof MEMBERSHIP_WITHHELD_CODES)[keyof typeof MEMBERSHIP_WITHHELD_CODES];

/** La phrase servie en `message`, pour un client qui ne traduit pas encore le code (#9223). */
export const MEMBERSHIP_WITHHELD_MESSAGES: { readonly [K in MembershipWithheldCode]: string } = {
  CONVERSATION_CLOSED: 'The ban is lifted, but this conversation is closed: membership cannot be given back.',
  CONVERSATION_STATE_UNVERIFIABLE: 'The ban is lifted, but the conversation could not be checked: membership was not given back. Try again.',
  COMMUNITY_INVITE_FORBIDDEN: 'The ban is lifted, but only admins and moderators of this private community can bring people back into it.',
  COMMUNITY_PARTICIPANT_NOT_ADDABLE: 'The ban is lifted, but this person can no longer join the community that holds this conversation.',
  COMMUNITY_ADDITION_BUDGET_EXCEEDED: 'The ban is lifted, but too many community additions were made recently: membership was not given back. Try again later.',
  COMMUNITY_ADMISSION_FAILED: 'The ban is lifted, but joining the community failed: membership was not given back. Try again.',
  COMMUNITY_MEMBERSHIP_WITHDRAWN: 'The ban is lifted, but this person was removed from the community meanwhile: membership was not given back.',
  COMMUNITY_MEMBERSHIP_UNVERIFIABLE: 'The ban is lifted, but community membership could not be checked: membership was not given back. Try again.',
};
