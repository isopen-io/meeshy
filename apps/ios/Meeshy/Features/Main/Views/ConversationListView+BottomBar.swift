import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Bottom Bar Overlay
// Search bar + communities carousel, in ONE glass plate (#25385). Extracted into its
// own View struct for the same type-complexity reason as the header. Owns
// its `searchBounce` animation state locally.
struct ConversationListBottomBar: View {
    @Binding var showSearchOverlay: Bool
    var isSearching: FocusState<Bool>.Binding
    @Binding var showWidgetPreview: Bool
    @Binding var showGlobalSearch: Bool
    let userCommunities: [MeeshyCommunity]

    @EnvironmentObject var conversationViewModel: ConversationListViewModel
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion

    @State private var searchBounce = false
    /// La VACUITÉ du texte de recherche, remontée par l'hôte du champ — la
    /// seule chose que cette barre ait à savoir de la frappe. Un `@Binding`
    /// sur le texte lui-même la ferait se re-rendre à chaque caractère, ce
    /// que l'isolement du modèle vient précisément d'éviter (#7158).
    @State private var searchTextIsEmpty = true
    /// La largeur offerte à la plaque, mesurée : la loi en prend la moitié au repos (#25385).
    @State private var availableWidth: CGFloat = 0

    private var theme: ThemeManager { ThemeManager.shared }
    private var isActive: Bool { isSearching.wrappedValue || showSearchOverlay }
    private var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }
    private var focusRing: AnyShapeStyle {
        AnyShapeStyle(LinearGradient(colors: [MeeshyColors.error, MeeshyColors.indigo300], startPoint: .leading, endPoint: .trailing))
    }

    /// La barre ne s'agrandit qu'au focus, ou tant qu'une requête filtre la liste (#25385).
    private var isExpanded: Bool {
        ConversationSearchRestLaw.isExpanded(focused: isActive, queryIsEmpty: searchTextIsEmpty)
    }

    private static let plateShape = RoundedRectangle(cornerRadius: MeeshyRadius.xxl, style: .continuous)

    var body: some View {
        VStack(spacing: 0) {
            Spacer()

            // Une plaque toujours visible (sauf défilement vers le bas) ; plancher de la pastille (#10840)
            searchPlate.docksSyncPill(liftAboveEdge: MeeshySpacing.sm)
        }
        // #11036 — la bande se replie dès le premier caractère, et revient au champ vidé.
        .animation(MeeshyMotion.animation(.rise, reduce: reduceMotion), value: searchTextIsEmpty)
    }

    /// **UN verre** (#25385) : au repos, la moitié de la largeur ; au focus, toute la largeur, et le panneau
    /// des communautés paraît DANS la plaque, au-dessus du champ — comme la plaque de saisie porte la réponse
    /// ou l'édition au-dessus de sa ligne (#8417).
    private var searchPlate: some View {
        VStack(spacing: 0) {
            // Le panneau du focus : ses communautés (#10924, jamais de filtres —
            // ils vivent en tête de liste) et « Chercher partout » (#21692).
            if showSearchOverlay {
                searchPanel
                    .transition(.opacity.combined(with: .move(edge: .bottom)))
            }
            themedSearchBar
        }
        .frame(maxWidth: ConversationSearchRestLaw.plateWidth(available: availableWidth, expanded: isExpanded))
        .meeshyGlass(in: Self.plateShape, tone: .theme)
        // Le contour porte l'état « recherche ouverte » : il reste par-dessus le verre.
        .overlay(Self.plateShape.stroke(focusRing, lineWidth: MeeshyBorder.strong).opacity(isActive ? 1 : 0).allowsHitTesting(false))
        .scaleEffect(searchBounce ? 1.02 : 1.0)
        .frame(maxWidth: .infinity)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { availableWidth = $0 }
        .meeshyMotion(.morph, value: isExpanded)
        .adaptiveOnChange(of: isSearching.wrappedValue) { _, newValue in
            meeshyWithMotion(.morph, reduceMotion: reduceMotion) { searchBounce = newValue }
            let shown = ConversationSearchCommunitiesBandLaw.isShown(afterFocusChangeTo: newValue)
            guard shown != showSearchOverlay else { return }
            meeshyWithMotion(.morph, reduceMotion: reduceMotion) { showSearchOverlay = shown }
        }
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.bottom, MeeshySpacing.lg)
    }

    private var searchPanel: some View {
        VStack(spacing: 0) {
            if ConversationSearchCommunitiesBandLaw.drawsBand(for: userCommunities, queryIsEmpty: searchTextIsEmpty) {
                ConversationSearchCommunitiesBand(communities: userCommunities) { isSearching.wrappedValue = false }
                    .padding(.vertical, MeeshySpacing.smPlus)
            }
            ConversationSearchEverywhereRow(searchTextModel: conversationViewModel.searchTextModel) {
                showGlobalSearch = true
            }
        }
        .padding(.top, MeeshySpacing.xsPlus)
    }

    // MARK: - Themed Search Bar
    private var themedSearchBar: some View {
        HStack(spacing: MeeshySpacing.md) {
            // Magnifying glass: tappable to toggle search overlay (communities)
            Button {
                // La bande suit le focus (#10841) : la loupe le donne ou le reprend.
                isSearching.wrappedValue = !isActive
            } label: {
                Image(systemName: "magnifyingglass")
                    .font(MeeshyFont.relative(MeeshyIconSize.md, weight: .medium))
                    .foregroundStyle(isActive ? focusRing : AnyShapeStyle(theme.textMuted))
                    .scaleEffect(isActive ? 1.15 : 1.0)
                    .animation(MeeshyMotion.animation(.morph, reduce: reduceMotion), value: isActive)
                    .meeshyTouchMargin(horizontal: ConversationSearchBarGlyphs.horizontalMargin, vertical: ConversationSearchBarGlyphs.verticalMargin)
            }
            .accessibilityLabel(String(localized: "accessibility.search", defaultValue: "Rechercher"))
            .accessibilityHint(String(localized: "accessibility.search.list.hint", defaultValue: "Ouvre la recherche de conversations et vos communautés"))
            // La recherche déjà ouverte ne se disait que par un dégradé et un
            // `scaleEffect` — rien pour VoiceOver (253i, #4266).
            .toggleStateAccessibility(isToggle: true, isActive: isActive)

            // Seul cet hôte se re-rend à la frappe — cette barre, et la liste
            // au-dessus d'elle, n'apprennent du texte que sa VACUITÉ (#7158).
            ConversationSearchFieldHost(
                searchTextModel: conversationViewModel.searchTextModel,
                isSearching: isSearching,
                isEmpty: $searchTextIsEmpty
            )

            // Dashboard / widget button. La recherche globale a quitté le repos :
            // la rangée « Chercher partout » du panneau et ⌘F l'ouvrent (#21692).
            Button {
                showWidgetPreview = true
            } label: {
                Image(systemName: "square.grid.2x2")
                    .font(MeeshyFont.relative(MeeshyIconSize.md, weight: .medium))
                    .foregroundStyle(
                        LinearGradient(colors: [MeeshyColors.warning, MeeshyColors.indigo500], startPoint: .topLeading, endPoint: .bottomTrailing)
                    )
                    .meeshyTouchMargin(horizontal: ConversationSearchBarGlyphs.horizontalMargin, vertical: ConversationSearchBarGlyphs.verticalMargin)
            }
            .accessibilityLabel(String(localized: "accessibility.dashboard", defaultValue: "Tableau de bord"))
            .accessibilityHint(String(localized: "accessibility.dashboard.hint", defaultValue: "Ouvre le tableau de bord avec les widgets"))
        }
        // Au repos la plaque est étroite : ses marges se resserrent pour laisser la place au champ.
        .padding(.horizontal, isExpanded ? MeeshySpacing.lg : MeeshySpacing.md)
        .padding(.vertical, MeeshySpacing.md)
    }
}

/// Les glyphes de la barre de recherche sont dessinés à ~20 pt (#21692) : leur
/// zone de toucher s'étend en hauteur jusqu'à 44 pt, et en largeur de la moitié
/// de l'écart de l'`HStack` (`md`), pour ne jamais mordre sur le voisin.
nonisolated enum ConversationSearchBarGlyphs {
    static let drawnSide = MeeshyIconSize.md
    static let horizontalMargin = MeeshyTapTarget.margin(forVisualSide: drawnSide, room: MeeshySpacing.md / 2)
    static let verticalMargin = MeeshyTapTarget.margin(forVisualSide: drawnSide)
}

/// **La recherche globale quitte le repos, pas la liste** (#21692) : une rangée
/// « Chercher partout » paraît dès le focus — requête vide comprise, pour garder
/// l'accès aux recherches récentes — et cite la requête quand il y en a une.
nonisolated enum ConversationSearchEverywhereLaw {
    static func quotedQuery(_ text: String) -> String? {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }
}

// MARK: - Hôte du champ de recherche (#7158)

/// Seul abonné du texte de recherche : ce champ DESSINE la frappe, il doit
/// donc se re-rendre à chaque caractère. La barre qui l'héberge — et la liste
/// de conversations au-dessus d'elle — n'en apprend que la VACUITÉ, un
/// changement rare.
///
/// Même dispositif que `ComposerTextHost` pour le texte du composeur (#4105) :
/// le modèle vit hors de l'arbre de dépendances de la racine, un hôte dédié
/// l'observe.
struct ConversationSearchFieldHost: View {
    @ObservedObject var searchTextModel: ConversationSearchTextModel
    /// Un code posé (#26798) : le clavier ne l'apprend pas, donc ne le propose à personne.
    @State private var asksCode = false
    var isSearching: FocusState<Bool>.Binding
    @Binding var isEmpty: Bool

    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion

    private var theme: ThemeManager { ThemeManager.shared }
    private var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }

    var body: some View {
        TextField(
            String(localized: "search.placeholder", defaultValue: "Rechercher..."),
            text: $searchTextModel.text
        )
            .focused(isSearching)
            .autocorrectionDisabled(asksCode)
            .task { asksCode = ConversationLockManager.shared.asksProtectedCode }
            .onReceive(ConversationLockManager.shared.objectWillChange.receive(on: DispatchQueue.main)) {
                asksCode = ConversationLockManager.shared.asksProtectedCode
            }
            .foregroundColor(theme.textPrimary)
            .font(MeeshyFont.relative(MeeshyFont.bodySize))
            .accessibilityLabel(String(localized: "conversation.list.search_conversations", defaultValue: "Rechercher des conversations", bundle: .main))
            .adaptiveOnChange(of: searchTextModel.text.isEmpty, initial: true) { _, nowEmpty in
                isEmpty = nowEmpty
            }
            .onReceive(searchTextModel.codeTyped) {
                isSearching.wrappedValue = false
                HapticFeedback.success()
                UIAccessibility.post(notification: .announcement, argument: ConversationShelfCopy.protected)
            }

        if !searchTextModel.text.isEmpty {
            Button {
                meeshyWithMotion(.rise, reduceMotion: reduceMotion) { searchTextModel.text = "" }
            } label: {
                Image(systemName: "xmark.circle.fill")
                    .foregroundStyle(MeeshyColors.error)
                    .meeshyTouchMargin(horizontal: ConversationSearchBarGlyphs.horizontalMargin, vertical: ConversationSearchBarGlyphs.verticalMargin)
            }
            .accessibilityLabel(String(localized: "accessibility.clear_search", defaultValue: "Effacer la recherche"))
            .meeshyPopTransition()
        }
    }
}

// MARK: - « Chercher partout » (#21692)

/// La rangée du panneau qui ouvre la recherche globale (messages, posts,
/// utilisateurs). Elle cite la requête : comme l'hôte du champ, elle observe
/// le modèle de texte, et elle seule se re-rend à la frappe (#7158).
struct ConversationSearchEverywhereRow: View {
    @ObservedObject var searchTextModel: ConversationSearchTextModel
    let onOpen: () -> Void

    private var theme: ThemeManager { ThemeManager.shared }

    private var title: String {
        guard let query = ConversationSearchEverywhereLaw.quotedQuery(searchTextModel.searched) else {
            return String(localized: "search.everywhere", defaultValue: "Chercher partout")
        }
        return String(format: String(localized: "search.everywhere.query", defaultValue: "Chercher partout « %@ »"), query)
    }

    var body: some View {
        Button {
            onOpen()
        } label: {
            HStack(spacing: MeeshySpacing.smPlus) {
                Image(systemName: "text.magnifyingglass")
                    .font(MeeshyFont.relative(MeeshyIconSize.md, weight: .medium))
                    .foregroundStyle(MeeshyColors.indigo400)
                    .accessibilityHidden(true)
                Text(title)
                    .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .medium))
                    .foregroundStyle(theme.textPrimary)
                    .lineLimit(1)
                    .truncationMode(.middle)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, MeeshySpacing.lg)
            .frame(minHeight: MeeshyControlSize.tapTarget)
            .contentShape(Rectangle())
        }
        .buttonStyle(PressableButtonStyle())
        .modifier(ListChromeZoomSource(.searchEverywhere))
        .accessibilityHint(String(localized: "accessibility.global_search.hint", defaultValue: "Rechercher dans tous les messages, conversations et utilisateurs"))
        .accessibilityIdentifier("conversation-list-search-everywhere")
    }
}
