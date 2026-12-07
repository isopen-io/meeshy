import SwiftUI
import Combine
import os
import MeeshySDK
import MeeshyUI

struct FriendRequestListView: View {
    // Wired onto the conformant, cache-first + outbox `RequestsViewModel`
    // (already used by `RequestsTab`) instead of the ad-hoc, network-only
    // `FriendRequestListViewModel` this screen used to own. That local
    // ViewModel spinner-looped on every open and called `FriendService`
    // directly on respond — no cache seed, no optimistic update, no
    // OfflineQueue routing. `@StateObject` here creates the instance (this
    // is the route destination), mirroring `FriendRequestListViewModel`'s
    // former ownership.
    @StateObject private var viewModel = RequestsViewModel()
    private var theme: ThemeManager { ThemeManager.shared }
    @Environment(\.dismiss) private var dismiss
    @Environment(\.isPresented) private var isPresented
    @Environment(\.meeshyPanelDismiss) private var panelDismiss
    /// Retour operant dans les trois contextes de presentation : pile iPhone,
    /// panneau droit iPad (ni pile ni modale — d'ou l'inertie historique), sheet.
    private var back: PanelBackAction {
        PanelBackAction(isPresented: isPresented, dismiss: dismiss, panelDismiss: panelDismiss)
    }
    @Environment(\.routerCommands) private var router
    /// La personne dont une demande de Sang attend le rituel : c'est le seul chemin vers ce niveau.
    @State private var ritualTarget: CircleRitualTarget?

    var body: some View {
        VStack(spacing: 0) {
            header
            content
        }
        .background(theme.backgroundPrimary.ignoresSafeArea())
        .sheet(item: $ritualTarget) { target in
            BloodRitualView(target: target) {
                Task { await viewModel.loadReceived(forceNetwork: true) }
            }
        }
        .task {
            await viewModel.loadReceived()
            // Screen consulted → friend-request notifications should no
            // longer read as unread. Passe par le manager (et non le service) :
            // lui seul écrit aussi le cache durable et publie vers les vues —
            // l'appel direct laissait `isRead:false` dans le store GRDB, donc
            // les lignes repartaient non lues à la réouverture de la cloche.
            Task {
                await NotificationToastManager.shared.markRead(types: [
                    "friend_request", "contact_request",
                    "friend_accepted", "contact_accepted"
                ])
            }
        }
    }

    // MARK: - Header

    private var header: some View {
        HStack {
            Button {
                back()
            } label: {
                Image(systemName: "chevron.backward")
                    .font(.callout.weight(.semibold))
                    .foregroundStyle(theme.textPrimary)
                    // Seule sortie de l'écran, et la plus petite cible : le glyphe
                    // `.callout` seul fait ~17 pt. `alignment: .leading` étend la
                    // zone tactile vers la droite SANS déplacer le chevron (un
                    // frame nu le centrerait, soit ~13 pt vers la droite).
                    .frame(width: 44, height: 44, alignment: .leading)
                    .contentShape(Rectangle())
            }
            .accessibilityLabel(String(localized: "a11y.back", bundle: .main))

            Spacer()

            Text(String(localized: "friends.requests.title", defaultValue: "Demandes d'amis", bundle: .main))
                .font(.system(.body, design: .rounded, weight: .semibold))
                .foregroundStyle(theme.textPrimary)
                .accessibilityAddTraits(.isHeader)

            Spacer()

            // Contrepoids du contrôle de retour : suit sa largeur pour que le
            // titre reste centré.
            Color.clear.frame(width: 44)
        }
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.vertical, MeeshySpacing.md)
    }

    // MARK: - Content

    @ViewBuilder
    private var content: some View {
        // Cache-first: `RequestsViewModel.loadState` only reaches `.loading`
        // on a genuinely empty cache (cold start) — `.cachedFresh`/`.cachedStale`
        // already carry data into `receivedRequests` by the time they're set.
        // No spinner when cached data exists, per the architecture bible.
        if viewModel.loadState == .loading {
            VStack {
                Spacer()
                ProgressView()
                    .tint(MeeshyColors.brandPrimary)
                Spacer()
            }
        } else if viewModel.receivedRequests.isEmpty {
            emptyState
        } else {
            ScrollView(.vertical, showsIndicators: false) {
                // La ligne d'une demande est celle de la vue Amis (`FriendRequestRow`, vue Amis v3, O2) : « Refuser »
                // et « Accepter » en boutons libellés du kit, le rituel pour un Sang, l'aperçu à l'appui long.
                LazyVStack(alignment: .leading, spacing: 0) {
                    RequestsTab(
                        viewModel: viewModel,
                        section: .received,
                        requests: viewModel.receivedRequests,
                        onOpen: { router.openProfileSheet(ProfileSheetUser(username: $0.username)) },
                        onRitual: { ritualTarget = $0 }
                    )
                }
                .padding(.top, MeeshySpacing.sm)
            }
        }
    }

    // MARK: - Empty State

    // HIG-native content-unavailable state (real `ContentUnavailableView` on
    // iOS 17+, faithful iOS 16 fallback) — replaces the hand-rolled VStack
    // whose frozen `.system(size: 48)` hero glyph ignored Dynamic Type. The
    // native icon scales with Dynamic Type and groups title + description for
    // VoiceOver out of the box. Same glyph + existing i18n keys reused (0 new
    // keys), parity with StarredMessagesView (175i) / AddParticipantSheet (176i).
    // maxHeight fill keeps it vertically centred like the former Spacer sandwich.
    private var emptyState: some View {
        AdaptiveContentUnavailableView(
            String(localized: "friends.requests.empty.title", defaultValue: "Aucune demande", bundle: .main),
            systemImage: "person.2.slash"
        )
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}
