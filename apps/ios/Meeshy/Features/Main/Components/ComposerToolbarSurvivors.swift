import SwiftUI
import MeeshyUI

// ============================================================================
// MARK: - Ce que la rangée d'outils effacée ne peut pas emporter (décision 19)
// ============================================================================
//
// Panneau d'ajout ouvert (écrans 10 et 11 de la barre) ou prise en cours, la
// rangée d'outils s'efface. Le compteur de la loi 13 et le ⌄ de l'hôte lui
// survivent (`ComposerToolbarRowLaw.survivors`) ; la langue, elle, vit dans le
// champ, juste après (@) (loi 10).

/// Loi 13 (#22490) : visible à 50 restants, négatif et rouge au-delà.
struct ComposerCharacterCounter: View {
    let budget: ComposerCharacterBudget
    let mutedColor: Color

    var body: some View {
        if let compte = budget.label {
            Text(compte).font(.system(.caption2, design: .monospaced)).fontWeight(.semibold)
                .foregroundColor(budget.blocksSend ? MeeshyColors.error : mutedColor)
                .accessibilityLabel(budget.spoken() ?? compte)
                .modifier(ComposerFloatingGlass(outset: MeeshySpacing.xs))
                .transition(.opacity)
        }
    }
}

/// La rangée de secours : le compteur puis le ⌄, à l'angle droit du verre, à la
/// hauteur de la rangée d'outils qu'elle remplace.
struct ComposerToolbarSurvivorRow<Fold: View>: View {
    let survivors: [ComposerToolbarRowLaw.Survivor]
    let budget: ComposerCharacterBudget
    let mutedColor: Color
    @ViewBuilder let fold: Fold

    var body: some View {
        HStack(spacing: 6) {
            Spacer(minLength: 0)
            if survivors.contains(.counter) {
                ComposerCharacterCounter(budget: budget, mutedColor: mutedColor)
            }
            if survivors.contains(.fold) {
                fold
            }
        }
        .frame(minHeight: 30)
    }
}

/// **(@) juste avant (FR), dans le champ** (loi 10, écrans 1, 4, 10 et 11) : une
/// colonne du champ, après le texte — un texte long passe à la ligne AVANT elles,
/// jamais dessous ; au repos comme panneau ouvert.
struct ComposerFieldTrailingDoors<Language: View>: View {
    let offersMentions: Bool
    let accent: Color
    var mostActive: ComposerMostActiveMentions? = nil
    let onMention: () -> Void
    @ViewBuilder let language: Language

    var body: some View {
        HStack(spacing: 0) {
            if offersMentions {
                // Sa cible de 44 pt déborde du champ sans le grandir : la capsule garde la cote du (+).
                ComposerMentionDoor(accent: accent, mostActive: mostActive, action: onMention)
                    .padding(.vertical, -(MeeshyControlSize.tapTarget - ComposerBarMetrics.controlSide) / 2)
            }
            language
                .padding(.trailing, MeeshySpacing.xs)
        }
    }
}

/// La capsule de verre du champ, désignée pour la mesure : la pastille de langue
/// vit dedans (#9254, loi 10).
nonisolated enum ComposerFieldCapsule {
    static let accessibilityID = "composer.field.capsule"
}
