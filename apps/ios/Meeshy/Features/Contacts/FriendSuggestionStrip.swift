import SwiftUI
import MeeshySDK
import MeeshyUI

/// La bande des suggestions d'amis (#21315), posée sous les actions de démarrage de la liste de
/// conversations : une carte par personne, puis « Voir tout » qui mène à la vue Amis.
///
/// Cache d'abord : la bande se peint depuis le cache et se revalide en silence, sans aucun indicateur de
/// chargement. Sans suggestion, elle n'occupe aucune place.
struct FriendSuggestionStrip: View {
    /// La file porte jusqu'à cent personnes (#26118) : la bande en montre les premières, « Voir tout » le reste.
    static let maxCards = 12

    @ObservedObject var viewModel: FriendSuggestionsViewModel
    let isDark: Bool
    /// La marge de l'hôte que la bande traverse pour défiler d'un bord à l'autre.
    var hostInset: CGFloat = 0
    var onOpenProfile: (FriendSuggestion) -> Void = { _ in }
    var onSeeAll: () -> Void = {}

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            if !viewModel.suggestions.isEmpty {
                Text(String(localized: "friends.suggestions.title", defaultValue: "Suggestions d'amis", bundle: .main))
                    .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .bold))
                    .foregroundStyle(MeeshyColors.textPrimary(isDark: isDark))
                    .accessibilityAddTraits(.isHeader)
                cards
            }
        }
        .task { await viewModel.load() }
        .accessibilityIdentifier("friends.suggestions.strip")
    }

    private var cards: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(alignment: .top, spacing: MeeshySpacing.sm) {
                ForEach(viewModel.suggestions.prefix(Self.maxCards)) { suggestion in
                    FriendSuggestionCard(
                        suggestion: suggestion,
                        isDark: isDark,
                        onOpen: { onOpenProfile(suggestion) },
                        onDismiss: { Task { await viewModel.dismiss(userId: suggestion.id) } }
                    )
                    .equatable()
                }
                FriendSuggestionSeeAllCard(isDark: isDark, action: onSeeAll)
            }
            .padding(.horizontal, hostInset)
            .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.horizontal, -hostInset)
    }
}

// MARK: - « Voir tout »

/// La dernière carte de la bande : elle ouvre la vue Amis.
struct FriendSuggestionSeeAllCard: View {
    let isDark: Bool
    let action: () -> Void

    var body: some View {
        Button {
            action()
        } label: {
            VStack(spacing: MeeshySpacing.sm) {
                Image(systemName: "person.2.fill")
                    .font(MeeshyFont.relative(MeeshyIconSize.xl, weight: .semibold))
                    .foregroundStyle(MeeshyColors.indigo500)
                    .accessibilityHidden(true)
                Text(String(localized: "friends.suggestions.see-all", defaultValue: "Voir tout", bundle: .main))
                    .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold))
                    .foregroundStyle(MeeshyColors.indigo500)
                Image(systemName: "chevron.forward")
                    .font(MeeshyFont.relative(MeeshyIconSize.xxs, weight: .bold))
                    .foregroundStyle(MeeshyColors.textMuted(isDark: isDark))
                    .accessibilityHidden(true)
            }
            .padding(MeeshySpacing.md)
            .frame(width: FriendSuggestionCard.width)
            .frame(maxHeight: .infinity)
            .contentShape(Rectangle())
            .modifier(FriendsGlass(tint: MeeshyColors.indigo500))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(String(localized: "friends.suggestions.see-all.a11y", defaultValue: "Voir toutes les suggestions d'amis", bundle: .main))
        .accessibilityIdentifier("friends.suggestions.see-all")
    }
}
