import SwiftUI
import MeeshySDK

// MARK: - Les horloges en direct (#23432)

/// **Le cadran** : l'heure du fuseau de l'expéditeur, aiguilles comprises, et
/// sa trotteuse tant que le mouvement est permis. Le lieu en haut du cadran,
/// le message en bas.
struct StickerVivantDialArt: View {
    let values: StickerVivantValues
    let reading: StickerVivantClock.Reading
    let ticks: Bool
    let side: CGFloat

    private var dial: CGFloat { side * 0.9 }
    private let ink = StickerVivantInk.rgb(0x1E1B4B)

    var body: some View {
        let hands = StickerVivantClock.hands(reading)
        ZStack {
            Circle().fill(StickerVivantInk.rgb(0xFFF7E8))
            Circle().strokeBorder(ink, lineWidth: dial * 0.06)
            marks
            VStack(spacing: 0) {
                if let lieu = values(.lieu) {
                    StickerVivantLine(text: lieu.uppercased(), size: dial * 0.075, weight: .heavy, color: ink.opacity(0.55))
                }
                Spacer(minLength: 0)
                if let texte = values(.texte) {
                    StickerVivantLine(text: texte, size: dial * 0.085, weight: .bold,
                                      color: StickerVivantInk.rgb(0xE11D48), lines: 2)
                }
            }
            .frame(width: dial * 0.56, height: dial * 0.6)
            hand(angle: hands.hour, length: dial * 0.24, width: dial * 0.05, color: ink)
            hand(angle: hands.minute, length: dial * 0.36, width: dial * 0.035, color: ink)
            if ticks {
                hand(angle: hands.second, length: dial * 0.4, width: dial * 0.014, color: StickerVivantInk.rgb(0xE11D48))
            }
            Circle().fill(ink).frame(width: dial * 0.07, height: dial * 0.07)
        }
        .frame(width: dial, height: dial)
        .shadow(color: .black.opacity(0.2), radius: side * 0.025, y: side * 0.012)
    }

    private var marks: some View {
        ForEach(0..<12, id: \.self) { index in
            Capsule()
                .fill(ink.opacity(index % 3 == 0 ? 1 : 0.45))
                .frame(width: dial * (index % 3 == 0 ? 0.03 : 0.018), height: dial * (index % 3 == 0 ? 0.08 : 0.05))
                .offset(y: -dial * 0.38)
                .rotationEffect(.degrees(Double(index) * 30))
        }
    }

    /// Une aiguille part du centre : décalée de sa demi-longueur, elle tourne autour du centre du cadran.
    private func hand(angle: Double, length: CGFloat, width: CGFloat, color: Color) -> some View {
        Capsule()
            .fill(color)
            .frame(width: width, height: length)
            .offset(y: -length / 2)
            .rotationEffect(.degrees(angle))
    }
}

/// **Le flip** : deux palettes noires, l'heure et les minutes, coupées en leur milieu.
struct StickerVivantFlipArt: View {
    let values: StickerVivantValues
    let digits: StickerVivantDigits
    let side: CGFloat

    var body: some View {
        VStack(spacing: side * 0.035) {
            if let lieu = values(.lieu) {
                StickerVivantLine(text: lieu.uppercased(), size: side * 0.07, weight: .heavy,
                                  color: StickerVivantInk.rgb(0xD1D5DB))
            }
            HStack(spacing: side * 0.035) {
                card(digits.hours)
                card(digits.minutes)
            }
            .overlay(alignment: .bottomTrailing) {
                if let period = digits.period {
                    StickerVivantLine(text: period, size: side * 0.06, weight: .heavy, color: StickerVivantInk.rgb(0xFBBF24))
                        .padding(side * 0.02)
                }
            }
            if let texte = values(.texte) {
                StickerVivantLine(text: texte, size: side * 0.08, weight: .bold, color: StickerVivantInk.rgb(0xFBBF24), lines: 2)
            }
        }
        .padding(side * 0.06)
        .frame(width: side * 0.94, height: side * 0.78)
        .background(RoundedRectangle(cornerRadius: side * 0.1, style: .continuous).fill(StickerVivantInk.rgb(0x111827)))
        .shadow(color: .black.opacity(0.25), radius: side * 0.025, y: side * 0.012)
    }

    private func card(_ text: String) -> some View {
        ZStack {
            RoundedRectangle(cornerRadius: side * 0.05, style: .continuous).fill(StickerVivantInk.rgb(0x1F2937))
            Text(text)
                .font(StickerVivantInk.font(side * 0.26, .heavy, design: .monospaced))
                .foregroundStyle(Color.white)
                .minimumScaleFactor(0.5)
                .lineLimit(1)
            Rectangle().fill(Color.black.opacity(0.7)).frame(height: max(side * 0.012, 1))
        }
        .frame(width: side * 0.38, height: side * 0.34)
    }
}

/// **Le réveil** : un corps rouge à deux cloches, un écran à cristaux verts, le message dessus.
struct StickerVivantAlarmArt: View {
    let values: StickerVivantValues
    let digits: StickerVivantDigits
    let side: CGFloat

    private let shell = StickerVivantInk.rgb(0xEF4444)
    private let bell = StickerVivantInk.rgb(0xFBBF24)

    var body: some View {
        ZStack {
            bells
            RoundedRectangle(cornerRadius: side * 0.2, style: .continuous)
                .fill(LinearGradient(colors: [shell, StickerVivantInk.rgb(0xB91C1C)], startPoint: .top, endPoint: .bottom))
                .frame(width: side * 0.86, height: side * 0.62)
                .offset(y: side * 0.06)
            VStack(spacing: side * 0.025) {
                if let texte = values(.texte) {
                    StickerVivantLine(text: texte, size: side * 0.085, weight: .heavy, color: .white)
                }
                Text(digits.text)
                    .font(StickerVivantInk.font(side * 0.17, .bold, design: .monospaced))
                    .foregroundStyle(StickerVivantInk.rgb(0x4ADE80))
                    .lineLimit(1)
                    .minimumScaleFactor(0.4)
                    .padding(.horizontal, side * 0.04)
                    .frame(width: side * 0.68, height: side * 0.22)
                    .background(RoundedRectangle(cornerRadius: side * 0.05, style: .continuous).fill(StickerVivantInk.rgb(0x0B1220)))
                if let lieu = values(.lieu) {
                    StickerVivantLine(text: lieu, size: side * 0.06, weight: .semibold, color: .white.opacity(0.85))
                }
            }
            .frame(width: side * 0.74)
            .offset(y: side * 0.06)
        }
        .frame(width: side, height: side)
        .shadow(color: .black.opacity(0.22), radius: side * 0.025, y: side * 0.012)
    }

    private var bells: some View {
        HStack(spacing: side * 0.46) {
            Circle().fill(bell).frame(width: side * 0.2, height: side * 0.2)
            Circle().fill(bell).frame(width: side * 0.2, height: side * 0.2)
        }
        .offset(y: -side * 0.3)
    }
}

/// **Le néon** : l'heure en rose qui luit sur une nuit, le message en cyan.
struct StickerVivantNeonArt: View {
    let values: StickerVivantValues
    let digits: StickerVivantDigits
    let side: CGFloat

    private let pink = StickerVivantInk.rgb(0xF472B6)
    private let cyan = StickerVivantInk.rgb(0x22D3EE)

    var body: some View {
        VStack(spacing: side * 0.04) {
            glow(Text(digits.text).font(StickerVivantInk.font(side * 0.24, .heavy, design: .rounded)), color: pink)
            if let texte = values(.texte) {
                glow(Text(texte).font(StickerVivantInk.font(side * 0.1, .semibold, design: .serif).italic()), color: cyan)
            }
        }
        .lineLimit(2)
        .minimumScaleFactor(0.4)
        .multilineTextAlignment(.center)
        .padding(side * 0.07)
        .frame(width: side * 0.94, height: side * 0.7)
        .background(
            RoundedRectangle(cornerRadius: side * 0.1, style: .continuous)
                .fill(StickerVivantInk.rgb(0x0A0A14))
                .overlay(RoundedRectangle(cornerRadius: side * 0.1, style: .continuous)
                    .strokeBorder(pink.opacity(0.6), lineWidth: max(side * 0.012, 1)))
        )
        .shadow(color: .black.opacity(0.3), radius: side * 0.025, y: side * 0.012)
    }

    private func glow(_ text: Text, color: Color) -> some View {
        text
            .foregroundStyle(Color.white)
            .shadow(color: color, radius: side * 0.012)
            .shadow(color: color, radius: side * 0.035)
    }
}
