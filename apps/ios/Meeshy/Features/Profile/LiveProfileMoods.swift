import Combine
import CoreGraphics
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
    private var tap: (String) -> ((CGPoint) -> Void)? = { _ in nil }
    private let sources = CurrentValueSubject<AnyPublisher<Void, Never>, Never>(Empty().eraseToAnyPublisher())

    func follow(_ status: StatusViewModel) {
        follow(mood: { [weak status] userId in status?.statusForUser(userId: userId)?.moodEmoji },
               tap: { [weak status] userId in status?.moodTapHandler(for: userId) },
               changes: status.$statuses.dropFirst().map { _ in () }.eraseToAnyPublisher())
    }

    func follow(mood: @escaping (String) -> String?,
                tap: @escaping (String) -> ((CGPoint) -> Void)? = { _ in nil },
                changes: AnyPublisher<Void, Never>) {
        read = mood
        self.tap = tap
        sources.send(changes)
    }

    func mood(of userId: String) -> String? {
        read(userId)
    }

    /// Le toucher de l'humeur, tel que la racine le sert partout ailleurs ; rien quand la personne n'a pas d'humeur.
    func moodTap(of userId: String) -> ((CGPoint) -> Void)? {
        tap(userId)
    }

    func moodChanges() -> AnyPublisher<Void, Never> {
        sources.switchToLatest().eraseToAnyPublisher()
    }
}
