import SwiftUI
import MeeshySDK

// MARK: - Les Instants datés (#23432)

/// **Le calendrier** : une page à anneaux, le jour en grand, le mois en bandeau,
/// l'heure et le message au pied.
struct StickerVivantCalendarArt: View {
    let values: StickerVivantValues
    let side: CGFloat

    private let red = StickerVivantInk.rgb(0xEF4444)
    private let ink = StickerVivantInk.rgb(0x1F2937)

    var body: some View {
        let day = StickerVivantCalendarDay.of(values(.date) ?? "")
        VStack(spacing: 0) {
            StickerVivantLine(text: (day.day == nil ? "" : day.rest).uppercased(), size: side * 0.08, weight: .heavy, color: .white)
                .frame(maxWidth: .infinity)
                .frame(height: side * 0.2)
                .background(red)
            VStack(spacing: side * 0.01) {
                StickerVivantLine(text: day.day ?? day.rest, size: side * (day.day == nil ? 0.12 : 0.3), weight: .heavy,
                                  color: ink, lines: 2)
                footer
            }
            .padding(.horizontal, side * 0.05)
            .frame(maxHeight: .infinity)
        }
        .frame(width: side * 0.8, height: side * 0.86)
        .background(Color.white)
        .clipShape(RoundedRectangle(cornerRadius: side * 0.08, style: .continuous))
        .overlay(alignment: .top) { rings }
        .shadow(color: .black.opacity(0.2), radius: side * 0.025, y: side * 0.012)
    }

    @ViewBuilder
    private var footer: some View {
        if let heure = values(.heure) {
            StickerVivantLine(text: heure, size: side * 0.075, weight: .bold, color: red)
        }
        if let texte = values(.texte) {
            StickerVivantLine(text: texte, size: side * 0.07, weight: .semibold, color: ink.opacity(0.75), lines: 2)
        }
    }

    private var rings: some View {
        HStack(spacing: side * 0.32) {
            Capsule().fill(ink).frame(width: side * 0.05, height: side * 0.12)
            Capsule().fill(ink).frame(width: side * 0.05, height: side * 0.12)
        }
        .offset(y: -side * 0.05)
    }
}

/// **Le billet** : le message en titre, puis la coupe, puis la date et l'heure.
struct StickerVivantTicketArt: View {
    let values: StickerVivantValues
    let side: CGFloat

    private let ink = StickerVivantInk.rgb(0x7C2D12)

    var body: some View {
        let height = side * 0.66
        let cut = height * 0.62
        VStack(spacing: 0) {
            StickerVivantLine(text: (values(.texte) ?? "").uppercased(), size: side * 0.1, weight: .black, color: ink, lines: 2)
                .padding(.horizontal, side * 0.1)
                .frame(height: cut)
            HStack {
                if let date = values(.date) { StickerVivantLine(text: date, size: side * 0.065, weight: .bold, color: ink) }
                Spacer(minLength: side * 0.02)
                if let heure = values(.heure) { StickerVivantLine(text: heure, size: side * 0.065, weight: .heavy, color: ink) }
            }
            .padding(.horizontal, side * 0.1)
            .frame(maxHeight: .infinity)
        }
        .frame(width: side * 0.94, height: height)
        .background(
            MeeshyTicketShape(cut: cut, notch: side * 0.12, radius: side * 0.06)
                .fill(LinearGradient(colors: [StickerVivantInk.rgb(0xFDE68A), StickerVivantInk.rgb(0xFBBF24)],
                                     startPoint: .topLeading, endPoint: .bottomTrailing))
        )
        .overlay(alignment: .top) {
            StickerVivantRule()
                .stroke(ink.opacity(0.5), style: StrokeStyle(lineWidth: max(side * 0.008, 1), dash: [side * 0.025, side * 0.02]))
                .frame(width: side * 0.7, height: 1)
                .offset(y: cut)
        }
        .rotationEffect(.degrees(-6))
        .shadow(color: .black.opacity(0.2), radius: side * 0.025, y: side * 0.012)
    }
}

// MARK: - Les Instants de lieu

/// **L'épingle** : une épingle rouge plantée sur un bout de carte, le lieu en étiquette.
struct StickerVivantPinArt: View {
    let values: StickerVivantValues
    let side: CGFloat

    private let ink = StickerVivantInk.rgb(0x1F2937)

    var body: some View {
        ZStack(alignment: .top) {
            map
            VStack(spacing: side * 0.02) {
                Image(systemName: "mappin.circle.fill")
                    .font(StickerVivantInk.font(side * 0.3, .bold))
                    .foregroundStyle(Color.white, StickerVivantInk.rgb(0xEF4444))
                    .shadow(color: .black.opacity(0.25), radius: side * 0.015, y: side * 0.01)
                StickerVivantLine(text: values(.lieu) ?? "", size: side * 0.09, weight: .heavy, color: ink)
                    .padding(.horizontal, side * 0.05)
                    .padding(.vertical, side * 0.02)
                    .background(Capsule().fill(Color.white))
                    .frame(maxWidth: side * 0.84)
                if let date = values(.date) {
                    StickerVivantLine(text: date, size: side * 0.06, weight: .bold, color: ink.opacity(0.7))
                }
                if let texte = values(.texte) {
                    StickerVivantLine(text: texte, size: side * 0.065, weight: .semibold, color: ink, lines: 2)
                        .frame(maxWidth: side * 0.8)
                }
            }
            .padding(.top, side * 0.06)
        }
        .frame(width: side * 0.92, height: side * 0.92)
        .shadow(color: .black.opacity(0.2), radius: side * 0.025, y: side * 0.012)
    }

    private var map: some View {
        RoundedRectangle(cornerRadius: side * 0.12, style: .continuous)
            .fill(StickerVivantInk.rgb(0xD1FAE5))
            .overlay {
                ZStack {
                    Capsule().fill(Color.white).frame(width: side * 1.2, height: side * 0.06).rotationEffect(.degrees(-24))
                    Capsule().fill(Color.white).frame(width: side * 0.06, height: side * 1.2).rotationEffect(.degrees(18))
                    Circle().fill(StickerVivantInk.rgb(0x93C5FD)).frame(width: side * 0.3, height: side * 0.3).offset(x: side * 0.3, y: side * 0.3)
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: side * 0.12, style: .continuous))
    }
}

/// **Le polaroïd** : un coucher de soleil sur des montagnes, le lieu sur la photo,
/// le message écrit à la main dessous et la date dans le coin.
struct StickerVivantPolaroidArt: View {
    let values: StickerVivantValues
    let side: CGFloat

    private let ink = StickerVivantInk.rgb(0x1E1B4B)

    var body: some View {
        VStack(spacing: side * 0.03) {
            photo
            VStack(spacing: 0) {
                StickerVivantLine(text: values(.texte) ?? "", size: side * 0.085, weight: .semibold, design: .serif, color: ink, lines: 2)
                if let date = values(.date) {
                    StickerVivantLine(text: date, size: side * 0.05, weight: .medium, color: ink.opacity(0.55))
                        .frame(maxWidth: .infinity, alignment: .trailing)
                }
            }
            .frame(maxHeight: .infinity)
        }
        .padding(side * 0.05)
        .frame(width: side * 0.78, height: side * 0.9)
        .background(RoundedRectangle(cornerRadius: side * 0.02).fill(Color.white))
        .rotationEffect(.degrees(-5))
        .shadow(color: .black.opacity(0.22), radius: side * 0.025, y: side * 0.012)
    }

    private var photo: some View {
        ZStack(alignment: .topLeading) {
            LinearGradient(colors: [StickerVivantInk.rgb(0xF59E0B), StickerVivantInk.rgb(0xEC4899), StickerVivantInk.rgb(0x6366F1)],
                           startPoint: .bottom, endPoint: .top)
            Circle().fill(StickerVivantInk.rgb(0xFEF3C7)).frame(width: side * 0.18, height: side * 0.18).offset(x: side * 0.38, y: side * 0.18)
            StickerVivantMountains().fill(StickerVivantInk.rgb(0x312E81))
            if let lieu = values(.lieu) {
                Label(lieu, systemImage: "mappin")
                    .font(StickerVivantInk.font(side * 0.055, .heavy))
                    .foregroundStyle(Color.white)
                    .lineLimit(1)
                    .padding(side * 0.03)
            }
        }
        .frame(height: side * 0.56)
        .clipped()
    }
}

// MARK: - Les formes

/// Un trait horizontal, pour la coupe pointillée du billet.
nonisolated private struct StickerVivantRule: Shape {
    func path(in rect: CGRect) -> Path {
        Path { path in
            path.move(to: CGPoint(x: rect.minX, y: rect.midY))
            path.addLine(to: CGPoint(x: rect.maxX, y: rect.midY))
        }
    }
}

/// La ligne de crêtes du polaroïd.
nonisolated private struct StickerVivantMountains: Shape {
    func path(in rect: CGRect) -> Path {
        Path { path in
            path.move(to: CGPoint(x: rect.minX, y: rect.maxY))
            path.addLine(to: CGPoint(x: rect.minX, y: rect.maxY * 0.78))
            path.addLine(to: CGPoint(x: rect.width * 0.32, y: rect.maxY * 0.5))
            path.addLine(to: CGPoint(x: rect.width * 0.55, y: rect.maxY * 0.74))
            path.addLine(to: CGPoint(x: rect.width * 0.78, y: rect.maxY * 0.58))
            path.addLine(to: CGPoint(x: rect.maxX, y: rect.maxY * 0.8))
            path.addLine(to: CGPoint(x: rect.maxX, y: rect.maxY))
            path.closeSubpath()
        }
    }
}
