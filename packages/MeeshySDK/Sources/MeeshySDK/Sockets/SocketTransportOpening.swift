import Foundation

/// Le transport par lequel une poignée de main COMMENCE.
enum SocketTransportMode: Equatable, Sendable {
    /// Une seule ouverture WebSocket, aucun aller-retour HTTP. Socket.IO ne redescend pas de lui-même.
    case webSocket
    /// Long-polling, puis montée automatique en WebSocket quand le réseau la laisse passer.
    case pollingFirst
}

/// Ce que le processus sait du WebSocket sur le réseau courant (#26648), partagé par les deux sockets :
/// un réseau qui bloque l'une bloque l'autre.
///
/// iOS ne donne pas l'identité d'un réseau Wi-Fi sans la localisation : la mémoire se tient par TYPE
/// d'interface, en mémoire seulement. Elle s'efface dès qu'un WebSocket s'ouvre — y compris par la montée
/// depuis le long-polling —, donc un simple passage lent ne condamne pas la suite de la session.
final class SocketTransportMemory: Sendable {
    static let shared = SocketTransportMemory()

    private let blockedOn = Locked<Set<NetworkMonitor.ConnectionType>>([])

    func mode(on network: NetworkMonitor.ConnectionType) -> SocketTransportMode {
        blockedOn.read { $0.contains(network) } ? .pollingFirst : .webSocket
    }

    func webSocketUnanswered(on network: NetworkMonitor.ConnectionType) {
        blockedOn.mutate { (blocked: inout Set<NetworkMonitor.ConnectionType>) -> Void in blocked.insert(network) }
    }

    func webSocketOpened(on network: NetworkMonitor.ConnectionType) {
        blockedOn.mutate { (blocked: inout Set<NetworkMonitor.ConnectionType>) -> Void in blocked.remove(network) }
    }
}

/// L'ouverture d'UN gestionnaire de socket : WebSocket d'abord, long-polling si rien ne répond.
///
/// Le délai est la seule garde possible : Socket.IO n'est prévenu ni d'un WebSocket laissé sans réponse par un
/// proxy, ni d'une ouverture refusée (`SocketEngine` ignore l'erreur de Starscream avant la montée), et la
/// première connexion n'arme aucune boucle de reprise.
final class SocketTransportOpening: Sendable {
    static let handshakeGrace: Duration = .seconds(6)

    private struct Watch: Sendable {
        var mode: SocketTransportMode = .webSocket
        var deadline: Task<Void, Never>?
    }

    private let watch = Locked(Watch())
    private let memory: SocketTransportMemory
    private let network: @Sendable () -> NetworkMonitor.ConnectionType
    private let isOnline: @Sendable () -> Bool
    private let sleep: @Sendable @concurrent (Duration) async -> Bool

    init(
        memory: SocketTransportMemory = .shared,
        network: @escaping @Sendable () -> NetworkMonitor.ConnectionType = { NetworkMonitor.shared.connectionType },
        isOnline: @escaping @Sendable () -> Bool = { NetworkMonitor.shared.isOnline },
        sleep: @escaping @Sendable @concurrent (Duration) async -> Bool = { await cancellableSleep(for: $0) }
    ) {
        self.memory = memory
        self.network = network
        self.isOnline = isOnline
        self.sleep = sleep
    }

    deinit {
        watch.read { $0.deadline }?.cancel()
    }

    /// Le transport à bâtir maintenant, retenu pour la garde qui suit.
    func nextMode() -> SocketTransportMode {
        let mode = memory.mode(on: network())
        watch.mutate { (state: inout Watch) -> Void in state.mode = mode }
        return mode
    }

    /// Arme la garde d'une ouverture (ou d'une perte de transport) : sans `settle()` dans le délai et en ligne,
    /// le réseau est retenu comme bloquant et `rebuild` reconstruit le transport, cette fois en long-polling.
    /// Hors ligne, le silence ne dit rien du WebSocket : le retour du réseau rebâtit déjà.
    func watchHandshake(rebuild: @escaping @MainActor @Sendable () -> Void) {
        guard watch.read({ $0.mode }) == .webSocket else { return settle() }
        let deadline = Task { @MainActor [weak self, sleep = self.sleep] in
            guard await sleep(SocketTransportOpening.handshakeGrace), !Task.isCancelled else { return }
            guard let self, self.isOnline() else { return }
            self.memory.webSocketUnanswered(on: self.network())
            rebuild()
        }
        replaceDeadline(with: deadline)
    }

    /// La connexion a abouti, ou son transport vient d'être démonté : plus rien à surveiller.
    func settle() {
        replaceDeadline(with: nil)
    }

    func webSocketOpened() {
        memory.webSocketOpened(on: network())
    }

    private func replaceDeadline(with deadline: Task<Void, Never>?) {
        watch.mutate { (state: inout Watch) -> Void in
            state.deadline?.cancel()
            state.deadline = deadline
        }
    }
}
