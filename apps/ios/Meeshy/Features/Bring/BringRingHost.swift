import SwiftUI
import MeeshySDK
import MeeshyUI

/// L'écran de sonnerie branché sur le centre, et sur la zone libre de ses réponses (#26050).
struct BringRingHost: View {
    private let center: BringCenter
    private let incoming: BringIncoming
    private let announced: BringIncoming?
    @StateObject private var reply: BringReplyModel

    init(center: BringCenter, incoming: BringIncoming) {
        self.center = center
        self.incoming = incoming
        announced = center.announced
        _reply = StateObject(wrappedValue: center.replyModel(for: incoming.ring))
    }

    var body: some View {
        BringRingView(incoming: incoming, isChoosing: center.isReplying, announced: announced, reply: center.words == nil ? nil : reply,
                      onChoosing: { opens in
                          if opens { center.openReplies(to: incoming.id) } else { center.closeReplies(to: incoming.id) }
                      },
                      onStopAnnounced: { center.stop(bringId: $0) },
                      onStop: { center.stop(bringId: incoming.id) },
                      onReply: { center.answer($0, to: incoming.id) })
    }
}

extension BringCenter {
    /// La zone libre d'un Bring : la même tant qu'il est présent, brouillon compris.
    func replyModel(for ring: BringRing) -> BringReplyModel {
        if let kept = drafts[ring.bringId] { return kept }
        let model = makeReplyModel(for: ring)
        drafts[ring.bringId] = model
        return model
    }

    private func makeReplyModel(for ring: BringRing) -> BringReplyModel {
        let words = self.words ?? BringWordsSender()
        let account = self.account
        let author = account()
        return BringReplyModel(
            bring: ring, words: words, account: account,
            stop: { [weak self] in self?.stopToWrite(to: ring.bringId) },
            finish: { [weak self] in if account() == author { self?.didWrite(to: ring.bringId) } },
            leave: { [weak self] in if account() == author { self?.stop(bringId: ring.bringId) } },
            open: { userId in
                let conversation = try await words.conversation(with: userId)
                guard account() == author else { return }
                NotificationCenter.default.post(name: .navigateToConversation, object: conversation,
                                                userInfo: [Notification.composerDoorKey: ConversationComposerDoor.keyboard])
            })
    }
}

/// Un autre Bring sonne pendant qu'on écrit (#26050) : il s'annonce au-dessus et s'arrête d'ici, sans rien fermer.
struct BringAnnouncement: View {
    let incoming: BringIncoming
    let isDark: Bool
    let onStop: () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    private var name: String { BringRingWording.name(of: incoming) }

    var body: some View {
        HStack(spacing: MeeshySpacing.md) {
            if !typeSize.isAccessibilitySize {
                MeeshyKnownIdentity(incoming.ring.fromUserId) { ring in
                    LivePresence {
                        MeeshyAvatar(name: name, context: .custom(Self.avatarSize), accentColor: DynamicColorGenerator.colorForName(name),
                                     avatarURL: BringRingWording.avatar(of: incoming),
                                     presenceState: PresenceManager.shared.knownPresenceState(for: incoming.ring.fromUserId), ring: ring, isDark: isDark)
                    }
                }
                .accessibilityHidden(true)
            }
            Text(BringRingWording.title(name: name))
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(MeeshyColors.textPrimary(isDark: isDark))
                .lineLimit(2)
                .minimumScaleFactor(0.8)
                .frame(maxWidth: .infinity, alignment: .leading)
            MeeshyButton(BringRingWording.stop, systemImage: "bell.slash.fill", kind: .accent, size: .s36,
                         tint: MeeshyColors.successInk, action: onStop)
                .accessibilityLabel(Text(verbatim: "\(BringRingWording.stop), \(name)"))
                .accessibilityIdentifier("bring.announced.stop")
        }
        .padding(MeeshySpacing.md)
        .background {
            RoundedRectangle(cornerRadius: MeeshyRadius.xxl, style: .continuous)
                .fill(MeeshyColors.backgroundPrimary(isDark: isDark))
        }
        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("bring.announced")
        .onAppear { UIAccessibility.post(notification: .announcement, argument: BringRingWording.title(name: name)) }
    }

    private static let avatarSize: CGFloat = 36
}

extension Notification {
    nonisolated static let composerDoorKey = "composerDoor"

    /// La porte du composeur demandée avec l'ouverture d'une conversation.
    func composerDoor(for conversationId: String) -> ConversationComposerDoorRequest? {
        (userInfo?[Self.composerDoorKey] as? ConversationComposerDoor)
            .map { ConversationComposerDoorRequest(conversationId: conversationId, door: $0) }
    }
}
