import SwiftUI
import Combine
import MeeshySDK
import MeeshyUI

/// Élit le réel le plus centré dans le viewport du feed et expose son id.
/// Source UNIQUE de "quel réel joue". Call-aware : pendant un appel, aucun
/// réel n'est actif (la session audio appartient à l'appel).
///
/// L'élection est `update()`-driven (appelé au scroll via `onPreferenceChange`)
/// MAIS la call-awareness vit AUSSI hors du scroll : le coordinator s'abonne
/// au flux d'état d'appel (`CallManager.$callState`) pour suspendre la lecture
/// si un appel démarre alors que le feed est immobile (C1). Sinon `update()`
/// ne serait jamais rappelé et le réel continuerait de jouer pendant l'appel.
@MainActor
final class ReelFeedAutoplayCoordinator: ObservableObject {
    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466, isolation MainActor par
    // défaut) → double-free `pointer being freed was not allocated` (abrt)
    // au démontage hors d'une tâche (test XCTest synchrone, vue démontée).
    // Garde : MainActorDeinitSourceGuardTests / MeeshyUIDeinitSourceGuardTests.
    nonisolated deinit {}
    @Published private(set) var activeReelId: String?

    /// **Le réel à PRÉCHAUFFER — celui qui suit l'actif** (#7009).
    ///
    /// Le coordinateur n'élisait que l'actif : le voisin n'était touché qu'au
    /// moment où il le devenait à son tour, et le swipe montrait un trou noir
    /// le temps du premier frame. Il est élu ici parce que c'est ici que vit
    /// l'ORDRE du fil (`frames`) ; il est CONSOMMÉ par `ReelFeedCardContainer`,
    /// qui est le seul à tenir le `FeedPost` — donc son URL.
    ///
    /// Comme `activeReelId`, il n'est lu QUE par des conteneurs, jamais par le
    /// `body` de `FeedView` : sans cela, chaque changement d'élection
    /// ré-évaluerait le `ForEach` entier (invariant I1).
    @Published private(set) var prewarmReelId: String?

    private let isCallActive: () -> Bool
    /// La politique média autorise-t-elle à préparer le réel SUIVANT ? Non en
    /// économie d'énergie ni sous une chaleur sérieuse (#9880).
    private let prewarmsNeighbours: () -> Bool
    /// Debounce des recalculs d'élection : annulé+reprogrammé à chaque `update()`
    /// pour coalescer le churn de frames au scroll (I2).
    private var debounceTask: Task<Void, Never>?
    private var callStateCancellable: AnyCancellable?
    private var readerCancellable: AnyCancellable?
    /// La dernière géométrie du fil reçue par `update()` : ce que la carte
    /// reprend quand le lecteur immersif se referme sans qu'aucun défilement
    /// n'ait relancé l'élection (#25190).
    private var geometry: ReelFeedGeometry?
    /// Vrai tant que le lecteur immersif tient le moteur partagé.
    private var yieldsToReader = false

    /// `callStatePublisher` injecte le flux d'état d'appel (true = appel actif).
    /// Défaut : `CallManagerHost.shared.callStatePublisher` mappé sur `isActive`, qui émet
    /// la transition inactif→actif même sans scroll. Les tests passent un
    /// publisher déterministe (ou `nil`) pour ne pas toucher le singleton.
    init(
        isCallActive: @escaping () -> Bool = { MediaSessionCoordinator.shared.isCallActive },
        callStatePublisher: AnyPublisher<Bool, Never>? = ReelFeedAutoplayCoordinator.defaultCallStatePublisher,
        readerOpenPublisher: AnyPublisher<Bool, Never>? = ReelFeedAutoplayCoordinator.defaultReaderOpenPublisher,
        prewarmsNeighbours: @escaping () -> Bool = { MediaPolicyMonitor.shared.policy.autoplaysNeighbors }
    ) {
        self.isCallActive = isCallActive
        self.prewarmsNeighbours = prewarmsNeighbours
        if let callStatePublisher {
            callStateCancellable = callStatePublisher
                .receive(on: DispatchQueue.main)
                .sink { [weak self] active in
                    guard active else { return }
                    // Un appel devient actif sans scroll : couper immédiatement.
                    self?.suspendForCall()
                }
        }
        readerCancellable = readerOpenPublisher?
            .receive(on: DispatchQueue.main)
            .sink { [weak self] open in
                if open { self?.yieldToReader() } else { self?.readerDidClose() }
            }
    }

    /// Le lecteur immersif s'ouvre ou se ferme : `ReelsPresenter.launch`.
    static var defaultReaderOpenPublisher: AnyPublisher<Bool, Never> {
        ReelsPresenter.shared.$launch
            .map { $0 != nil }
            .removeDuplicates()
            .eraseToAnyPublisher()
    }

    /// Source par défaut de l'état d'appel : transition de `CallManager.callState`
    /// vers un `Bool` "appel actif". Construite hors-init pour rester `nil` si la
    /// couche appel n'est pas disponible (preview/test sans singleton).
    static var defaultCallStatePublisher: AnyPublisher<Bool, Never> {
        CallManagerHost.shared.callStatePublisher
            .map(\.isActive)
            .removeDuplicates()
            .eraseToAnyPublisher()
    }

    func update(frames: [ReelFrame], viewportMinY: CGFloat, viewportMaxY: CGFloat) {
        // Appel actif : pas de réel, et on coupe court sans débounce (réactivité
        // immédiate côté call-awareness — la session appartient à l'appel).
        if isCallActive() {
            clear()
            return
        }
        geometry = ReelFeedGeometry(frames: frames, viewportMinY: viewportMinY, viewportMaxY: viewportMaxY)
        guard !yieldsToReader else { return }
        elect(frames: frames, viewportMinY: viewportMinY, viewportMaxY: viewportMaxY)
    }

    /// Toucher une carte ouvre le lecteur immersif : l'élection se vide, la
    /// géométrie est gardée pour la reprise.
    func yieldToReader() {
        yieldsToReader = true
        clearElection()
    }

    /// Le lecteur s'est refermé : la carte centrée reprend sa lecture muette
    /// et son bouton son, sans attendre un défilement (#25190).
    func readerDidClose() {
        guard yieldsToReader else { return }
        yieldsToReader = false
        guard let geometry else { return }
        elect(frames: geometry.frames, viewportMinY: geometry.viewportMinY, viewportMaxY: geometry.viewportMaxY)
    }

    private func elect(frames: [ReelFrame], viewportMinY: CGFloat, viewportMaxY: CGFloat) {
        debounceTask?.cancel()
        debounceTask = Task { [weak self] in
            _ = await cancellableSleep(for: .milliseconds(100)) // 100 ms
            guard !Task.isCancelled, let self else { return }
            guard !self.isCallActive() else { self.clear(); return }
            let next = mostCenteredReel(frames: frames, viewportMinY: viewportMinY, viewportMaxY: viewportMaxY)
            if next != self.activeReelId { self.activeReelId = next }
            // Réassignation CONDITIONNELLE, comme au-dessus : `@Published`
            // publie sur `willSet`, valeur changée ou non, et ce bloc court
            // pendant le défilement. Republier à l'identique fait « Publishing
            // changes from within view updates » et vide le fil (#6977).
            let neighbour = self.prewarmsNeighbours() ? ReelPrewarmWindow.next(after: next, in: frames) : nil
            if neighbour != self.prewarmReelId { self.prewarmReelId = neighbour }
        }
    }

    /// Le fil quitte l'écran (caché, appel) : rien ne rejouera à la fermeture
    /// d'un lecteur ouvert entre-temps.
    func clear() {
        geometry = nil
        clearElection()
    }

    private func clearElection() {
        debounceTask?.cancel()
        debounceTask = nil
        if activeReelId != nil { activeReelId = nil }
        if prewarmReelId != nil { prewarmReelId = nil }
    }

    /// Suspension immédiate déclenchée par un passage en appel hors scroll (C1) :
    /// vide l'élection ET stoppe le moteur partagé (les surfaces ne sont pas
    /// re-rendues si le feed est immobile, donc on pause ici aussi).
    private func suspendForCall() {
        clear()
        SharedAVPlayerManager.shared.pause()
    }
}

/// La géométrie du fil au dernier `update()` : ce que l'élection relit quand
/// le lecteur immersif rend la main.
struct ReelFeedGeometry {
    let frames: [ReelFrame]
    let viewportMinY: CGFloat
    let viewportMaxY: CGFloat
}
