import Combine
import Foundation

/// `poll:voted` et `poll:closed` (#12640) : les décomptes d'un sondage, poussés
/// à la room de la conversation après un vote posé, changé ou retiré, puis à la
/// fermeture (`packages/shared/types/socketio-events/poll-event-names.ts`). La
/// charge ne dit jamais le choix du lecteur : `PollViewerResults.receiving(_:)`
/// le garde.
///
/// Un canal à part de `MessageSocketManager` (déjà au-delà de son budget de
/// cohésion) : les routes socket y publient, les abonnés n'en lisent que ceci.
public final class PollChannel: Sendable {
    public static let shared = PollChannel()

    private let votedSubject = Locked(uncheckedState: PassthroughSubject<PollResults, Never>())
    private let closedSubject = Locked(uncheckedState: PassthroughSubject<PollResults, Never>())

    public var voted: PassthroughSubject<PollResults, Never> {
        votedSubject.mutateUnchecked { $0 }
    }

    public var closed: PassthroughSubject<PollResults, Never> {
        closedSubject.mutateUnchecked { $0 }
    }

    public init() {}
}
