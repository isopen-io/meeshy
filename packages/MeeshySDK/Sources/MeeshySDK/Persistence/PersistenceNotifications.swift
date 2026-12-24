import Foundation
import os
import GRDB

/// Notification posted after MessagePersistenceActor commits a write that may
/// have changed the messages of a conversation. MessageStore listens for this
/// notification instead of using GRDB observation, which crashes under Swift 6
/// strict concurrency interop with the GRDB Swift module.
/// The notification's `userInfo["conversationId"]` is a `String` identifying
/// the conversation. `nil` means "may affect any conversation".
public extension Notification.Name {
    static let messageStoreShouldRefresh = Notification.Name("me.meeshy.messageStore.shouldRefresh")
}

/// Posts the `messageStoreShouldRefresh` notification on the main thread for
/// the given conversation IDs. Called after any write through
/// MessagePersistenceActor that may affect the displayed message list.
///
/// `MessageStore.startObserving(...)` filters notifications by
/// `userInfo["conversationId"]` and silently rejects anything else, so
/// posting with an empty set is a programming error: the GRDB row is
/// updated but no observer ever fires. We assert in DEBUG to catch
/// mistakes early (see fix 6c6270d1 + the 15-method follow-up) and
/// no-op in release rather than emit the misleading wildcard notif
/// the previous implementation produced.
///
/// `departed` nomme, par conversation, les messages qui viennent de quitter la
/// base (`postMessagesLeft`).
func postMessageStoreRefresh(conversationIds: Set<String>, departed: [String: Set<String>] = [:]) {
    assert(!conversationIds.isEmpty,
           "postMessageStoreRefresh called with empty Set<String> — every mutation method on MessagePersistenceActor must scope its refresh to the affected conversationId. Otherwise MessageStore observers drop the notification and the UI freezes on its last cached state.")
    guard !conversationIds.isEmpty else { return }
    DispatchQueue.main.async {
        for convId in conversationIds {
            NotificationCenter.default.post(
                name: .messageStoreShouldRefresh,
                object: nil,
                userInfo: ["conversationId": convId, "departedIds": departed[convId] ?? []]
            )
        }
    }
}

/// Les messages que leur durée de vie vient de retirer (#26334), nommés à
/// l'observateur (`Notification.departedMessageIds`) : un fil ouvert fusionne la
/// base avec ce qu'il montre, il ne les verrait pas partir seul.
func postMessagesLeft(_ departed: [DepartedMessage]) {
    guard !departed.isEmpty else { return }
    let left = departed.idsByConversation
    postMessageStoreRefresh(conversationIds: Set(left.keys), departed: left)
}

extension Notification {
    /// Les messages que `messageStoreShouldRefresh` annonce partis au bout de
    /// leur durée de vie, sous leurs deux identifiants ; vide pour toute autre
    /// écriture.
    public var departedMessageIds: Set<String> {
        userInfo?["departedIds"] as? Set<String> ?? []
    }
}
