import SwiftUI
import MeeshyUI

/// **Le pied du texte d'une publication** (#26425) — une loi pour la carte du fil et pour le détail. Sous le texte, une
/// seule ligne : « voir plus » ou « voir moins » quand il se replie, puis « Voir en français » quand il se traduit.
/// L'en-tête ne porte pas la marque. Les hôtes rendent cette liste par `PostTextFootLine` : l'ordre vit ici, et là
/// seulement.
nonisolated enum PostTextFoot {
    enum Slot: Hashable { case fold, translate }

    /// Le repli garde sa place au bord de début, la marque le suit sur la même ligne ; sans repli, elle est seule.
    static func line(isFoldable: Bool, showsTranslation: Bool) -> [Slot] {
        let fold: [Slot] = isFoldable ? [.fold] : []
        let translate: [Slot] = showsTranslation ? [.translate] : []
        return fold + translate
    }

    /// Sur la carte du fil, un texte déplié garde « voir moins » tant qu'il est déplié, même quand la version choisie
    /// tient sans repli ; replié, le repli ne paraît que sur un texte coupé.
    static func foldsOnCard(isTruncated: Bool, isExpanded: Bool) -> Bool {
        isTruncated || isExpanded
    }
}

/// **La ligne au pied du texte d'une publication** : le repli et la marque de traduction, dans l'ordre de
/// `PostTextFoot`. Sans rien à replier ni à traduire, elle n'existe pas. Aux tailles de texte d'accessibilité, ses deux
/// emplacements passent l'un sous l'autre, comme la rangée d'actions d'un commentaire.
struct PostTextFootLine<Fold: View, Mark: View>: View {
    let isFoldable: Bool
    let showsTranslation: Bool
    @ViewBuilder let fold: () -> Fold
    @ViewBuilder let mark: () -> Mark
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let slots = PostTextFoot.line(isFoldable: isFoldable, showsTranslation: showsTranslation)
        if !slots.isEmpty {
            let layout = typeSize.isAccessibilitySize
                ? AnyLayout(VStackLayout(alignment: .leading, spacing: MeeshySpacing.xs))
                : AnyLayout(HStackLayout(spacing: MeeshySpacing.md))
            layout {
                ForEach(slots, id: \.self) { slot in
                    switch slot {
                    case .fold: fold()
                    case .translate: mark()
                    }
                }
            }
        }
    }
}

/// « voir plus » et « voir moins » sous le texte d'une carte du fil. Replié, le libellé garde une hauteur de ligne
/// compacte et sa cible de 44 pt ne s'étend que vers le bas, jamais vers le texte du post.
struct FeedPostTextFold: View {
    let isExpanded: Bool
    let color: Color
    let onToggle: () -> Void

    var body: some View {
        if isExpanded {
            Text(String(localized: "feed.post.see_less", defaultValue: "voir moins", bundle: .main))
                .font(.subheadline.weight(.medium))
                .foregroundColor(color)
                .onTapGesture { onToggle() }
                .accessibilityAddTraits(.isButton)
                .accessibilityAction { onToggle() }
                .accessibilityHint(String(localized: "a11y.feed.post.see_less.hint", defaultValue: "Réduit le texte", bundle: .main))
        } else {
            Text(String(localized: "feed.post.see_more", defaultValue: "voir plus", bundle: .main))
                .font(.subheadline.weight(.medium))
                .foregroundColor(color)
                .frame(minHeight: 24)
                .contentShape(DownwardExtendedTapShape(extraBottom: 20))
                .textSelection(.disabled)
                .highPriorityGesture(TapGesture().onEnded { onToggle() })
                .accessibilityIdentifier("feed.post.see_more")
                .accessibilityAddTraits(.isButton)
                .accessibilityAction { onToggle() }
                .accessibilityHint(String(localized: "a11y.feed.post.see_more.hint", defaultValue: "Affiche le texte complet", bundle: .main))
        }
    }
}
