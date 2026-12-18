import Combine

/// #24303 — le relais d'une forme à l'écran d'appel : décroché en tirant la bannière, la carte reste à sa
/// place (fenêtre comprise) jusqu'à ce que l'écran d'appel se soit dessiné sur son cadre. Sans lui, le
/// temps de monter l'écran d'appel laissait voir la liste nue. #24322 — la vignette rouverte relaie de même,
/// et seule la forme qui relaie (`holder`) reste à sa place.
enum CallFormHolder: Equatable, Sendable {
    case banner
    case vignette
}

@MainActor
final class CallFormHandoff: ObservableObject {
    nonisolated deinit {}
    static let shared = CallFormHandoff()

    @Published private(set) var isHandingOff = false
    @Published private(set) var holder: CallFormHolder?

    func begin(from holder: CallFormHolder) {
        self.holder = holder
        isHandingOff = true
    }

    func end() {
        guard isHandingOff else { return }
        holder = nil
        isHandingOff = false
    }
}

/// #24388 — le relais du bouton vert : la carte de la bannière, posée au décroché, que la vignette reprend en paraissant.
@MainActor
final class CallBannerAnswerHandoff: ObservableObject {
    nonisolated deinit {}
    static let shared = CallBannerAnswerHandoff()

    @Published private(set) var arrival: CallBannerArrival?

    func post(_ arrival: CallBannerArrival) {
        self.arrival = arrival
    }

    func clear() {
        guard arrival != nil else { return }
        arrival = nil
    }
}

/// #24396 — le relais du bandeau d'un appel qui sonne : son cadre, posé quand on le tire ou le touche, que la
/// bannière reprend en paraissant.
@MainActor
final class CallBannerReturnHandoff: ObservableObject {
    nonisolated deinit {}
    static let shared = CallBannerReturnHandoff()

    @Published private(set) var arrival: CallBannerArrival?

    func post(_ arrival: CallBannerArrival) {
        self.arrival = arrival
    }

    func clear() {
        guard arrival != nil else { return }
        arrival = nil
    }
}

/// #24396 — les choix d'avant le décroché (`IncomingPreAnswer`) d'UN appel : la bannière les pose, le bandeau où on
/// la range décroche avec eux. Un autre appel repart des choix par défaut.
@MainActor
final class IncomingPreAnswerMemory {
    nonisolated deinit {}
    static let shared = IncomingPreAnswerMemory()

    private var callId: String?
    private var choice = IncomingPreAnswer()

    func remember(_ choice: IncomingPreAnswer, for callId: String?) {
        guard let callId else { return }
        self.callId = callId
        self.choice = choice
    }

    func choice(for callId: String?) -> IncomingPreAnswer {
        guard let callId, callId == self.callId else { return IncomingPreAnswer() }
        return choice
    }
}
