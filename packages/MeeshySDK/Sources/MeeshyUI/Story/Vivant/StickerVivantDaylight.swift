import SwiftUI
import MeeshySDK

// MARK: - Le ciel du moment de la journée (#23811)

/// **Quel moment le ciel montre** : celui que le sticker ÉCRIT, s'il est l'un
/// des six noms du lecteur — un Instant en direct le réécrit dans sa langue —,
/// sinon celui de l'heure que le dessin tient. Une saisie libre (« Goûter »)
/// s'écrit telle quelle, et le ciel suit l'heure.
enum StickerVivantDaylight {
    static func moment(written text: String?, hour: Int) -> StickerMomentOfDay {
        let written = text.map(folded) ?? ""
        return StickerMomentOfDay.allCases.first { folded(StickerInstantPrefill.momentName($0)) == written }
            ?? StickerMomentOfDay.of(hour: hour)
    }

    static func symbol(_ moment: StickerMomentOfDay) -> String {
        switch moment {
        case .aube: "sunrise.fill"
        case .matin, .midi, .apresMidi: "sun.max.fill"
        case .soir: "sunset.fill"
        case .nuit: "moon.stars.fill"
        }
    }

    /// La hauteur de l'astre dans le ciel, de 0 (l'horizon) à 1 (le zénith).
    static func height(_ moment: StickerMomentOfDay) -> CGFloat {
        switch moment {
        case .aube, .soir: 0.15
        case .matin, .apresMidi: 0.6
        case .midi: 1
        case .nuit: 0.75
        }
    }

    static func colors(_ moment: StickerMomentOfDay) -> [Color] {
        let hexes: [UInt32] = switch moment {
        case .aube: [0x818CF8, 0xF9A8D4, 0xFDBA74]
        case .matin: [0x38BDF8, 0x7DD3FC, 0xFDE68A]
        case .midi: [0x0284C7, 0x38BDF8, 0x7DD3FC]
        case .apresMidi: [0x3B82F6, 0x60A5FA, 0xFCD34D]
        case .soir: [0x4C1D95, 0xDB2777, 0xF97316]
        case .nuit: [0x0F172A, 0x1E1B4B, 0x312E81]
        }
        return hexes.map { StickerVivantInk.rgb($0) }
    }

    private static func folded(_ text: String) -> String {
        text.trimmingCharacters(in: .whitespacesAndNewlines)
            .folding(options: [.caseInsensitive, .diacriticInsensitive, .widthInsensitive], locale: nil)
    }
}

/// **Le ciel** : le dégradé du moment, l'astre à sa hauteur, le nom du moment
/// en grand, l'heure et le lieu dessous. En direct, le moment et l'heure sont
/// ceux de l'expéditeur, à son fuseau.
struct StickerVivantDaylightArt: View {
    let values: StickerVivantValues
    let hour: Int
    let side: CGFloat

    var body: some View {
        let moment = StickerVivantDaylight.moment(written: values(.moment), hour: hour)
        VStack(spacing: side * 0.012) {
            Image(systemName: StickerVivantDaylight.symbol(moment))
                .symbolRenderingMode(.multicolor)
                .font(StickerVivantInk.font(side * 0.22, .bold))
                .padding(.top, side * 0.16 * (1 - StickerVivantDaylight.height(moment)))
            StickerVivantLine(text: values(.moment) ?? StickerInstantPrefill.momentName(moment),
                              size: side * 0.14, weight: .heavy, color: .white)
            if let heure = values(.heure) {
                StickerVivantLine(text: heure, size: side * 0.08, weight: .semibold, color: .white.opacity(0.9))
            }
            if let lieu = values(.lieu) {
                Label(lieu, systemImage: "location.fill")
                    .font(StickerVivantInk.font(side * 0.055, .semibold))
                    .foregroundStyle(Color.white.opacity(0.85))
                    .lineLimit(1)
                    .minimumScaleFactor(0.5)
            }
            Spacer(minLength: 0)
        }
        .padding(side * 0.06)
        .frame(width: side * 0.86, height: side * 0.86)
        .background(
            RoundedRectangle(cornerRadius: side * 0.16, style: .continuous)
                .fill(LinearGradient(colors: StickerVivantDaylight.colors(moment), startPoint: .top, endPoint: .bottom))
        )
        .shadow(color: .black.opacity(0.2), radius: side * 0.025, y: side * 0.012)
    }
}
