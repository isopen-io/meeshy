import SwiftUI
import MeeshySDK

/// L'ICÔNE DE BATTERIE QUI PORTE SON CHIFFRE (spec « Tu as la charge ? » § 3) : le niveau est écrit DANS la batterie,
/// jamais à côté, sans « % ». En charge, l'éclair se dessine d'abord et le chiffre par-dessus. Quand la loi des badges
/// d'avatar (`AvatarAdornments.battery.showsLevel`) dit que le chiffre ne se lirait plus, l'icône garde son remplissage
/// seul. Le dessin ne se mire pas en RTL (une batterie se remplit de gauche à droite partout), et l'icône est muette
/// pour VoiceOver : l'hôte dit le niveau dans son libellé.
///
/// Atome paramétré : il ne lit aucun état — le niveau, la charge, la teinte, la hauteur et la présence du chiffre lui
/// sont remis (`AvatarBadgeLayout.batteryIconHeight`, `batteryShowsLevel`).
public struct MeeshyBatteryLevelIcon: View, Equatable {
    public let level: Int
    public let charging: Bool
    public let tint: Color
    public let height: CGFloat
    /// Le chiffre ne se peint que là où la loi le dit lisible.
    public let showsNumber: Bool

    public init(level: Int, charging: Bool, tint: Color, height: CGFloat, showsNumber: Bool) {
        self.level = min(100, max(0, level))
        self.charging = charging
        self.tint = tint
        self.height = height
        self.showsNumber = showsNumber
    }

    /// La part remplie du corps, jamais nulle : une batterie à 0 garde un liseré de sa teinte.
    public static func fillFraction(level: Int) -> CGFloat {
        max(0.06, CGFloat(min(100, max(0, level))) / 100)
    }

    private var bodyWidth: CGFloat { height * CGFloat(AvatarAdornments.Law.batteryBodyAspect) }
    private var stroke: CGFloat { max(1, height * 0.09) }
    private var corner: CGFloat { height * 0.3 }

    public var body: some View {
        HStack(spacing: height * 0.06) {
            ZStack(alignment: .leading) {
                RoundedRectangle(cornerRadius: corner)
                    .fill(Color.black.opacity(0.45))
                RoundedRectangle(cornerRadius: max(1, corner - stroke))
                    .fill(tint)
                    .frame(width: max(0, (bodyWidth - stroke * 3) * Self.fillFraction(level: level)))
                    .padding(stroke * 1.5)
                RoundedRectangle(cornerRadius: corner)
                    .strokeBorder(Color.white.opacity(0.9), lineWidth: stroke)
                content
                    .frame(width: bodyWidth, height: height)
            }
            .frame(width: bodyWidth, height: height)
            RoundedRectangle(cornerRadius: stroke)
                .fill(Color.white.opacity(0.9))
                .frame(width: max(1.5, height * 0.12), height: height * 0.42)
        }
        .environment(\.layoutDirection, .leftToRight)
        .accessibilityHidden(true)
    }

    @ViewBuilder
    private var content: some View {
        ZStack {
            if charging {
                Image(systemName: "bolt.fill")
                    .resizable()
                    .scaledToFit()
                    .frame(height: height * 0.78)
                    .foregroundStyle(Color.white.opacity(showsNumber ? 0.45 : 0.95))
            }
            if showsNumber {
                Text(String(level))
                    .font(numberFont)
                    .monospacedDigit()
                    .lineLimit(1)
                    .minimumScaleFactor(0.6)
                    .foregroundStyle(Color.white)
                    .shadow(color: Color.black.opacity(0.75), radius: 0.6)
                    .padding(.horizontal, stroke * 2)
            }
        }
    }

    /// Le chiffre suit la hauteur de l'ICÔNE, pas la taille de texte de l'utilisateur : il doit tenir dans le corps
    /// dessiné, que le Dynamic Type agrandit déjà par la taille de l'avatar qui le porte.
    private var numberFont: Font {
        Font.system(size: height * 0.66, weight: .heavy, design: .rounded)
    }
}
