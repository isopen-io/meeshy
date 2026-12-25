import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Répondre à une story SUR PLACE (#21950)
//
// « Répondre » ne quitte plus le lecteur : la barre d'écriture du lecteur remonte avec la story citée, et le message
// part dans la conversation directe avec son auteur (`StoryReplySending` : scellé dans une directe chiffrée, file
// durable sinon). Le toast « Envoyé à … » est la seule porte vers la conversation.

/// La story à laquelle la barre répond en privé.
nonisolated struct StoryPrivateReply: Equatable, Sendable {
    let storyId: String
    let authorId: String
    let authorName: String
    let preview: String
    /// La langue de la barre au moment de l'envoi ; `nil` : celle de l'interface.
    var language: String?

    init(storyId: String, authorId: String, authorName: String, preview: String) {
        self.storyId = storyId
        self.authorId = authorId
        self.authorName = authorName
        self.preview = preview
    }

    /// `nil` pour une humeur : elle a sa propre réponse.
    init?(_ context: ReplyContext) {
        guard case .story(let storyId, let authorId, let authorName, let preview, _, _, _, _) = context else { return nil }
        self.init(storyId: storyId, authorId: authorId, authorName: authorName, preview: preview)
    }
}

/// Ce que le lecteur prête à sa barre : la réponse en cours, et l'envoi. `onRefused` rend le texte à la barre.
struct StoryPrivateReplyLink {
    var reply: Binding<StoryPrivateReply?> = .constant(nil)
    var send: (_ text: String, _ reply: StoryPrivateReply, _ onRefused: @escaping () -> Void) -> Void = { _, _, _ in }
}

private struct StoryPrivateReplyLinkKey: EnvironmentKey {
    static let defaultValue = StoryPrivateReplyLink()
}

extension EnvironmentValues {
    var storyPrivateReply: StoryPrivateReplyLink {
        get { self[StoryPrivateReplyLinkKey.self] }
        set { self[StoryPrivateReplyLinkKey.self] = newValue }
    }
}

/// L'envoi et ce qu'il dit : « Envoyé à … » ouvre la conversation au toucher, un échec rend le texte.
@MainActor
struct StoryPrivateReplyDelivery {
    var send: @MainActor (_ text: String, _ reply: StoryPrivateReply) async throws -> String = { text, reply in
        try await MoodReplySender().send(DirectReply(text: text, language: reply.language, storyId: reply.storyId), to: reply.authorId)
    }
    var announceSent: (_ message: String, _ open: @escaping () -> Void) -> Void = { message, open in
        FeedbackToastManager.shared.show(message, type: .success, tapAction: open)
    }
    var announceFailure: (_ message: String) -> Void = { FeedbackToastManager.shared.showError($0) }

    /// `false` : rien n'est parti.
    @discardableResult
    func deliver(_ text: String, reply: StoryPrivateReply, openConversation: @escaping (String) -> Void) async -> Bool {
        do {
            let conversationId = try await send(text, reply)
            announceSent(StoryPrivateReplyCopy.sent(to: reply.authorName)) { openConversation(conversationId) }
            return true
        } catch {
            announceFailure(StoryPrivateReplyCopy.failed)
            return false
        }
    }
}

enum StoryPrivateReplyCopy {
    static func banner(to name: String) -> String {
        String(format: String(localized: "story.privateReply.banner", defaultValue: "Message privé à %@", bundle: .main), name)
    }

    static func sent(to name: String) -> String {
        String(format: String(localized: "story.privateReply.sent", defaultValue: "Envoyé à %@", bundle: .main), name)
    }

    static var failed: String {
        String(localized: "story.privateReply.failed", defaultValue: "Message non envoyé", bundle: .main)
    }

    static var story: String {
        String(localized: "story.privateReply.story", defaultValue: "Story", bundle: .main)
    }
}

/// **La citation au-dessus de la saisie du lecteur** (#25565) — une seule
/// bannière pour la story à laquelle on répond en privé et pour le commentaire
/// auquel on répond ; elles étaient recopiées à la main l'une de l'autre.
/// Paramétrée par ce qui change (glyphe, titre, aperçu, accent) ; son ✕ est le
/// bouton de verre du kit, dont la zone de toucher dépasse le disque.
struct StoryQuoteBanner: View {
    let systemImage: String
    let title: String
    let preview: String
    let accentColor: String
    var showsBottomRule: Bool = false
    let onCancel: () -> Void

    var body: some View {
        HStack(spacing: MeeshySpacing.sm) {
            RoundedRectangle(cornerRadius: 2)
                .fill(Color(hex: accentColor))
                .frame(width: 3, height: 30)
            VStack(alignment: .leading, spacing: 1) {
                HStack(spacing: MeeshySpacing.xs) {
                    Image(systemName: systemImage)
                        .font(MeeshyFont.relative(MeeshyFont.microSize, weight: .semibold))
                        .accessibilityHidden(true)
                    Text(title)
                        .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .semibold))
                }
                .foregroundStyle(Color(hex: accentColor))
                Text(preview)
                    .font(MeeshyFont.relative(MeeshyFont.footnoteSize))
                    .foregroundStyle(MeeshyColors.mediaChromeTertiary)
                    .lineLimit(1)
            }
            .accessibilityElement(children: .combine)
            Spacer()
            MeeshyGlassButton(systemImage: "xmark",
                              label: String(localized: "story.viewer.reply.cancel", defaultValue: "Annuler la réponse", bundle: .main),
                              size: .s32,
                              tone: .deep,
                              action: onCancel)
        }
        .padding(.horizontal, MeeshySpacing.md)
        .padding(.vertical, MeeshySpacing.sm)
        .background(Color(hex: accentColor).opacity(0.18))
        .overlay(alignment: .bottom) {
            if showsBottomRule {
                Rectangle()
                    .fill(Color(hex: accentColor).opacity(0.35))
                    .frame(height: MeeshyBorder.hairline)
            }
        }
    }
}

/// La story citée au-dessus de la rangée de saisie.
struct StoryPrivateReplyBanner: View {
    let reply: StoryPrivateReply
    let accentColor: String
    let onCancel: () -> Void

    var body: some View {
        StoryQuoteBanner(systemImage: "paperplane.fill",
                         title: StoryPrivateReplyCopy.banner(to: reply.authorName),
                         preview: reply.preview.isEmpty ? StoryPrivateReplyCopy.story : reply.preview,
                         accentColor: accentColor,
                         onCancel: onCancel)
            .accessibilityIdentifier("story.privateReply.banner")
    }
}

/// Le bureau de la réponse privée : tenu par le conteneur du lecteur, il prête à la barre ce à quoi elle répond et
/// comment le message part. Le lecteur lui-même n'en sait rien.
@MainActor
final class StoryPrivateReplyDesk: ObservableObject {
    nonisolated deinit {}

    @Published var reply: StoryPrivateReply?
    var delivery = StoryPrivateReplyDelivery()

    /// Le rail n'offre « Répondre » que là où l'hôte le permettait déjà.
    func handler(allowedBy host: ((ReplyContext) -> Void)?) -> ((ReplyContext) -> Void)? {
        guard host != nil else { return nil }
        return { [weak self] context in self?.reply = StoryPrivateReply(context) }
    }

    func link(isPresented: Binding<Bool>) -> StoryPrivateReplyLink {
        let reply = Binding<StoryPrivateReply?>(get: { [weak self] in self?.reply }, set: { [weak self] in self?.reply = $0 })
        return StoryPrivateReplyLink(reply: reply) { [delivery] text, reply, onRefused in
            Task { @MainActor in
                let sent = await delivery.deliver(text, reply: reply) { conversationId in
                    isPresented.wrappedValue = false
                    DeepLinkRouter.shared.pendingDeepLink = .conversation(id: conversationId)
                }
                if !sent { onRefused() }
            }
        }
    }
}
