import SwiftUI
import MeeshySDK

// MARK: - Les Instants mesurés (#23432)

/// **La météo** : le ciel du temps qu'il fait, la température en grand, le lieu au pied.
struct StickerVivantWeatherArt: View {
    let values: StickerVivantValues
    let side: CGFloat

    var body: some View {
        VStack(spacing: side * 0.01) {
            Image(systemName: StickerVivantSky.symbol(values(.meteo)))
                .symbolRenderingMode(.multicolor)
                .font(StickerVivantInk.font(side * 0.26, .bold))
            StickerVivantLine(text: values(.temperature) ?? "", size: side * 0.2, weight: .heavy, color: .white)
            if let meteo = values(.meteo) {
                StickerVivantLine(text: meteo, size: side * 0.075, weight: .bold, color: .white.opacity(0.92))
            }
            if let lieu = values(.lieu) {
                Label(lieu, systemImage: "location.fill")
                    .font(StickerVivantInk.font(side * 0.055, .semibold))
                    .foregroundStyle(Color.white.opacity(0.8))
                    .lineLimit(1)
                    .minimumScaleFactor(0.5)
            }
        }
        .padding(side * 0.06)
        .frame(width: side * 0.86, height: side * 0.86)
        .background(
            RoundedRectangle(cornerRadius: side * 0.16, style: .continuous)
                .fill(LinearGradient(colors: [StickerVivantInk.rgb(0x38BDF8), StickerVivantInk.rgb(0x6366F1)],
                                     startPoint: .topLeading, endPoint: .bottomTrailing))
        )
        .shadow(color: .black.opacity(0.2), radius: side * 0.025, y: side * 0.012)
    }
}

/// **Le ciel d'une météo écrite** : le symbole du premier mot reconnu, dans les sept langues.
enum StickerVivantSky {
    private static let skies: [(symbol: String, words: [String])] = [
        ("cloud.bolt.rain.fill", ["orage", "storm", "thunder", "gewitter", "tormenta", "temporale", "tempestade", "عاصف"]),
        ("cloud.snow.fill", ["neige", "snow", "schnee", "nieve", "neve", "ثلج"]),
        ("cloud.rain.fill", ["pluie", "pluv", "rain", "regen", "lluvia", "pioggia", "chuva", "مطر"]),
        ("cloud.fog.fill", ["brouillard", "brume", "fog", "mist", "nebel", "niebla", "nebbia", "névoa", "ضباب"]),
        ("wind", ["vent", "wind", "viento", "vento", "رياح"]),
        ("cloud.sun.fill", ["nuag", "cloud", "wolk", "nub", "nuvol", "غائم"]),
        ("moon.stars.fill", ["nuit", "night", "nacht", "noche", "notte", "noite", "ليل"]),
    ]

    static func symbol(_ weather: String?) -> String {
        let text = (weather ?? "").lowercased()
        return skies.first { sky in sky.words.contains { text.contains($0) } }?.symbol ?? "sun.max.fill"
    }
}

/// **La pile** : remplie à son niveau, verte, ambre puis rouge, l'appareil au-dessus — et, en direct, le
/// réseau de l'expéditeur à côté de lui (#23815).
struct StickerVivantBatteryArt: View {
    let values: StickerVivantValues
    let side: CGFloat
    var network: LiveDeviceNetwork? = nil

    private let ink = StickerVivantInk.rgb(0x111827)

    var body: some View {
        let level = StickerVivantLevel.fraction(values(.batterie)) ?? 0
        VStack(spacing: side * 0.04) {
            if values(.appareil) != nil || network != nil {
                HStack(spacing: side * 0.03) {
                    if let appareil = values(.appareil) {
                        Label(appareil, systemImage: "iphone")
                    }
                    if let network {
                        Image(systemName: Self.symbol(network))
                    }
                }
                .font(StickerVivantInk.font(side * 0.065, .bold))
                .foregroundStyle(ink.opacity(0.7))
                .lineLimit(1)
                .minimumScaleFactor(0.5)
            }
            HStack(spacing: side * 0.015) {
                ZStack(alignment: .leading) {
                    RoundedRectangle(cornerRadius: side * 0.07, style: .continuous)
                        .strokeBorder(ink, lineWidth: side * 0.035)
                    RoundedRectangle(cornerRadius: side * 0.04, style: .continuous)
                        .fill(Self.color(level))
                        .frame(width: max(side * 0.62 * level, side * 0.04))
                        .padding(side * 0.05)
                    StickerVivantLine(text: values(.batterie) ?? "", size: side * 0.14, weight: .heavy, color: ink)
                        .frame(maxWidth: .infinity)
                }
                .frame(width: side * 0.72, height: side * 0.36)
                Capsule().fill(ink).frame(width: side * 0.05, height: side * 0.14)
            }
            if let texte = values(.texte) {
                StickerVivantLine(text: texte, size: side * 0.075, weight: .bold, color: ink, lines: 2)
            }
        }
        .padding(side * 0.05)
        .frame(width: side * 0.94, height: side * 0.8)
        .background(RoundedRectangle(cornerRadius: side * 0.12, style: .continuous).fill(Color.white))
        .shadow(color: .black.opacity(0.18), radius: side * 0.025, y: side * 0.012)
    }

    /// Le glyphe du réseau de l'expéditeur.
    static func symbol(_ network: LiveDeviceNetwork) -> String {
        switch network {
        case .wifi: "wifi"
        case .cellular: "antenna.radiowaves.left.and.right"
        case .offline: "wifi.slash"
        }
    }

    static func color(_ level: Double) -> Color {
        switch level {
        case ..<0.2: StickerVivantInk.rgb(0xEF4444)
        case ..<0.5: StickerVivantInk.rgb(0xFBBF24)
        default: StickerVivantInk.rgb(0x4ADE80)
        }
    }
}

/// **La route** : un panneau vert d'autoroute — la destination, la distance —
/// au-dessus d'une route qui file vers l'horizon.
struct StickerVivantRoadArt: View {
    let values: StickerVivantValues
    let side: CGFloat

    var body: some View {
        VStack(spacing: 0) {
            sign
            StickerVivantRoad()
                .fill(StickerVivantInk.rgb(0x374151))
                .overlay {
                    StickerVivantRoadLine()
                        .stroke(Color.white, style: StrokeStyle(lineWidth: max(side * 0.02, 1), dash: [side * 0.05, side * 0.04]))
                }
                .frame(width: side * 0.8, height: side * 0.26)
        }
        .frame(width: side * 0.94, height: side * 0.94)
        .shadow(color: .black.opacity(0.2), radius: side * 0.025, y: side * 0.012)
    }

    private var sign: some View {
        VStack(spacing: side * 0.015) {
            HStack(spacing: side * 0.02) {
                Image(systemName: "arrow.up.right")
                    .font(StickerVivantInk.font(side * 0.08, .black))
                StickerVivantLine(text: values(.lieu) ?? "", size: side * 0.08, weight: .heavy, color: .white)
            }
            .foregroundStyle(Color.white)
            StickerVivantLine(text: values(.distance) ?? "", size: side * 0.17, weight: .black, color: .white)
            if let texte = values(.texte) {
                StickerVivantLine(text: texte, size: side * 0.065, weight: .semibold, color: .white.opacity(0.9), lines: 2)
            }
        }
        .padding(side * 0.05)
        .frame(width: side * 0.86)
        .background(
            RoundedRectangle(cornerRadius: side * 0.06, style: .continuous)
                .fill(StickerVivantInk.rgb(0x15803D))
                .overlay(RoundedRectangle(cornerRadius: side * 0.05, style: .continuous)
                    .strokeBorder(Color.white, lineWidth: max(side * 0.012, 1))
                    .padding(side * 0.015))
        )
    }
}

// MARK: - L'Instant de message

/// **La bulle** : le message en grand dans une bulle indigo, l'heure et le lieu au pied.
struct StickerVivantBubbleArt: View {
    let values: StickerVivantValues
    let side: CGFloat

    var body: some View {
        VStack(alignment: .trailing, spacing: side * 0.03) {
            StickerVivantLine(text: values(.texte) ?? "", size: side * 0.12, weight: .heavy, color: .white, lines: 3)
                .frame(maxWidth: .infinity)
            HStack(spacing: side * 0.02) {
                if let lieu = values(.lieu) {
                    Label(lieu, systemImage: "mappin").lineLimit(1)
                }
                if let heure = values(.heure) {
                    Text(heure).lineLimit(1)
                    Image(systemName: "checkmark")
                }
            }
            .font(StickerVivantInk.font(side * 0.055, .semibold))
            .foregroundStyle(Color.white.opacity(0.8))
            .minimumScaleFactor(0.5)
        }
        .padding(side * 0.07)
        .frame(width: side * 0.9, height: side * 0.66)
        .background(
            RoundedRectangle(cornerRadius: side * 0.14, style: .continuous)
                .fill(LinearGradient(colors: [MeeshyColors.indigo500, MeeshyColors.indigo700],
                                     startPoint: .topLeading, endPoint: .bottomTrailing))
        )
        .overlay(alignment: .bottomLeading) {
            StickerVivantTail()
                .fill(MeeshyColors.indigo700)
                .frame(width: side * 0.14, height: side * 0.12)
                .offset(x: side * 0.1, y: side * 0.09)
        }
        .shadow(color: .black.opacity(0.2), radius: side * 0.025, y: side * 0.012)
    }
}

// MARK: - Les formes

/// La route en perspective : large au pied, étroite à l'horizon.
nonisolated private struct StickerVivantRoad: Shape {
    func path(in rect: CGRect) -> Path {
        Path { path in
            path.move(to: CGPoint(x: rect.midX - rect.width * 0.08, y: rect.minY))
            path.addLine(to: CGPoint(x: rect.midX + rect.width * 0.08, y: rect.minY))
            path.addLine(to: CGPoint(x: rect.maxX, y: rect.maxY))
            path.addLine(to: CGPoint(x: rect.minX, y: rect.maxY))
            path.closeSubpath()
        }
    }
}

/// La ligne médiane de la route.
nonisolated private struct StickerVivantRoadLine: Shape {
    func path(in rect: CGRect) -> Path {
        Path { path in
            path.move(to: CGPoint(x: rect.midX, y: rect.minY))
            path.addLine(to: CGPoint(x: rect.midX, y: rect.maxY))
        }
    }
}

/// La pointe de la bulle, vers le bas à gauche.
nonisolated private struct StickerVivantTail: Shape {
    func path(in rect: CGRect) -> Path {
        Path { path in
            path.move(to: CGPoint(x: rect.minX, y: rect.minY))
            path.addLine(to: CGPoint(x: rect.maxX, y: rect.minY))
            path.addLine(to: CGPoint(x: rect.minX, y: rect.maxY))
            path.closeSubpath()
        }
    }
}
