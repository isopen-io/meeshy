import Combine
import Foundation
import MeeshySDK

/// Ce qu'un retour dans l'app a fait des sockets : gardés vivants, ou en train de se rebâtir (`didReconnect` suivra).
nonisolated enum SocketResumeOutcome: Equatable, Sendable {
    case kept
    case rebuilding
}

/// Qui doit rattraper une absence l'apprend ici, une fois par retour, quand le sort des sockets est connu (#26647).
@MainActor
final class SocketResumeSignal {
    nonisolated deinit {}
    static let shared = SocketResumeSignal()

    let outcomes = PassthroughSubject<SocketResumeOutcome, Never>()
}

/// Le délai de grâce des sockets (#26647) : un passage de quelques secondes en arrière-plan ne coupe plus rien, et le
/// retour sonde ce qui vit au lieu de tout rebâtir.
///
/// La grâce tient dans le budget de la tâche d'arrière-plan en cours : le processus tourne donc jusqu'à son terme, et
/// aucun socket n'est jamais laissé ouvert dans une app gelée. Elle finit toujours par `suspend()`, AVANT la fermeture
/// de la base : un message reçu sur une base suspendue serait perdu.
@MainActor
final class BackgroundSocketKeeper {
    nonisolated deinit {}

    nonisolated static let longestGrace: TimeInterval = 20
    /// Ce que la transition garde pour couper, regraver le cache et fermer la base avant l'expiration.
    nonisolated static let reserve: TimeInterval = 5

    struct Sockets {
        let suspend: @MainActor () -> Void
        let confirm: @MainActor () async -> Bool
        let rebuild: @MainActor () -> Void

        static let live = Sockets(
            suspend: {
                MessageSocketManager.shared.prepareForBackground()
                SocialSocketManager.shared.prepareForBackground()
            },
            confirm: {
                // Le socket social n'a pas de sonde : la preuve faite par l'autre vaut pour le réseau et la passerelle.
                guard await MessageSocketManager.shared.confirmsForeground() else { return false }
                if !SocialSocketManager.shared.isTransportOpen { SocialSocketManager.shared.resumeFromBackground() }
                return true
            },
            rebuild: {
                MessageSocketManager.shared.resumeFromBackground()
                SocialSocketManager.shared.resumeFromBackground()
            }
        )
    }

    private let sockets: Sockets
    private let sleep: @Sendable @concurrent (Duration) async -> Bool
    private var grace: Task<Bool, Never>?
    private(set) var areSuspended = false

    init(
        sockets: Sockets = .live,
        sleep: @escaping @Sendable @concurrent (Duration) async -> Bool = { await cancellableSleep(for: $0) }
    ) {
        self.sockets = sockets
        self.sleep = sleep
    }

    nonisolated static func graceSpan(remaining: TimeInterval) -> TimeInterval {
        max(0, min(longestGrace, remaining - reserve))
    }

    /// Une transition commence : ce que la précédente avait coupé ne dit plus rien des sockets d'aujourd'hui (une
    /// connexion a pu les rebâtir entre-temps).
    func beginTransition() { areSuspended = false }

    /// Retient la transition pendant la grâce ; un retour (`release`) ou l'expiration (`suspend`) l'écourte.
    func holdGrace(remaining: TimeInterval) async {
        let span = Self.graceSpan(remaining: remaining)
        guard !areSuspended, span > 0 else { return }
        let wait = Task { [sleep] in await sleep(.seconds(span)) }
        grace = wait
        _ = await wait.value
        grace = nil
    }

    func release() {
        grace?.cancel()
        grace = nil
    }

    func suspend() {
        release()
        areSuspended = true
        sockets.suspend()
    }

    /// `nil` : une autre reprise, ou un nouveau départ, a pris la main pendant la sonde — c'est elle qui décidera.
    func resume(
        isCurrent: @MainActor () -> Bool = { true },
        willRebuild: @MainActor () -> Void = {}
    ) async -> SocketResumeOutcome? {
        if !areSuspended, await sockets.confirm() { return isCurrent() ? .kept : nil }
        guard isCurrent() else { return nil }
        willRebuild()
        areSuspended = false
        sockets.rebuild()
        return .rebuilding
    }
}
