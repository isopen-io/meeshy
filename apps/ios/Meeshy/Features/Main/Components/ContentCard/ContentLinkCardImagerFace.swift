import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Le visuel d'une publication sans média** (#21165, graine #21166) — un post
/// texte, une humeur, le fond d'un son : le visuel « Imager » que la graine de
/// l'identifiant tire (`ContentCard.imagerSeed`), toujours le même pour la même
/// publication, sur les trois plateformes et dans son image d'aperçu. Planche
/// `docs/product/planche-carte-publication-en-conversation.html` § 2 et § 5 ; miroir
/// web `apps/web/src/components/content-card-imager-face.tsx`.
///
/// Les couleurs et les polices sont celles d'Imager (`MessageCardPaletteID`,
/// `MessageCardTypefaceID`) : rien n'est recopié ici. Le texte est celui que le
/// Prisme sert au lecteur. Décoratif pour VoiceOver : la carte se dit en une phrase.
struct ContentLinkCardImagerFace: View, Equatable {
    let seed: PublicationVisualSeed
    let text: String?
    let emoji: String?
    let height: CGFloat

    nonisolated static let excerptLimit = 140
    static let faceHeight: CGFloat = ContentLinkCardLayout.mediaMaxHeight
    static let soundFaceHeight: CGFloat = 280
    /// La face d'un contenu dont le texte vit dans la zone du bas (#21306) :
    /// assez haute pour l'en-tête et les compteurs, sans le texte.
    static let textlessFaceHeight: CGFloat = 132
    private static let moodTextSize = 18.0
    private static let emojiSize: CGFloat = 54

    /// Le corps posé sur le visuel : 26 pt jusqu'à 40 signes, 20 jusqu'à 90, 16
    /// au-delà, sur un extrait de 140 signes au plus coupé à un mot.
    nonisolated static func body(of text: String) -> (body: String, size: Double) {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        let body = trimmed.count <= excerptLimit ? trimmed : excerpt(of: trimmed)
        let size: Double = body.count <= 40 ? 26 : body.count <= 90 ? 20 : 16
        return (body, size)
    }

    nonisolated private static func excerpt(of text: String) -> String {
        let cut = String(text.prefix(excerptLimit))
        let kept = cut.range(of: " ", options: .backwards).map { String(cut[..<$0.lowerBound]) } ?? cut
        return kept.trimmingCharacters(in: .whitespaces) + "…"
    }

    private var palette: MessageCardPalette { seed.palette.palette }
    private var typeface: MessageCardTypeface { seed.typeface.typeface }
    private var isCentered: Bool { seed.alignment == .center }
    /// Une palette sombre écrit à l'encre claire : son panneau reste à peine voilé.
    private var inkIsLight: Bool {
        let ink = palette.replyInk
        return ink.red + ink.green + ink.blue > 1.5
    }

    var body: some View {
        MessageCardSwatch(palette: palette, shape: Rectangle())
            .overlay { glow }
            .overlay { stage }
            .frame(maxWidth: .infinity)
            .frame(height: height)
            .clipped()
            .accessibilityHidden(true)
            .accessibilityIdentifier("content-link-card-imager")
    }

    @ViewBuilder
    private var glow: some View {
        if let glow = palette.glow {
            RadialGradient(colors: [MessageCardFontStyle.color(glow), .clear],
                           center: UnitPoint(x: 0.75, y: 0.25), startRadius: 0, endRadius: height * 0.8)
        }
    }

    private var stage: some View {
        ZStack {
            if seed.motif == .cadre {
                RoundedRectangle(cornerRadius: MeeshyRadius.xxs, style: .continuous)
                    .stroke(MessageCardFontStyle.color(palette.accent).opacity(0.55), lineWidth: 1.5)
                    .padding(MeeshySpacing.md)
            }
            block
                .padding(.horizontal, 22)
                .padding(.vertical, 50)
        }
        .rotationEffect(.degrees(seed.tilt.degrees))
    }

    private var block: some View {
        VStack(alignment: isCentered ? .center : .leading, spacing: MeeshySpacing.xsPlus) {
            if seed.motif == .filet {
                Capsule()
                    .fill(MessageCardFontStyle.color(palette.accent))
                    .frame(width: 46, height: 4)
            }
            if let emoji {
                Text(verbatim: emoji).font(MeeshyFont.emoji(Self.emojiSize))
            }
            if let served = text.map(Self.body(of:)), !served.body.isEmpty {
                Text(verbatim: served.body)
                    .font(MessageCardFontStyle.font(typeface.replyFace,
                                                    size: (emoji == nil ? served.size : Self.moodTextSize) * typeface.replyScale))
                    .foregroundStyle(MessageCardFontStyle.color(palette.replyInk))
                    .lineLimit(5)
                    .lineSpacing(2)
                    .multilineTextAlignment(isCentered ? .center : .leading)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .frame(maxWidth: .infinity, alignment: isCentered ? .center : .leading)
        .padding(seed.motif == .panneau ? 14 : 0)
        .background {
            if seed.motif == .panneau {
                RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .fill(Color.white.opacity(inkIsLight ? 0.08 : 0.62))
            }
        }
        .overlay(alignment: isCentered ? .top : .topLeading) {
            if seed.motif == .guillemets {
                Text(verbatim: "“")
                    .font(MessageCardFontStyle.font(.story(.elegant), size: 86))
                    .foregroundStyle(MessageCardFontStyle.color(palette.accent).opacity(0.3))
                    .offset(x: isCentered ? 0 : -8, y: -34)
                    .allowsHitTesting(false)
            }
        }
    }
}
