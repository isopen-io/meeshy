import type { FlatRowMode } from '@/lib/reading-mode/decision';
import { OWN_ROW_RAIL_WIDTH, ownRowRailInsetsOf } from '@/lib/reading-mode/metrics';

/**
 * LE FILET DE MES MESSAGES DANS LA RANGÉE PLATE (#25144, décision porteur du
 * 2026-12-20).
 *
 * La rangée plate n'a ni bulle, ni fond, ni alignement à droite : sans marque, un
 * fil Script ou Focal ne dit plus lesquels de ses messages sont les miens. Le
 * filet est une barre verticale de 2,5 px à l'attaque de la rangée, dans l'ACCENT
 * de la conversation — `var(--accent)`, jamais une couleur écrite ici — qui reste
 * CONTINUE sur toute la suite : elle traverse la marge entre deux rangées d'une
 * même suite, et se coupe entre deux suites, la respiration de tête de suite se
 * posant avant elle (`ownRowRailInsetsOf`). Miroir de `FocalOwnMarker.swift` (iOS)
 * et de `FlatRowOwnStripe.kt` (Android).
 *
 * **Un décor, jamais un contrôle.** `aria-hidden` : « c'est moi » est déjà dans le
 * libellé de la rangée (`composeMessageLabel`). `pointer-events: none` : la rangée
 * garde son appui long et son glissé jusqu'au bord de l'écran. Il se pose en
 * PROPRIÉTÉ LOGIQUE (`inset-inline-start`) : en lecture de droite à gauche, il
 * passe de l'autre côté avec le reste de la rangée.
 *
 * **Carré, pas arrondi** — à la différence du filet de citation (`QuoteRail`) : des
 * bouts arrondis pinceraient la barre à la jonction de deux rangées, là où elle doit
 * se lire d'un seul tenant.
 *
 * L'appelant fait de sa rangée le repère du filet (`position: relative`) et ne le
 * monte que pour MES messages ; un avis système n'a pas d'auteur et la rangée d'un
 * éphémère expiré ne dessine rien, ni l'un ni l'autre n'en portent.
 *
 * Écart assumé avec iOS et Android : leur rangée s'estompe (0,7) tant qu'un envoi
 * attend de partir (#25133) et le filet s'estompe avec elle. Le web n'a pas de tel
 * estompage de rangée — l'état « pas encore parti » se dit par l'horloge épinglée
 * (`data-pending-delivery`) — donc le filet reste plein ; si la rangée en reçoit un
 * un jour, le filet, enfant de la rangée, le suivra sans autre ligne.
 */
export function OwnRowRail({
  mode,
  head,
  tail,
}: {
  readonly mode: FlatRowMode;
  readonly head: boolean;
  readonly tail: boolean;
}) {
  return (
    <span
      aria-hidden
      data-own-rail
      className="pointer-events-none absolute"
      style={{
        ...ownRowRailInsetsOf(mode, { head, tail }),
        insetInlineStart: 0,
        inlineSize: OWN_ROW_RAIL_WIDTH,
        backgroundColor: 'var(--accent)',
      }}
    />
  );
}
