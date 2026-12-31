import MeeshySDK
import MeeshyUI
import SwiftUI

/// Ce que dit le bandeau de recherche d'une conversation (#26913) : « aucun résultat » attend que la recherche soit finie.
nonisolated struct ConversationSearchBannerState: Equatable {
    enum Announcement: Equatable { case searching, nothingFound, found(Int) }

    let announcement: Announcement?
    let offersFurther: Bool

    init(count: Int, isSearching: Bool, hasMore: Bool) {
        offersFurther = hasMore && !isSearching
        if count > 0 {
            announcement = .found(count)
        } else if isSearching {
            announcement = .searching
        } else {
            announcement = hasMore ? nil : .nothingFound
        }
    }
}

/// Le bandeau posé sur le fil filtré, et le chemin vers la suite quand le serveur en a.
struct ConversationSearchBanner: View {
    let state: ConversationSearchBannerState
    let textColor: Color
    let accentColor: String
    let searchFurther: @MainActor () async -> Void

    var body: some View {
        if let label {
            HStack(spacing: MeeshySpacing.xsPlus) {
                Image(systemName: state.announcement == .nothingFound ? "magnifyingglass" : "text.magnifyingglass")
                    .font(MeeshyFont.relative(MeeshyIconSize.xs, weight: .semibold))
                Text(label)
                    .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .medium))
                    .lineLimit(1)
            }
            .foregroundColor(textColor)
            .padding(.horizontal, MeeshySpacing.md)
            .padding(.vertical, MeeshySpacing.xsPlus)
            .meeshyGlass(in: Capsule(), tone: .theme)
            .shadow(color: .black.opacity(MeeshyOpacity.subtle), radius: 3, y: 1)
            .padding(.top, MeeshySpacing.xsPlus)
            .allowsHitTesting(false)
        }
        if state.offersFurther { furtherButton }
    }

    /// Un fil filtré trop court ne défile pas, et une page ratée se redemande : la suite a aussi son bouton.
    private var furtherButton: some View {
        Button {
            Task { await searchFurther() }
        } label: {
            Text(String(localized: "search.messages.further", defaultValue: "Chercher plus loin", bundle: .main))
                .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .semibold))
                .foregroundStyle(Color(hex: accentColor))
                .padding(.horizontal, MeeshySpacing.md)
                .frame(minHeight: 44)
                .contentShape(Capsule())
                .meeshyGlass(in: Capsule(), tone: .theme, isInteractive: true)
        }
        .buttonStyle(MeeshyPointerButtonStyle())
        .padding(.top, MeeshySpacing.xsPlus)
    }

    private var label: String? {
        switch state.announcement {
        case .searching: String(localized: "conversation.view.search.searching", defaultValue: "Recherche…", bundle: .main)
        case .nothingFound: String(localized: "conversation.view.search.no_results", defaultValue: "Aucun résultat", bundle: .main)
        case .found(let count): String.localizedStringWithFormat(String(localized: "conversation.view.search.results_count", bundle: .main), count)
        case nil: nil
        }
    }
}
