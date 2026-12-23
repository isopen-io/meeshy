import SwiftUI
import MeeshySDK
import MeeshyUI

/// LES RÉPONSES SOUS LA MAIN (#26050) : une rangée qui défile au-dessus de « Arrêter », dès que ça sonne. Toucher une
/// réponse arrête la sonnerie et l'envoie ; faire défiler n'envoie rien. La rangée va d'un bord à l'autre de l'écran :
/// la réponse coupée par le bord dit qu'il y en a d'autres.
struct BringReplyCarousel: View {
    let isDark: Bool
    /// La largeur de l'écran : en très grand texte, une réponse en prend les quatre cinquièmes et passe à la ligne.
    let width: CGFloat
    let onReply: (BringStopReply) -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    private var tileWidth: CGFloat? { typeSize.isAccessibilitySize ? width * 0.8 : nil }

    var body: some View {
        MeeshyFadingScrollView(axis: .horizontal) {
            HStack(spacing: MeeshySpacing.sm) {
                ForEach(BringPhrases.quickReplies, id: \.self) { reply in
                    Button { onReply(reply) } label: { EmptyView() }
                        .buttonStyle(BringPhraseStyle(item: BringPhrases.item(reply), tint: isDark ? MeeshyColors.success : MeeshyColors.successInk,
                                                      isCompact: width < 390))
                        .frame(width: tileWidth)
                        .fixedSize(horizontal: tileWidth == nil, vertical: false)
                        .accessibilityLabel(BringPhrases.spoken(reply))
                }
            }
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, MeeshySpacing.lg)
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(BringRingWording.yourReply)
        .accessibilityIdentifier("bring.incoming.carousel")
    }
}
