import SwiftUI
import MeeshyUI

// MARK: - Ce que le chrome de la liste ouvre GRANDIT depuis son bouton (#21692)

/// **Règle 4 de la passe d'interface (#21517)** : un bouton qui affiche quelque
/// chose le fait paraître ancré à lui. La nouvelle conversation et le lien de
/// partage grandissent depuis le « + » de l'en-tête, la recherche globale depuis
/// la rangée « Chercher partout ». Transition zoom d'iOS 18 par les atomes
/// `zoomTransitionSource` / `zoomTransitionDestination` (MeeshyUI), sur le
/// namespace que la racine pose. Ouverte au clavier (⌘N, ⌘F) sans source à
/// l'écran, ou sous iOS 16-17, la feuille garde la présentation système.
nonisolated enum ListChromeZoom: String, CaseIterable {
    case plus = "list-chrome:plus"
    case searchEverywhere = "list-chrome:search-everywhere"

    var sourceID: String { rawValue }
}

/// Marque le bouton qui ouvre : la SOURCE du zoom.
struct ListChromeZoomSource: ViewModifier {
    let source: ListChromeZoom
    @Environment(\.zoomTransitionNamespace) private var namespace

    init(_ source: ListChromeZoom) { self.source = source }

    func body(content: Content) -> some View {
        content.zoomTransitionSource(id: source.sourceID, in: namespace)
    }
}

/// Pose le zoom sur la feuille ouverte : la DESTINATION.
struct ListChromeZoomDestination: ViewModifier {
    let source: ListChromeZoom
    @Environment(\.zoomTransitionNamespace) private var namespace

    init(_ source: ListChromeZoom) { self.source = source }

    func body(content: Content) -> some View {
        content.zoomTransitionDestination(sourceID: source.sourceID, in: namespace)
    }
}

struct NewConversationSheetHost: ViewModifier {
    @Binding var isPresented: Bool
    let statusViewModel: StatusViewModel
    /// La racine pose ce namespace SOUS l'hôte : la feuille ne le reçoit pas d'elle-même.
    let zoomNamespace: Namespace.ID

    func body(content: Content) -> some View {
        content
            .sheet(isPresented: $isPresented) {
                NewConversationView()
                    .environmentObject(statusViewModel)
                    .presentationDetents([.large])
                    .presentationDragIndicator(.visible)
                    .closesForConversationOpening(.sheet)
                    .modifier(ListChromeZoomDestination(.plus))
                    .environment(\.zoomTransitionNamespace, zoomNamespace)
            }
            .modifier(PublishesSceneAction(keyPath: \.meeshyNewConversation, perform: { isPresented = true }))
            .onReceive(NotificationCenter.default.publisher(for: .meeshyOpenNewConversation)) { _ in isPresented = true }
    }
}

extension Notification.Name {
    /// « Créer une conversation » d'un écran qui n'est pas la liste — ma fiche de la carte (#24113) : la racine ouvre
    /// la même feuille que le « + » de l'en-tête et ⌘N.
    static let meeshyOpenNewConversation = Notification.Name("meeshy.openNewConversation")
}

struct GlobalSearchCoverHost: ViewModifier {
    @Binding var isPresented: Bool
    let conversationViewModel: ConversationListViewModel
    let router: Router

    func body(content: Content) -> some View {
        content
            .fullScreenCover(isPresented: $isPresented) {
                GlobalSearchView(initialQuery: conversationViewModel.searchTextModel.searched)
                    .environmentObject(conversationViewModel)
                    .modifier(MeeshyRouterInjection(router: router))
                    .modifier(ListChromeZoomDestination(.searchEverywhere))
            }
            .modifier(PublishesSceneAction(keyPath: \.meeshySearch, perform: { isPresented = true }))
    }
}
