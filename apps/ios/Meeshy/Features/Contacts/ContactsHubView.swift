import SwiftUI
import Combine
import MeeshySDK
import MeeshyUI

/// Ce que `Route.contacts` ouvre : le hub People pour les appels et le clavier, « Mes amis » et
/// « Mes cercles » pour leurs routes (#21587). Les liens existants (`Route.contacts(.contacts)`,
/// `Route.contacts(.circles, circle:)`, `ProfileDoor`) mènent ainsi à ces écrans ; la vue Amis
/// ouvre « Mes cercles » par son bouton Cercles et porte ses amis dans sa section « Amis ».
struct PeopleRouteDestination: View {
    let tab: PeopleTab
    let circle: RelationLevel?

    var body: some View {
        switch tab {
        case .calls, .keypad:
            ContactsHubView(initialTab: tab)
        case .contacts:
            MyFriendsScreen()
        case .circles:
            MyCirclesScreen(focusedLevel: circle)
        }
    }
}

/// Le hub People : le journal d'appels et le clavier, sous un en-tête qui se replie, en pages
/// qui glissent. Mes amis, mes cercles et le carnet s'ouvrent depuis la vue Amis (#21587).
struct ContactsHubView: View {
    private var theme: ThemeManager { ThemeManager.shared }
    @Environment(\.routerCommands) private var router
    @State private var scrollRelay = ScrollOffsetRelay()
    @State private var selectedTab: PeopleTab
    @State private var confirmsClearCalls = false
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion

    @StateObject private var keypadVM = KeypadViewModel()
    @StateObject private var callsVM = CallsViewModel(kernel: ConversationLockManager.shared)

    /// - Parameter initialTab: l'onglet ouvert, parmi `PeopleTab.hubTabs` ; un autre rend le journal.
    init(initialTab: PeopleTab = .calls) {
        _selectedTab = State(initialValue: PeopleTab.hubTabs.contains(initialTab) ? initialTab : .calls)
    }

    var body: some View {
        VStack(spacing: 0) {
            // Seul ce reader se re-rend au fil du scroll — la racine écrit
            // `scrollRelay.offset` sans s'y abonner (P1-1).
            ScrollOffsetReader(relay: scrollRelay) { offset in
                CollapsibleHeader(
                    title: String(localized: "contacts.hub.title", defaultValue: "Téléphone", bundle: .main),
                    scrollOffset: offset,
                    onBack: { router.pop() },
                    titleColor: theme.textPrimary,
                    backArrowColor: MeeshyColors.indigo500,
                    backgroundColor: theme.backgroundPrimary,
                    trailing: { moreMenu }
                )
            }

            tabBar
            tabContent
        }
        .background(theme.backgroundPrimary.ignoresSafeArea())
        .navigationBarHidden(true)
        .adaptiveOnChange(of: selectedTab) { _, _ in
            // Re-expand the header when switching tabs (the freshly shown tab's
            // offset only re-fires once the user scrolls it).
            scrollRelay.offset = 0
        }
    }

    // MARK: - ⋯

    /// Le rare et le destructif quittent le repos (règle 2) : « Tout effacer » le journal ne paraît qu'au ⋯,
    /// sur l'onglet Appels, et seulement quand le journal a quelque chose à effacer. La confirmation reste.
    @ViewBuilder
    private var moreMenu: some View {
        if selectedTab == .calls, !callsVM.calls.isEmpty {
            Menu {
                Button(role: .destructive) {
                    confirmsClearCalls = true
                } label: {
                    Label(String(localized: "calls.clearAll", defaultValue: "Tout effacer", bundle: .main), systemImage: "trash")
                }
                .accessibilityHint(String(localized: "calls.clearAll.confirm.message", defaultValue: "Les autres participants gardent le leur.", bundle: .main))
            } label: {
                MeeshyGlassButtonFace(systemImage: "ellipsis", size: .s40, tone: .theme, glyphTint: MeeshyColors.indigo500)
                    .contentShape(Rectangle().inset(by: -MeeshyGlassButtonSize.s40.hitSlack))
            }
            .accessibilityLabel(String(localized: "friends.toolbar.more", defaultValue: "Plus d'options", bundle: .main))
            .accessibilityIdentifier("calls.more")
            .meeshyTransition(.scale.combined(with: .opacity))
        }
    }

    // MARK: - Tab Bar

    private var tabBar: some View {
        HStack(spacing: 0) {
            ForEach(PeopleTab.hubTabs, id: \.self) { tab in
                tabButton(tab)
            }
        }
        .padding(.horizontal, MeeshySpacing.sm)
        .overlay(alignment: .bottom) {
            Divider().opacity(MeeshyOpacity.medium)
        }
    }

    private func tabButton(_ tab: PeopleTab) -> some View {
        let isSelected = selectedTab == tab
        return HubTabButton(icon: tab.icon, title: tab.title, badge: 0, isSelected: isSelected, selection: selectedTab) {
            let reduce = MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)
            meeshyWithMotion(.travel, reduceMotion: reduce) { selectedTab = tab }
        }
        .accessibilityLabel("\(String(localized: "contacts.tab.prefix", defaultValue: "Onglet", bundle: .main)) \(tab.title)")
        .accessibilityAddTraits(isSelected ? [.isSelected] : [])
    }

    // MARK: - Tab Content

    private var tabContent: some View {
        TabView(selection: $selectedTab) {
            CallsTab(
                viewModel: callsVM,
                confirmsClearAll: $confirmsClearCalls,
                isActive: selectedTab == .calls,
                onScrollOffsetChange: { scrollRelay.offset = $0 }
            )
            .tag(PeopleTab.calls)

            KeypadTab(
                viewModel: keypadVM,
                isActive: selectedTab == .keypad,
                onScrollOffsetChange: { scrollRelay.offset = $0 }
            )
            .tag(PeopleTab.keypad)
        }
        .tabViewStyle(.page(indexDisplayMode: .never))
        .meeshyMotion(.travel, value: selectedTab)
    }
}
