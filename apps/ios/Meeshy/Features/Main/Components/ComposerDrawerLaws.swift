import SwiftUI
import MeeshyUI

/// **Le tiroir du (+) reste ouvert pendant qu'on choisit** (#22110, tranche de
/// #21962). Une tuile qui rend une pièce — directement ou au retour d'un
/// sélecteur du système — laisse le tiroir ouvert : la pièce rejoint la zone
/// d'attachement et l'on peut en choisir une autre. Seule la tuile qui PREND
/// la place du tiroir le referme : la prise vocale occupe la rangée. Stickers
/// et emojis se choisissent dans leurs onglets, sans le quitter (#22112).
/// Testée dans `ComposerDrawerAfterPickTests`.
nonisolated enum ComposerDrawerAfterPick {
    static func keepsOpen(tile: ComposerAttachmentTileKind) -> Bool {
        switch tile {
        case .voice:
            return false
        case .photo, .camera, .file, .sources, .contact, .poll, .location:
            return true
        }
    }
}

/// **Le (+) porte le nombre de pièces jointes** (#22110). Le compte réunit les
/// pièces que la barre tient et celles que l'hôte garde chez lui (la
/// conversation rend les siennes dans sa propre zone). Zéro : aucune pastille,
/// et VoiceOver ne lit que l'action.
enum ComposerPlusBadge {
    static func count(allAttachments: [ComposerAttachment], hostPieces: Int = 0) -> Int {
        allAttachments.count + max(0, hostPieces)
    }

    static func accessibilityLabel(action: String, count: Int) -> String {
        guard count > 0 else { return action }
        let pieces = String.localizedStringWithFormat(
            String(localized: "composer.a11y.plusBadgeCount", bundle: .main), count
        )
        return "\(action), \(pieces)"
    }

    /// Le nom du (+) : ce qu'il fait (ouvrir le tiroir, ou rendre le clavier), puis le compte.
    static func buttonLabel(drawerOpen: Bool, count: Int) -> String {
        accessibilityLabel(
            action: drawerOpen
                ? String(localized: "composer.a11y.showKeyboard", defaultValue: "Afficher le clavier", bundle: .main)
                : String(localized: "composer.a11y.openAttachMenu", defaultValue: "Ouvrir le menu des pièces jointes", bundle: .main),
            count: count
        )
    }
}

/// La pastille du (+) — la pastille du kit (K41). Le compte est lu par le nom
/// du bouton, jamais en double.
struct ComposerPlusBadgeView: View {
    let count: Int
    let tint: Color

    var body: some View {
        ZStack {
            if count > 0 {
                MeeshyBadge(.count(count), surface: .solid, kind: .accent, tint: tint, size: .s18)
                    .offset(x: 4, y: -4)
                    .transition(.scale.combined(with: .opacity))
            }
        }
        .accessibilityHidden(true)
        .meeshyMotion(.rise, value: count)
    }
}
