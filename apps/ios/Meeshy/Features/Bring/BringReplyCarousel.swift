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
            BringReplyRow(visibleWidth: width, lent: tileWidth == nil ? BringReplyRowRule.lent : 0) {
                ForEach(BringPhrases.quickReplies, id: \.self) { reply in
                    Button { onReply(reply) } label: { EmptyView() }
                        .buttonStyle(BringPhraseStyle(item: BringPhrases.item(reply), tint: isDark ? MeeshyColors.success : MeeshyColors.successInk,
                                                      isCompact: width < 390, isInRow: tileWidth == nil))
                        .frame(width: tileWidth)
                        .accessibilityLabel(BringPhrases.spoken(reply))
                }
            }
            .padding(.horizontal, BringReplyRowRule.inset)
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(BringRingWording.yourReply)
        .accessibilityIdentifier("bring.incoming.carousel")
    }
}

/// La largeur des réponses, pour que le bord en coupe toujours une (#26050).
nonisolated enum BringReplyRowRule {
    static let inset: CGFloat = 16
    static let spacing: CGFloat = 8
    /// La part de sa marge qu'une réponse peut rendre, et ce qu'elle peut prendre en plus.
    static let lent: CGFloat = 8
    static let widest: CGFloat = 26
    /// Ce qu'une réponse coupée montre au moins, et ce que le bord en cache au moins : assez pour se voir coupée.
    private static let shown: CGFloat = 42
    private static let hidden: CGFloat = 14

    /// Ce que chaque réponse gagne ou rend, le moins possible : entre deux réponses, ou à ras de l'une d'elles, le bord
    /// ferait croire la rangée finie. L'écart entre elles ne change pas.
    static func stretch(widths: [CGFloat], visibleWidth: CGFloat) -> CGFloat {
        let steps = stride(from: CGFloat(0), through: widest, by: 1).flatMap { [$0, -$0] }.filter { $0 > -lent }
        return steps.first { step in cutsAReply(widths: widths.map { $0 + step }, visibleWidth: visibleWidth) } ?? 0
    }

    static func cutsAReply(widths: [CGFloat], visibleWidth: CGFloat) -> Bool {
        var x = inset
        for width in widths {
            if x <= visibleWidth - shown, x + width >= visibleWidth + hidden { return true }
            x += width + spacing
        }
        return false
    }
}

private nonisolated struct BringReplyRow: Layout {
    let visibleWidth: CGFloat
    /// La marge que les réponses ont laissée à la rangée ; aucune quand elles prennent les quatre cinquièmes de l'écran.
    let lent: CGFloat

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let sizes = self.sizes(subviews)
        let gaps = BringReplyRowRule.spacing * CGFloat(max(0, sizes.count - 1))
        return CGSize(width: sizes.reduce(gaps) { $0 + $1.width }, height: sizes.map(\.height).max() ?? 0)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var x = bounds.minX
        for (view, size) in zip(subviews, sizes(subviews)) {
            view.place(at: CGPoint(x: x, y: bounds.minY), proposal: ProposedViewSize(width: size.width, height: bounds.height))
            x += size.width + BringReplyRowRule.spacing
        }
    }

    private func sizes(_ subviews: Subviews) -> [CGSize] {
        let natural = subviews.map { view in
            let size = view.sizeThatFits(.unspecified)
            return CGSize(width: size.width + lent, height: size.height)
        }
        guard lent > 0 else { return natural }
        let stretch = BringReplyRowRule.stretch(widths: natural.map(\.width), visibleWidth: visibleWidth)
        return natural.map { CGSize(width: $0.width + stretch, height: $0.height) }
    }
}
