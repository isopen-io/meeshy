import CoreGraphics
import MeeshyUI

/// **Les cotes de la barre de saisie** (#23181) : une barre plus
/// fine, dont le champ, le (+), Envoyer, le sticker suggéré et le micro partagent UNE cote —
/// celle de la puce de langue posée dans le champ. Le placeholder est plus petit que le texte.
nonisolated enum ComposerBarMetrics {
    static let controlSide: CGFloat = 36
    /// La largeur d'une porte DANS le champ (baguette, @) : les icônes se serrent (#24546) ; la cible garde
    /// 44 pt de haut. Le micro et la caméra en sont sortis (#25386).
    static let fieldDoorWidth: CGFloat = 26
    /// Le disque d'une porte du début du champ, à la hauteur de la pastille de langue.
    static let fieldDiscSide: CGFloat = 21
    /// L'écart entre la première porte du champ et son bord : plus que celui du dessus
    /// et du dessous, pour que l'icône ne colle pas à la bordure (#24699).
    static let fieldEdgeDoorGap: CGFloat = 10
    /// Le retrait de la baguette depuis le bord gauche du champ.
    static let fieldStartDoorPadding: CGFloat = fieldEdgeDoorGap - (fieldDoorWidth - fieldDiscSide) / 2
    /// L'écart entre (+), le champ et le bouton de droite (était 12 pt).
    static let rowSpacing: CGFloat = MeeshySpacing.xs
    /// L'écart entre (+) et le champ : plus large que `rowSpacing`, pour que (+) ne colle pas au champ (#25491).
    static let addFieldGap: CGFloat = MeeshySpacing.md
    /// La hauteur d'une porte posée au-dessus de (+), et l'écart entre elles : la place que le champ doit leur faire.
    static let aboveAddDoorHeight: CGFloat = 30
    static let aboveAddSpacing: CGFloat = MeeshySpacing.xs
    static let fieldMinHeight: CGFloat = controlSide
    static let fieldVerticalPadding: CGFloat = 4
    static let textSize: CGFloat = 16
    static let placeholderSize: CGFloat = 15
}

import SwiftUI

/// **Une ligne de texte tient dans la cote** : la ligne est centrée dans `controlSide`, et seul un texte
/// de plusieurs lignes fait grandir le champ. Un padding fixe autour de la ligne `callout` (~21 pt)
/// rendait 37 pt, plus haut que le (+).
struct ComposerFieldLineBox: ViewModifier {
    func body(content: Content) -> some View {
        content
            .padding(.vertical, ComposerBarMetrics.fieldVerticalPadding)
            .frame(minHeight: ComposerBarMetrics.fieldMinHeight)
    }
}
