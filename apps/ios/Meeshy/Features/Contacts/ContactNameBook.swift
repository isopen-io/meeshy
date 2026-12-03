import Combine
import Foundation
import MeeshySDK
import MeeshyUI

/// Un nom personnel qui vient de changer pour une personne ; `nil` : il n'y en a plus.
nonisolated struct ContactNameChange: Equatable, Sendable {
    let userId: String
    let name: String?
}

/// Le carnet des noms personnels que je donne aux personnes (#21418), partagé par la liste de contacts et la fiche de
/// profil : ce que le serveur a servi, ce que je viens de changer, et le renommage lui-même — affiché tout de suite,
/// confirmé par le réseau, ou revenu à ce qu'il était. Il se vide quand le compte change.
@MainActor
final class ContactNameBook: ProfileContactNameProviding {
    static let shared = ContactNameBook()

    private let friendService: FriendServiceProviding
    private let ownerId: @MainActor () -> String?
    private var owner: String?
    private var names: [String: String] = [:]
    private let renamed = PassthroughSubject<ContactNameChange, Never>()
    private let adopted = PassthroughSubject<Void, Never>()

    init(
        friendService: FriendServiceProviding = FriendService.shared,
        ownerId: @escaping @MainActor () -> String? = { AuthManager.shared.currentUser?.id }
    ) {
        self.friendService = friendService
        self.ownerId = ownerId
    }

    nonisolated deinit {}

    /// Une personne a changé de nom personnel, ici ou sur une autre surface.
    var renames: AnyPublisher<ContactNameChange, Never> {
        renamed.eraseToAnyPublisher()
    }

    var changes: AnyPublisher<Void, Never> {
        renamed.map { _ in () }.merge(with: adopted).eraseToAnyPublisher()
    }

    func contactName(for userId: String) -> String? {
        followOwner()
        return names[userId]
    }

    /// Le nom que la fiche servie porte. Une charge sans la clé n'a rien résolu : le nom connu se garde.
    func record(_ profile: PublicProfile) {
        guard profile.servesContactName, !profile.isSelf else { return }
        apply(profile.contactName, to: profile.user.id)
    }

    /// Les noms que la liste d'amis servie porte, sans une annonce par personne.
    func adopt(_ people: [FriendRequestUser]) {
        followOwner()
        let before = names
        for person in people {
            names[person.id] = ContactDisplayName.normalized(person.contactName ?? "")
        }
        if names != before { adopted.send() }
    }

    /// Renomme une personne pour moi seul. Un champ vide vide le nom personnel ; une saisie qui redit le nom actuel
    /// n'envoie rien.
    /// - Returns: `false` quand le serveur a refusé et que le nom est revenu en arrière.
    @discardableResult
    func rename(userId: String, to input: String) async -> Bool {
        let previous = contactName(for: userId)
        guard case .send(let requested) = ContactDisplayName.submission(input: input, current: previous) else {
            return true
        }
        apply(requested, to: userId)
        do {
            let served = try await friendService.setContactName(userId: userId, name: requested)
            apply(served, to: userId)
            return true
        } catch {
            apply(previous, to: userId)
            return false
        }
    }

    private func apply(_ name: String?, to userId: String) {
        followOwner()
        let name = ContactDisplayName.normalized(name ?? "")
        guard names[userId] != name else { return }
        names[userId] = name
        renamed.send(ContactNameChange(userId: userId, name: name))
    }

    private func followOwner() {
        let current = ownerId()
        guard current != owner else { return }
        owner = current
        names = [:]
    }
}
