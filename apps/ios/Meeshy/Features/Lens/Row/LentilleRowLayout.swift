import SwiftUI
import MeeshyUI

/// Loi de hauteur de la rangée de la Lentille (#24919).
///
/// La rangée avait une hauteur FIGÉE : un nom long y était rogné à une ligne,
/// et les glyphes voisins cédaient avant lui. Désormais le nom passe sur une
/// ou deux lignes, et la rangée grandit d'EXACTEMENT une ligne de nom quand il
/// en prend deux — rien d'autre ne fait varier sa hauteur, ni les tags ni le
/// badge de non-lus.
///
/// La magnification ne change toujours rien à la hauteur de LAYOUT (aucun
/// saut de liste à l'élection) : la ligne du nom garde la même composition
/// au repos et sous la loupe, donc le même surplus, et la loi ne reçoit pas
/// l'état de magnification.
nonisolated enum LentilleRowLayoutLaw {
    static let nameLineLimit = 2

    /// Ce dont la ligne du nom doit grandir pour passer sur deux lignes : UNE
    /// ligne de nom, mesurée à la police du nom. Jamais `wrapped - singleLine` :
    /// un badge ou un glyphe plus haut que le texte agrandit la ligne simple,
    /// et la rangée rapetisserait dès qu'un non-lu arrive.
    static func nameExtraHeight(wrapped: CGFloat, singleLine: CGFloat, nameLineHeight: CGFloat) -> CGFloat {
        wrapped - singleLine > wrapTolerance ? nameLineHeight : 0
    }

    /// Sous ce surplus, la ligne n'a pas passé à la ligne : c'est un arrondi.
    static let wrapTolerance: CGFloat = 1

    static func layoutHeight(for size: DynamicTypeSize, nameExtraHeight: CGFloat) -> CGFloat {
        LentilleMetrics.Row.height(for: size) + max(0, nameExtraHeight)
    }

    /// La boîte de contenu : la hauteur de layout, moins le padding vertical
    /// que la rangée pose autour d'elle.
    static func contentHeight(for size: DynamicTypeSize, nameExtraHeight: CGFloat) -> CGFloat {
        layoutHeight(for: size, nameExtraHeight: nameExtraHeight) - 2 * LentilleMetrics.Row.paddingVertical
    }

    /// La colonne de texte : la largeur de contenu (padding horizontal déjà
    /// retiré), moins l'avatar et son écart.
    static func columnWidth(contentWidth: CGFloat, avatarWidth: CGFloat) -> CGFloat {
        max(0, contentWidth - avatarWidth - MeeshySpacing.md)
    }
}

/// Ce qu'est un enfant de `LentilleRowLayout`. Défaut : une ligne de la
/// colonne de texte.
nonisolated enum LentilleRowRole {
    case avatar
    case nameLine
    /// Une ligne de la police du nom, invisible : la mesure de la seconde ligne.
    case nameLineUnit
    case line
}

nonisolated struct LentilleRowRoleKey: LayoutValueKey {
    static let defaultValue = LentilleRowRole.line
}

/// L'avatar à gauche, centré ; la colonne de texte à sa droite, chaque ligne
/// à sa hauteur NATURELLE — aucune n'est comprimée, donc aucune n'est rognée.
/// La hauteur rendue au parent est celle de la loi : la seconde ligne du nom
/// s'y ajoute, la loupe non (elle déborde dans les marges que la respiration
/// lui ouvre, exactement comme avant).
struct LentilleRowLayout: Layout {
    let dynamicTypeSize: DynamicTypeSize

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? idealWidth(subviews)
        let extra = nameExtraHeight(columnWidth: columnWidth(width, subviews), subviews: subviews)
        return CGSize(width: width, height: LentilleRowLayoutLaw.contentHeight(for: dynamicTypeSize, nameExtraHeight: extra))
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let avatarSize = avatarSize(subviews)
        subviews.filter { $0[LentilleRowRoleKey.self] == .avatar }.forEach {
            $0.place(at: CGPoint(x: bounds.minX, y: bounds.midY), anchor: .leading, proposal: ProposedViewSize(avatarSize))
        }
        subviews.filter { $0[LentilleRowRoleKey.self] == .nameLineUnit }.forEach {
            $0.place(at: bounds.origin, proposal: .unspecified)
        }
        let width = LentilleRowLayoutLaw.columnWidth(contentWidth: bounds.width, avatarWidth: avatarSize.width)
        let lines = textLines(subviews)
        let heights = lines.map { $0.sizeThatFits(ProposedViewSize(width: width, height: nil)).height }
        let total = heights.reduce(0, +) + MeeshySpacing.xxs * CGFloat(max(0, lines.count - 1))
        let x = bounds.minX + avatarSize.width + MeeshySpacing.md
        let top = bounds.midY - total / 2
        lines.indices.forEach { index in
            let y = top + heights[..<index].reduce(0, +) + MeeshySpacing.xxs * CGFloat(index)
            lines[index].place(at: CGPoint(x: x, y: y), anchor: .topLeading, proposal: ProposedViewSize(width: width, height: heights[index]))
        }
    }

    private func textLines(_ subviews: Subviews) -> [LayoutSubview] {
        subviews.filter { $0[LentilleRowRoleKey.self] == .nameLine || $0[LentilleRowRoleKey.self] == .line }
    }

    private func avatarSize(_ subviews: Subviews) -> CGSize {
        subviews.first { $0[LentilleRowRoleKey.self] == .avatar }?.sizeThatFits(.unspecified) ?? .zero
    }

    private func columnWidth(_ width: CGFloat, _ subviews: Subviews) -> CGFloat {
        LentilleRowLayoutLaw.columnWidth(contentWidth: width, avatarWidth: avatarSize(subviews).width)
    }

    private func idealWidth(_ subviews: Subviews) -> CGFloat {
        avatarSize(subviews).width + MeeshySpacing.md
            + (textLines(subviews).map { $0.sizeThatFits(.unspecified).width }.max() ?? 0)
    }

    private func nameExtraHeight(columnWidth: CGFloat, subviews: Subviews) -> CGFloat {
        guard let name = subviews.first(where: { $0[LentilleRowRoleKey.self] == .nameLine }),
              let unit = subviews.first(where: { $0[LentilleRowRoleKey.self] == .nameLineUnit }) else { return 0 }
        return LentilleRowLayoutLaw.nameExtraHeight(
            wrapped: name.sizeThatFits(ProposedViewSize(width: columnWidth, height: nil)).height,
            singleLine: name.sizeThatFits(.unspecified).height,
            nameLineHeight: unit.sizeThatFits(.unspecified).height
        )
    }
}
