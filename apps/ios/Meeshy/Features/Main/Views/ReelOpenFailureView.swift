import SwiftUI
import MeeshyUI

/// **L'état d'échec du lecteur de réels (#6508).**
///
/// Ouvert depuis une notification, le lecteur n'avait aucun état d'échec : la
/// route retombait sur le détail du post, qui refaisait la requête. Il s'ouvre
/// désormais sur la cause, avec la phrase que partagent le détail et la cible
/// story (`ContentFetchFailure+Copy`). Réessayer n'est proposé que si réessayer
/// peut aboutir, et remplit le lecteur déjà ouvert (`ReelsPresenter`).
///
/// Le corps est le bloc d'état du kit (K38, #25461) : la même forme que la
/// panne du pager (`ReelsLoadFailureState`), le même « Réessayer » en attente.
struct ReelOpenFailureView: View {
    let failure: ContentFetchFailure
    let onRetry: @MainActor () async -> Void
    let onClose: () -> Void

    @State private var isRetrying = false

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()

            MeeshyStateBlock(
                kind: ReelOpenFailurePresentation.kind(for: failure),
                title: failure.title,
                message: failure.message,
                primary: action(ReelOpenFailurePresentation.primaryExit(for: failure)),
                secondary: ReelOpenFailurePresentation.secondaryExit(for: failure).map(action),
                art: .none,
                systemImage: failure.symbolName
            )
            // Le fond est le noir du média, quel que soit le thème de l'app.
            .environment(\.colorScheme, .dark)
        }
    }

    private func action(_ exit: ReelOpenFailurePresentation.Exit) -> MeeshyStateBlockAction {
        switch exit {
        case .retry:
            return MeeshyStateBlockAction(
                title: String(localized: "feed.post.detail.loadFailed.retry", defaultValue: "Réessayer", bundle: .main),
                isPending: isRetrying,
                perform: retry
            )
        case .back:
            return MeeshyStateBlockAction(
                title: String(localized: "feed.post.detail.unavailable.back", defaultValue: "Retour", bundle: .main),
                perform: onClose
            )
        }
    }

    private func retry() {
        guard !isRetrying else { return }
        Task {
            isRetrying = true
            await onRetry()
            isRetrying = false
        }
    }
}

/// Ce que le bloc d'un réel introuvable dit et propose, pur (#25461).
enum ReelOpenFailurePresentation {
    enum Exit: Equatable {
        case retry
        case back
    }

    static func kind(for failure: ContentFetchFailure) -> MeeshyStateBlockKind {
        switch failure {
        case .network: return .offline
        case .server: return .error
        case .forbidden, .notFound: return .denied
        }
    }

    /// Réessayer en principal quand réessayer peut aboutir ; sinon Retour.
    static func primaryExit(for failure: ContentFetchFailure) -> Exit {
        failure.offersRetry ? .retry : .back
    }

    static func secondaryExit(for failure: ContentFetchFailure) -> Exit? {
        failure.offersRetry ? .back : nil
    }
}
