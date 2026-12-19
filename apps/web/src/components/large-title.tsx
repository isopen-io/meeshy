/**
 * **LE GRAND TITRE D'UN ÉCRAN RACINE — IL NE CÈDE SA PLACE À PERSONNE**
 * (#24573, directive porteur du 2026-12-18).
 *
 * « La barre header où on lit Chats et Feeds avec les boutons à droite doit
 * toujours rester visible. C'est la barre des stories qui doit se réduire. »
 * Jusqu'à ce lot, ce créneau s'appelait `RailTitleSlot` et portait une
 * bascule : le contenu défilé, le titre partait (`opacity: 0`, `aria-hidden`)
 * et la bande compacte du rail prenait sa place (#6103, D-36). Le titre ne
 * bascule plus rien — il est lu, peint et annoncé à toute position de
 * défilement — et la bande a sa rangée, sous l'en-tête
 * (`components/pinned-rail-band.tsx`).
 *
 * Ce qui reste ici est ce qui n'a jamais dépendu de la bande : la hauteur du
 * créneau et le rétrécissement du titre.
 *
 * - **la hauteur** : `LARGE_TITLE_SLOT` (44) est la cible tactile des portes
 *   qui partagent la rangée. Le créneau la déclare lui-même pour que la rangée
 *   garde sa hauteur sur un écran qui n'aurait aucune porte ;
 * - **le rétrécissement** : voir le commentaire de `fontSize`.
 *
 * Miroir du titre de `CollapsibleHeader` (`MeeshyUI/Navigation`), dont la
 * rangée « ne cède rien » depuis le même lot.
 */
export const LARGE_TITLE_SLOT = 44;

export function LargeTitle({ title }: { readonly title: string }) {
  return (
    <div
      data-title-slot
      className="flex min-w-0 flex-1 items-center"
      style={{ minHeight: LARGE_TITLE_SLOT, containerType: 'inline-size', ['--title-chars' as string]: title.length }}
    >
      <h1
        className="min-w-0 flex-1 truncate font-bold"
        style={{
          /* RÉTRÉCIR PLUTÔT QUE COUPER (#9221) — le `minimumScaleFactor(0.55)`
             d'iOS : à 360 px, trois actions de 44 px laissaient 160 px au titre,
             qui se lisait « Meeshy C… ». La taille suit la place du créneau
             (`cqi`) et la longueur du titre (0,6 em par caractère, la chasse du
             gras avec sa marge : 0,56 laissait « Meeshy Ch… » dans le gras de
             repli Arial, 0,582 mesuré — #10101), sans dépasser le grand titre ni
             descendre sous 55 % ; la troncature ne reste qu'en dernier recours. */
          fontSize: 'clamp(calc(var(--ios-text-large-title) * 0.55), calc(100cqi / (var(--title-chars) * 0.6)), var(--ios-text-large-title))',
          background: 'linear-gradient(90deg, var(--color-ios-brand), var(--color-ios-brand-deep))',
          WebkitBackgroundClip: 'text',
          backgroundClip: 'text',
          color: 'transparent',
        }}
      >
        {title}
      </h1>
    </div>
  );
}
