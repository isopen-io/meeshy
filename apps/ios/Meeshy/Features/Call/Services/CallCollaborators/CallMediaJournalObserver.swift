import Foundation
import Combine
import MeeshySDK

/// #24130 — mon micro, ma caméra, mon partage d'écran, et ceux des membres d'un
/// appel de groupe, au journal de l'appel. Une ligne seulement sur une vraie
/// bascule (`CallMediaJournalRules`), jamais d'alerte ni de message dans la
/// conversation. Les bascules du pair d'un appel à deux passent par le routeur
/// de signalisation, qui tient l'état d'AVANT l'événement.
///
/// Le collaborateur possède ses abonnements et tient l'appel faiblement.
@MainActor
final class CallMediaJournalObserver {
    nonisolated deinit {}

    private weak var call: CallManager?
    private var cancellables = Set<AnyCancellable>()

    func start(observing call: CallManager, roster: AnyPublisher<GroupCallRoster, Never>) {
        self.call = call
        cancellables.removeAll()
        observeLocal(.audio, call.$isMuted.map { !$0 }.eraseToAnyPublisher())
        observeLocal(.video, call.$isVideoEnabled.eraseToAnyPublisher())
        observeLocal(.screen, call.screenShare.$isSharing.eraseToAnyPublisher())
        observeRoster(roster)
    }

    private func observeLocal(_ media: CallToggledMedia, _ values: AnyPublisher<Bool, Never>) {
        values
            .removeDuplicates()
            .scan(CallMediaTransition?.none) { last, value in
                last?.next(value) ?? CallMediaTransition(previous: nil, current: value)
            }
            .compactMap { $0 }
            .receive(on: DispatchQueue.main)
            .sink { [weak self] transition in
                self?.recordLocal(media, transition)
            }
            .store(in: &cancellables)
    }

    private func recordLocal(_ media: CallToggledMedia, _ transition: CallMediaTransition) {
        guard let call, CallMediaJournalRules.journalsLocalToggles(in: call.callState) else { return }
        let user = AuthManager.shared.currentUser
        guard let signal = CallMediaJournalRules.local(
            media,
            transition: transition,
            userId: user?.id ?? "",
            displayName: user?.displayName ?? user?.username ?? "",
            at: Date()
        ) else { return }
        call.transcriptionService.captureJournal.record(signal)
    }

    private func observeRoster(_ roster: AnyPublisher<GroupCallRoster, Never>) {
        roster
            .removeDuplicates()
            .scan((GroupCallRoster?.none, GroupCallRoster?.none)) { pair, next in (pair.1, next) }
            .receive(on: DispatchQueue.main)
            .sink { [weak self] pair in
                guard let self, let old = pair.0, let new = pair.1,
                      let call = self.call, call.callState.isActive else { return }
                CallMediaJournalRules.rosterToggles(from: old, to: new, at: Date())
                    .forEach { call.transcriptionService.captureJournal.record($0) }
            }
            .store(in: &cancellables)
    }
}
