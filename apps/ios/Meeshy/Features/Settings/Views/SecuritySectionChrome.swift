import SwiftUI
import MeeshySDK
import MeeshyUI

struct SecurityFieldIcon: View {
    let name: String
    let color: String

    init(_ name: String, color: String) {
        self.name = name
        self.color = color
    }

    var body: some View {
        Image(systemName: name)
            .font(.subheadline.weight(.medium))
            .foregroundStyle(Color(hex: color))
            .frame(width: MeeshyControlSize.small, height: MeeshyControlSize.small)
            .background(
                RoundedRectangle(cornerRadius: MeeshyRadius.xs)
                    .fill(Color(hex: color).opacity(MeeshyOpacity.light))
            )
    }
}

struct SecurityVerificationBadge: View {
    let verified: Bool

    var body: some View {
        Text(verified
             ? String(localized: "settings.security.verified", defaultValue: "Vérifié", bundle: .main)
             : String(localized: "settings.security.not_verified", defaultValue: "Non vérifié", bundle: .main))
            .font(.caption2.weight(.semibold))
            .foregroundColor(.white)
            .padding(.horizontal, MeeshySpacing.xsPlus)
            .padding(.vertical, MeeshySpacing.xxs)
            .background(Capsule().fill(verified ? MeeshyColors.success : MeeshyColors.warning))
            .accessibilityLabel(verified
                                ? String(localized: "settings.security.verified", defaultValue: "Vérifié", bundle: .main)
                                : String(localized: "settings.security.not_verified", defaultValue: "Non vérifié", bundle: .main))
    }
}

/// Le glyphe du bouton « Vérifier » d'un e-mail ou d'un numéro : le sceau au
/// repos, une progression pendant l'envoi, pour que le toucher se voie avant
/// que la passerelle réponde.
struct SecurityVerifyGlyph: View {
    let isSending: Bool

    var body: some View {
        if isSending {
            ProgressView()
                .controlSize(.mini)
                .accessibilityLabel(String(localized: "settings.security.verify.sending", defaultValue: "Envoi en cours…", bundle: .main))
        } else {
            Image(systemName: "checkmark.seal.fill")
                .font(.caption.weight(.semibold))
                .accessibilityHidden(true)
        }
    }
}

/// **Le ⋯ des Réglages** (#25634) : ce qu'on fait rarement quitte le repos et
/// se range derrière un disque de verre de 32 pt, dont le toucher s'étend à
/// 44 pt sans rien pousser. Le `Menu` système s'ancre au disque ; l'hôte
/// l'accompagne d'`accessibilityActions` sur sa rangée pour VoiceOver.
struct SettingsMoreMenu<Items: View>: View {
    let label: String
    let tint: Color
    @ViewBuilder let items: () -> Items

    var body: some View {
        Menu {
            items()
        } label: {
            MeeshyGlassButtonFace(systemImage: "ellipsis", size: .s32, tone: .theme, glyphTint: tint)
                .contentShape(Rectangle().inset(by: -MeeshyGlassButtonSize.s32.hitSlack))
        }
        .accessibilityLabel(label)
    }

    static var defaultLabel: String {
        String(localized: "friends.toolbar.more", defaultValue: "Plus d'options", bundle: .main)
    }
}

/// La marge de toucher INVISIBLE d'un bouton texte des Réglages (« Modifier »,
/// « Vérifier », « Renvoyer l'e-mail ») : il reste DESSINÉ à sa taille (≈ 32 pt)
/// et son toucher s'étend verticalement jusqu'à 44 pt. Vertical seulement : deux
/// boutons voisins sur la même ligne ne se chevauchent jamais.
nonisolated struct SettingsVerticalSlackShape: Shape {
    let slack: CGFloat

    /// Un bouton texte dessiné à 32 pt : 6 pt invisibles au-dessus et dessous.
    static let compactText = SettingsVerticalSlackShape(slack: MeeshyTapTarget.inset(forVisualSide: MeeshyControlSize.compact))

    func path(in rect: CGRect) -> Path {
        Path(rect.insetBy(dx: 0, dy: -slack))
    }
}
