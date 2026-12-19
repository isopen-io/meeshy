import Combine
import Foundation
import MeeshySDK
import MeeshyUI

/// L'humeur vivante que lit la fiche ouverte (#24912) : celle de la racine la plus récente, qui suit les statuts par la
/// socket. Les changements ne s'annoncent jamais à l'abonnement — la fiche relit l'état présent elle-même, et SwiftUI
/// réabonne `onReceive` à chaque rendu : une annonce à l'abonnement bouclerait.
@MainActor
final class LiveProfileMoods: ProfileMoodProviding {
    static let shared = LiveProfileMoods()

    nonisolated deinit {}

    private var read: (String) -> String? = { _ in nil }
    private let sources = CurrentValueSubject<AnyPublisher<Void, Never>, Never>(Empty().eraseToAnyPublisher())

    func follow(_ status: StatusViewModel) {
        follow(mood: { [weak status] userId in status?.statusForUser(userId: userId)?.moodEmoji },
               changes: status.$statuses.dropFirst().map { _ in () }.eraseToAnyPublisher())
    }

    func follow(mood: @escaping (String) -> String?, changes: AnyPublisher<Void, Never>) {
        read = mood
        sources.send(changes)
    }

    func mood(of userId: String) -> String? {
        read(userId)
    }

    func moodChanges() -> AnyPublisher<Void, Never> {
        sources.switchToLatest().eraseToAnyPublisher()
    }
}
