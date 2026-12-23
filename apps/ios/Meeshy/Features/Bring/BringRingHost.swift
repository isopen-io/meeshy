import SwiftUI
import MeeshySDK

/// L'écran de sonnerie branché sur le centre, et sur la zone libre de ses réponses (#26050).
struct BringRingHost: View {
    private let center: BringCenter
    private let incoming: BringIncoming
    @StateObject private var reply: BringReplyModel

    init(center: BringCenter, incoming: BringIncoming) {
        self.center = center
        self.incoming = incoming
        _reply = StateObject(wrappedValue: center.replyModel(for: incoming.ring))
    }

    var body: some View {
        BringRingView(incoming: incoming, reply: center.words == nil ? nil : reply,
                      onChoosing: { opens in
                          if opens { center.openReplies(to: incoming.id) } else { center.closeReplies() }
                      },
                      onStop: { center.stop(bringId: incoming.id) },
                      onReply: { center.answer($0, to: incoming.id) })
    }
}

extension BringCenter {
    func replyModel(for ring: BringRing) -> BringReplyModel {
        let words = self.words ?? BringWordsSender()
        let account = self.account
        let author = account()
        return BringReplyModel(
            bring: ring, words: words, account: account,
            stop: { [weak self] in self?.stopToWrite(to: ring.bringId) },
            finish: { [weak self] in if account() == author { self?.closeReplies() } },
            leave: { [weak self] in if account() == author { self?.stop(bringId: ring.bringId) } },
            open: { userId in
                let conversation = try await words.conversation(with: userId)
                guard account() == author else { return }
                NotificationCenter.default.post(name: .navigateToConversation, object: conversation,
                                                userInfo: [Notification.composerDoorKey: ConversationComposerDoor.keyboard])
            })
    }
}

extension Notification {
    nonisolated static let composerDoorKey = "composerDoor"

    /// La porte du composeur demandée avec l'ouverture d'une conversation.
    func composerDoor(for conversationId: String) -> ConversationComposerDoorRequest? {
        (userInfo?[Self.composerDoorKey] as? ConversationComposerDoor)
            .map { ConversationComposerDoorRequest(conversationId: conversationId, door: $0) }
    }
}
