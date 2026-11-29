/**
 * **Une coupure décidée par le SERVEUR se rattrape ; une coupure décidée par
 * l'app, non.** La loi, à UN endroit, pour les trois clients (#20823).
 *
 * ─── Pourquoi elle existe, et ce que `reconnection: true` ne couvre pas ─────
 *
 * Les trois bibliothèques Socket.IO ne relancent **rien** après une fermeture
 * décidée par la passerelle (`socket.disconnect(true)` : refus passager
 * d'authentification, plancher de version, redémarrage). C'est par conception,
 * et `reconnection: true` / `reconnectionAttempts: Infinity` n'y changent rien
 * — ces options gouvernent la perte de TRANSPORT, pas le départ voulu du
 * serveur. L'app doit donc réarmer elle-même.
 *
 * Et les fermetures que l'app provoque (`disconnect()` à la mise en
 * arrière-plan ou à la déconnexion) ne relancent JAMAIS : les relancer
 * rouvrirait un socket qu'elle vient de fermer exprès.
 *
 * ─── Les DEUX moitiés, et une seule était écrite ────────────────────────────
 *
 * 1. **le MOTIF de coupure** — « qui a fermé ? ». Les deux miroirs natifs
 *    l'expriment depuis toujours (`SocketDisconnectPolicy.swift`,
 *    `SocketDisconnectPolicy.kt`) ; **le web n'avait aucun miroir**, donc il ne
 *    rouvrait jamais : un onglet restait hors ligne jusqu'au prochain retour au
 *    premier plan ou au réseau.
 * 2. **le CODE du refus** — « faut-il rouvrir ? ». Mesuré : **aucune des trois
 *    plateformes ne l'exprimait.** Les deux natifs réarment sur tout motif
 *    serveur, y compris après `UPGRADE_REQUIRED` — ils s'en sortent parce qu'un
 *    écran « Mettre à jour » prend la main et arrête l'app, pas parce que la
 *    politique le dit. Le web n'a pas cet écran (mesuré : zéro occurrence
 *    d'`UPGRADE_REQUIRED` dans `apps/web/src`), donc chez lui réarmer sur ce
 *    code serait une boucle de reconnexion sans fin.
 *
 * > **L'issue de ce lot énonçait la seconde moitié comme « exactement ce que
 * > les deux miroirs natifs expriment ». C'est faux, et il faut le dire** :
 * > elle décrit une politique que personne n'implémente. La table vit donc ici,
 * > les trois clients ont vocation à la projeter, et la dette des deux natifs
 * > sur la seconde moitié est suivie par son issue.
 */

/**
 * Les motifs qui disent « la passerelle a fermé, la bibliothèque ne rattrapera
 * pas ».
 *
 * Trois orthographes pour deux bibliothèques, et ce n'est pas une redondance :
 * `socket.io-client` (web) et le client Java (Android) disent
 * `io server disconnect`, Socket.IO-Swift dit `Got Disconnect`, et
 * `Reconnect Failed` est l'épuisement d'une boucle bornée — un état d'où
 * personne ne repart tout seul.
 */
export const SERVER_CLOSED_DISCONNECT_REASONS: readonly string[] = [
  'io server disconnect',
  'Got Disconnect',
  'Reconnect Failed',
];

/**
 * Les codes après lesquels réarmer est FAUX — parce que rouvrir rejouerait le
 * même refus, indéfiniment, sans qu'aucun geste de l'utilisateur ne puisse
 * aider.
 *
 * La liste est FERMÉE, et c'est le bon sens de défaut : un code inconnu est
 * tenu pour PASSAGER, donc on réarme. Un refus passager qu'on ne rattrape pas
 * laisse un onglet muet pour toujours (le défaut que ce lot ferme) ; un refus
 * définitif qu'on rattrape coûte une boucle que le backoff borne à une
 * tentative toutes les 16 s. **Entre les deux, on choisit la boucle bornée** —
 * et tout code qui mérite l'autre arbitrage s'ajoute ici, nommément.
 */
export const RECONNECT_FORBIDDING_ERROR_CODES: readonly string[] = [
  /** #13954 — l'écran « Mettre à jour » prend la main ; le serveur refusera toujours. */
  'UPGRADE_REQUIRED',
  /** #10264 — suppression IRRÉVERSIBLE du compte du jeton présenté. */
  'ACCOUNT_DELETED',
  /** La session nommée par un jeton valide a été explicitement révoquée. */
  'SESSION_REVOKED',
  /** L'accès d'un invité a pris fin : son lien est échu… */
  'SHARE_LINK_EXPIRED',
  /** …ou révoqué. Rouvrir rejouerait le même refus à chaque tour. */
  'GUEST_ACCESS_REVOKED',
];

/** Le MOTIF dit-il que c'est à l'app de réarmer ? (Première moitié.) */
export const serverClosedTheSocket = (reason: string | null | undefined): boolean =>
  reason !== null && reason !== undefined && SERVER_CLOSED_DISCONNECT_REASONS.includes(reason);

/** Le CODE interdit-il de réarmer ? (Seconde moitié.) */
export const reconnectForbiddenByCode = (code: string | null | undefined): boolean =>
  code !== null && code !== undefined && RECONNECT_FORBIDDING_ERROR_CODES.includes(code);

/**
 * Le verdict COMPLET : faut-il réarmer après cette coupure ?
 *
 * `lastErrorCode` est le dernier code reçu sur `error` **avant** cette coupure,
 * et l'ordre compte : la passerelle émet `error` PUIS ferme. Un appelant qui ne
 * retient pas ce code ne peut pas appliquer la seconde moitié de la loi.
 */
export function socketShouldRearm(params: {
  readonly reason: string | null | undefined;
  /**
   * `undefined` est DÉCLARÉ, pas seulement toléré : `apps/web` compile sous
   * `exactOptionalPropertyTypes`, où un `?:` n'admet pas `undefined` EXPLICITE.
   * Un appelant qui tient le code dans une variable optionnelle le passe tel
   * quel, sans cast — c'est le cas de la fabrique web, et déclarer le type est
   * la seule réparation qui ne traverse pas la porte de typage.
   */
  readonly lastErrorCode?: string | null | undefined;
}): boolean {
  if (!serverClosedTheSocket(params.reason)) return false;
  return !reconnectForbiddenByCode(params.lastErrorCode);
}
