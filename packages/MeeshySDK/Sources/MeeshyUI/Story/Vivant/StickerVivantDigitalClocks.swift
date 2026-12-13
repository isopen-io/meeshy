import SwiftUI
import MeeshySDK

// MARK: - Les horloges numériques vivantes (#23432)
//
// Leur événement est « une minute passe » : à ce rythme, redessiner le dessin
// entier ne coûte rien de mesurable, contrairement au cadran, qui bat chaque
// seconde et ne redessine que ses aiguilles (`StickerVivantDial.swift`).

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
