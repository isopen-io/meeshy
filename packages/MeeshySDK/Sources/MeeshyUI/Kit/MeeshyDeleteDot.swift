import SwiftUI

/// **La pastille de suppression (K57)** : une croix blanche sur un rond noir à
/// 55 %, posée au coin de ce qu'elle retire (une diapositive, une page).
///
/// Agnostique : l'hôte fournit le nom dit, déjà traduit, et l'action ; il décide
/// seul de la confirmation. Le rond garde 14 de côté, la cible en couvre 44 sans
/// changer l'encombrement.
public struct MeeshyDeleteDot: View {
    private let label: String
    private let action: () -> Void

    public init(label: String, action: @escaping () -> Void) {
        self.label = label
        self.action = action
    }

    public var body: some View {
        let recipe = MeeshyDeleteDotRecipe.resolve()
        Button(action: action) {
            Image(systemName: MeeshyDeleteDotRecipe.glyph)
                .font(MeeshyFont.relative(CGFloat(recipe.glyphSize), weight: .bold))
                .foregroundStyle(MeeshyColors.onMedia)
                .padding(CGFloat(recipe.glyphPadding))
                .frame(minWidth: CGFloat(recipe.diameter), minHeight: CGFloat(recipe.diameter))
                .background(Circle().fill(MeeshyColors.plateauNoir.opacity(recipe.fillOpacity)))
                .contentShape(Rectangle().inset(by: CGFloat(-recipe.hitOutset)))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text(verbatim: label))
    }
}
