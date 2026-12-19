import SwiftUI
import MeeshySDK

// MARK: - La tension artérielle (#23816)

/// **Une mesure de tension** : la systolique et la diastolique, en mmHg.
struct StickerVivantPressureReading: Equatable {
    let systolic: Int
    let diastolic: Int

    var text: String { "\(systolic)/\(diastolic)" }
}

/// **Les mesures qu'une saisie écrit**, dans l'ordre où l'auteur les a tapées.
///
/// Une mesure s'écrit « 120/80 », « 120 / 80 », « 120/80/72 » (le pouls est
/// ignoré), ou « 12/8 » en cmHg, comme on la dit en France : elle est ramenée en
/// mmHg. Les chiffres peuvent être de n'importe quelle écriture. Ce qui n'est
/// pas une paire plausible n'est pas lu, et seules les dernières mesures
/// comptent. Rien ne se lit de l'appareil : c'est l'auteur qui écrit (#23846
/// lira Santé).
enum StickerVivantPressure {
    static let maxReadings = 6

    static func readings(_ text: String?) -> [StickerVivantPressureReading] {
        guard let text else { return [] }
        let joined = text.replacingOccurrences(of: #"\s*/\s*"#, with: "/", options: .regularExpression)
        let tokens = joined.split { $0.isWhitespace || ",;·|".contains($0) }
        return Array(tokens.compactMap { reading(String($0)) }.suffix(maxReadings))
    }

    private static func reading(_ token: String) -> StickerVivantPressureReading? {
        let parts = token.split(separator: "/", omittingEmptySubsequences: false).map(String.init)
        guard (2...3).contains(parts.count), let high = number(parts[0]), let low = number(parts[1]) else { return nil }
        let scale = high <= 30 && low <= 30 ? 10 : 1
        let systolic = high * scale
        let diastolic = low * scale
        guard (50...260).contains(systolic), (30...160).contains(diastolic), systolic > diastolic else { return nil }
        return StickerVivantPressureReading(systolic: systolic, diastolic: diastolic)
    }

    private static func number(_ text: String) -> Int? {
        guard !text.isEmpty, text.count <= 3, text.allSatisfy({ $0.wholeNumberValue != nil }) else { return nil }
        return text.reduce(0) { value, digit in value * 10 + (digit.wholeNumberValue ?? 0) }
    }

    /// Les points de la courbe d'une suite de valeurs, entre 0 (en haut) et 1 (en bas), sur une échelle commune.
    static func curve(_ values: [Int], low: Int, high: Int) -> [CGPoint] {
        guard values.count > 1 else { return [] }
        let span = Double(max(high - low, 1))
        let last = Double(values.count - 1)
        return values.enumerated().map { index, value in
            CGPoint(x: Double(index) / last, y: 1 - Double(value - low) / span)
        }
    }
}

/// **Le tensiomètre** : la dernière mesure en grand, en mmHg, et, quand l'auteur
/// en a écrit plusieurs, la courbe de la suite (la systolique en trait plein, la
/// diastolique en trait léger), puis le message. Une saisie qui n'est pas une
/// mesure s'écrit telle quelle. Sans saisie, le cadran attend (« —/— ») : il
/// n'invente jamais une mesure, qui partirait au nom de l'auteur. Le dessin ne
/// juge pas les valeurs : ce n'est pas un avis médical.
struct StickerVivantPressureArt: View {
    let values: StickerVivantValues
    let side: CGFloat

    private let ink = StickerVivantInk.rgb(0x1F2937)
    private let accent = StickerVivantInk.rgb(0xE11D48)

    var body: some View {
        let readings = StickerVivantPressure.readings(values(.tension))
        VStack(spacing: side * 0.025) {
            HStack(spacing: side * 0.02) {
                Image(systemName: "heart.fill")
                    .font(StickerVivantInk.font(side * 0.075, .bold))
                    .foregroundStyle(accent)
                StickerVivantLine(text: "mmHg", size: side * 0.055, weight: .semibold, color: ink.opacity(0.55))
            }
            StickerVivantLine(text: readings.last?.text ?? values(.tension) ?? "—/—", size: side * 0.19,
                              weight: .heavy, design: .rounded, color: ink)
            if readings.count > 1 {
                StickerVivantPressureCurve(readings: readings, accent: accent, side: side)
                    .frame(width: side * 0.7, height: side * 0.2)
            }
            if let texte = values(.texte) {
                StickerVivantLine(text: texte, size: side * 0.07, weight: .bold, color: ink.opacity(0.8), lines: 2)
            }
        }
        .padding(side * 0.06)
        .frame(width: side * 0.9, height: side * 0.86)
        .background(RoundedRectangle(cornerRadius: side * 0.14, style: .continuous).fill(Color.white))
        .overlay(
            RoundedRectangle(cornerRadius: side * 0.14, style: .continuous)
                .strokeBorder(accent.opacity(0.25), lineWidth: side * 0.012)
        )
        .shadow(color: .black.opacity(0.18), radius: side * 0.025, y: side * 0.012)
    }
}

/// La courbe d'une suite de mesures : deux traits sur une échelle commune, un point sur la dernière mesure.
private struct StickerVivantPressureCurve: View {
    let readings: [StickerVivantPressureReading]
    let accent: Color
    let side: CGFloat

    var body: some View {
        let low = readings.map(\.diastolic).min() ?? 0
        let high = readings.map(\.systolic).max() ?? 0
        let systolic = StickerVivantPressure.curve(readings.map(\.systolic), low: low, high: high)
        let diastolic = StickerVivantPressure.curve(readings.map(\.diastolic), low: low, high: high)
        GeometryReader { proxy in
            ZStack {
                line(diastolic, in: proxy.size).stroke(accent.opacity(0.35), style: stroke)
                line(systolic, in: proxy.size).stroke(accent, style: stroke)
                if let tip = systolic.last {
                    Circle().fill(accent)
                        .frame(width: side * 0.035, height: side * 0.035)
                        .position(x: tip.x * proxy.size.width, y: tip.y * proxy.size.height)
                }
            }
        }
    }

    private var stroke: StrokeStyle {
        StrokeStyle(lineWidth: side * 0.018, lineCap: .round, lineJoin: .round)
    }

    private func line(_ points: [CGPoint], in size: CGSize) -> Path {
        Path { path in
            path.addLines(points.map { CGPoint(x: $0.x * size.width, y: $0.y * size.height) })
        }
    }
}
