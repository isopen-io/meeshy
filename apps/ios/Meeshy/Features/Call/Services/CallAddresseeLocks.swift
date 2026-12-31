import Foundation

/// **Un appel se tait selon les codes du compte qu'il appelle** (#20764). Un iPhone qui tient deux comptes sonne aussi pour
/// celui qui n'est pas ouvert : le nom du chat se juge sur ce que CE compte protège, et sur ce que protège le compte ouvert.
@MainActor
final class CallAddresseeLocks: ConversationLockProbing, KernelConversationProbing {
    nonisolated deinit {}
    static let shared = CallAddresseeLocks()

    private enum Addressee: Equatable {
        case account(String)
        /// Une passerelle antérieure ne nomme pas l'appelé : tout compte de l'appareil compte.
        case unknown
    }

    /// Lu à la première question, jamais en retenant l'appelé : rien ne doit retarder le signalement de l'appel à iOS.
    private lazy var locks = makeLocks()
    private let makeLocks: @MainActor () -> ConversationLockManager
    private var addressees: [String: Addressee] = [:]

    init(locks: @escaping @MainActor () -> ConversationLockManager = { .shared }) {
        makeLocks = locks
    }

    func noteRing(in conversationId: String?, recipient: String?, activeUserId: String?) {
        guard let conversationId else { return }
        guard let recipient, !recipient.isEmpty else {
            addressees[conversationId] = Addressee.unknown
            return
        }
        addressees[conversationId] = recipient == activeUserId ? nil : Addressee.account(recipient)
    }

    func mayBeLocked(_ conversationId: String) -> Bool {
        locks.mayBeLocked(conversationId) || isHeld(conversationId) { locks.mayBeLocked(conversationId, for: $0) }
    }

    func mayBeInKernel(_ conversationId: String) -> Bool {
        locks.mayBeInKernel(conversationId) || isHeld(conversationId) { locks.mayBeInKernel(conversationId, for: $0) }
    }

    private func isHeld(_ conversationId: String, by check: (String?) -> Bool) -> Bool {
        switch addressees[conversationId] {
        case nil: false
        case .account(let account): check(account)
        case .unknown: check(nil)
        }
    }
}
