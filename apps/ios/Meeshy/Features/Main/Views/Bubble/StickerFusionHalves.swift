import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Les deux moitiés d'une fusion, côte à côte** (#22858) — ce que la ligne
/// montre le temps que le film du sticker entier arrive sur l'appareil, ou
/// quand il n'arrive pas.
///
/// Chaque moitié est un sticker du catalogue : son film d'abord, à l'arrêt là
/// où rien ne bouge. La moitié que CE message a envoyée a de plus son image
/// jointe, qui tient sa place en attendant ; l'autre n'a que son film.
struct StickerFusionHalves<OwnStill: View>: View {

    let halves: BubbleContent.Sticker.Fusion
    /// Le côté de la FUSION : chaque moitié en occupe la moitié.
    let side: CGFloat
    let animates: Bool
    @ViewBuilder let ownStill: () -> OwnStill

    var body: some View {
        HStack(spacing: 0) {
            half(halves.halfATemplateId, isOwn: halves.ownHalfIsA)
            half(halves.halfBTemplateId, isOwn: !halves.ownHalfIsA)
        }
        .frame(width: side, height: side)
    }

    private func half(_ templateId: String, isOwn: Bool) -> some View {
        CatalogueStickerArtwork(templateId: templateId, side: side / 2, animates: animates, holdsFilmAtRest: true) {
            if isOwn {
                ownStill()
            }
        }
    }
}

/// **Les deux auteurs d'une fusion** — « Léa + Vous », posés au-dessus du
/// sticker. Muet pour VoiceOver : l'étiquette du sticker les dit déjà.
struct StickerFusionSignature: View {

    let text: String

    var body: some View {
        Text(text)
            .font(.caption.weight(.semibold))
            .foregroundStyle(.secondary)
            .lineLimit(1)
            .accessibilityHidden(true)
            .accessibilityIdentifier(StickerAccessibilityID.fusionSignature)
    }
}
