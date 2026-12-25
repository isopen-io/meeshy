import SwiftUI
import Combine
import MeeshySDK
import MeeshyUI

struct ThreadView: View {
    let parentMessage: MeeshyMessage
    let conversationId: String
    /// Le chemin de la réponse : par la conversation (scellée ou refusée) quand
    /// elle est chiffrée de bout en bout, sinon REST ou outbox (#11379).
    let replyDispatcher: ThreadReplyDispatcher

    @Environment(\.dismiss) private var dismiss
    private var theme: ThemeManager { ThemeManager.shared }
    @Environment(\.colorScheme) private var colorScheme
    private var isDark: Bool { colorScheme == .dark }
    @EnvironmentObject private var statusViewModel: StatusViewModel
    @State private var replyText = ""
    @State private var replies: [MeeshyMessage] = []
    @State private var isLoading = false
    @State private var isSending = false
    @State private var sendError: String?
    /// La composition de la réponse : après un échec qui rend le texte au
    /// composeur, le nouvel appui renvoie le MÊME message, sous la même clé (#6915).
    @State private var replyComposition = ComposedMessageSubmitter()
    @State private var languageGate = ComposeLanguageGate()

    private var accentColor: String {
        parentMessage.senderColor ?? MeeshyColors.brandPrimaryHex
    }

    var body: some View {
        ZStack {
            theme.backgroundGradient.ignoresSafeArea()

            VStack(spacing: 0) {
                header
                scrollContent
                composerBar
            }
        }
        .task { await loadReplies() }
        .withStatusBubble()
    }

    // MARK: - Header

    private var header: some View {
        HStack {
            MeeshyGlassButton(
                systemImage: "xmark",
                label: String(localized: "common.close", defaultValue: "Fermer", bundle: .main),
                size: .s36,
                tone: .theme
            ) {
                dismiss()
            }

            Spacer()

            Text(String(localized: "thread.title", defaultValue: "Discussion", bundle: .main))
                .font(.body.weight(.bold))
                .foregroundStyle(theme.textPrimary)
                .accessibilityAddTraits(.isHeader)

            Spacer()

            Text(String(localized: "thread.repliesCount", defaultValue: "\(replies.count) réponses", bundle: .main))
                .font(.caption.weight(.medium))
                .foregroundStyle(theme.textMuted)
        }
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.vertical, MeeshySpacing.md)
    }

    // MARK: - Content

    private var scrollContent: some View {
        ScrollView(showsIndicators: false) {
            VStack(alignment: .leading, spacing: MeeshySpacing.lg) {
                parentMessageView
                repliesDivider
                repliesList
            }
            .padding(.horizontal, MeeshySpacing.lg)
            .padding(.top, MeeshySpacing.sm)
        }
    }

    private var parentMessageView: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            HStack(spacing: MeeshySpacing.sm) {
                LivePresence { MeeshyAvatar(
                    name: parentMessage.senderName ?? "?",
                    context: .messageBubble,
                    accentColor: accentColor,
                    avatarURL: parentMessage.senderAvatarURL,
                    moodEmoji: statusViewModel.statusForUser(userId: parentMessage.viewingKey)?.moodEmoji,
                    presenceState: parentMessage.isMe ? nil : PresenceManager.shared.presenceState(forSenderOf: parentMessage),
                    ring: parentMessage.senderRing,
                    onMoodTap: statusViewModel.moodSpotlightHandler(for: parentMessage.viewingKey)
                ) }

                VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                    Text(parentMessage.senderName ?? String(localized: "common.unknown", defaultValue: "Inconnu", bundle: .main))
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(theme.textPrimary)

                    Text(parentMessage.createdAt, style: .relative)
                        .font(.caption2)
                        .foregroundStyle(theme.textMuted)
                }
                .accessibilityElement(children: .combine)

                Spacer()
            }

            Text(parentMessage.content)
                .font(.subheadline)
                .foregroundStyle(theme.textPrimary)
                .captureShield(parentMessage.exitOffer.capture.shieldsCapture()) // #9574
        }
        .padding(MeeshySpacing.mdPlus)
        .background(
            RoundedRectangle(cornerRadius: MeeshyRadius.md)
                .fill(theme.surfaceGradient(tint: accentColor))
                .overlay(
                    RoundedRectangle(cornerRadius: MeeshyRadius.md)
                        .stroke(theme.border(tint: accentColor), lineWidth: 1)
                )
        )
    }

    private var repliesDivider: some View {
        HStack {
            Rectangle()
                .fill(Color(hex: accentColor).opacity(MeeshyOpacity.medium))
                .frame(height: 1)

            Text(String(localized: "thread.repliesCount", defaultValue: "\(replies.count) réponses", bundle: .main))
                .font(.caption2.weight(.bold))
                .foregroundStyle(Color(hex: accentColor))
                .padding(.horizontal, MeeshySpacing.sm)

            Rectangle()
                .fill(Color(hex: accentColor).opacity(MeeshyOpacity.medium))
                .frame(height: 1)
        }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }

    private var repliesList: some View {
        LazyVStack(spacing: MeeshySpacing.sm) {
            ForEach(replies) { reply in
                replyRow(reply)
            }
        }
    }

    private func replyRow(_ message: MeeshyMessage) -> some View {
        HStack(alignment: .top, spacing: MeeshySpacing.smPlus) {
            LivePresence { MeeshyAvatar(
                name: message.senderName ?? "?",
                context: .postComment,
                accentColor: message.senderColor ?? accentColor,
                avatarURL: message.senderAvatarURL,
                moodEmoji: statusViewModel.statusForUser(userId: message.viewingKey)?.moodEmoji,
                presenceState: message.isMe ? nil : PresenceManager.shared.presenceState(forSenderOf: message),
                ring: message.senderRing,
                onMoodTap: statusViewModel.moodSpotlightHandler(for: message.viewingKey)
            ) }

            VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                HStack {
                    Text(message.senderName ?? String(localized: "common.unknown", defaultValue: "Inconnu", bundle: .main))
                        .font(.caption.weight(.semibold))
                        .foregroundColor(Color(hex: message.senderColor ?? accentColor))

                    Text(message.createdAt, style: .relative)
                        .font(.caption2)
                        .foregroundStyle(theme.textMuted)
                }

                Text(message.content)
                    .font(.subheadline)
                    .foregroundStyle(theme.textPrimary)
                    .captureShield(message.exitOffer.capture.shieldsCapture()) // #9574
            }
            .accessibilityElement(children: .combine)

            Spacer()
        }
        .padding(.vertical, MeeshySpacing.xs)
    }

    // MARK: - Composer

    private var composerBar: some View {
        composerRow.modifier(ComposeLanguageQuestionSheet(question: $languageGate.question) { sendReply(in: $0) })
    }

    private var composerRow: some View {
        VStack(spacing: MeeshySpacing.xs) {
            if let sendError {
                Text(sendError)
                    .font(.caption2)
                    .foregroundColor(MeeshyColors.error)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, MeeshySpacing.lg)
                    .transition(.opacity)
                    .accessibilityLabel(String(localized: "thread.send.error", defaultValue: "Erreur d'envoi"))
                    .accessibilityValue(sendError)
            }

            HStack(spacing: MeeshySpacing.smPlus) {
                TextField(String(localized: "thread.reply.placeholder", defaultValue: "Répondre…", bundle: .main), text: $replyText)
                    .font(.subheadline)
                    .padding(.horizontal, MeeshySpacing.mdPlus)
                    .padding(.vertical, MeeshySpacing.smPlus)
                    .background(
                        Capsule()
                            .fill(theme.surfaceGradient(tint: accentColor))
                            .overlay(
                                Capsule()
                                    .stroke(theme.border(tint: accentColor), lineWidth: 1)
                            )
                    )
                    .disabled(isSending)

                Button {
                    HapticFeedback.light()
                    sendReply()
                } label: {
                    if isSending {
                        ProgressView()
                            .tint(Color(hex: accentColor))
                    } else {
                        Image(systemName: "paperplane.fill")
                            .font(.callout.weight(.semibold))
                            .foregroundColor(
                                replyText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                                    ? theme.textMuted
                                    : Color(hex: accentColor)
                            )
                    }
                }
                .disabled(isSending || replyText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                .accessibilityLabel(isSending
                    ? String(localized: "bubble.delivery.sending", defaultValue: "Envoi en cours", bundle: .main)
                    : String(localized: "composer.send.label", defaultValue: "Envoyer le message", bundle: .main))
            }
            .padding(.horizontal, MeeshySpacing.lg)
        }
        .padding(.vertical, MeeshySpacing.smPlus)
        .background(isDark ? Color.black.opacity(MeeshyOpacity.medium) : Color.white.opacity(MeeshyOpacity.intense))
    }

    // MARK: - Actions

    /// Cache seeding is a cold-start affordance (Cache-First pattern), not a
    /// blanket replace. `loadReplies()` also runs as the post-send refresh in
    /// `sendReply()`, AFTER an optimistic reply has already been appended to
    /// `replies` — but `CacheCoordinator.shared.messages` is never written to
    /// by the send path (this view is read-only against it, see the doc
    /// comment on `loadReplies()` below), so `seeded` never contains that
    /// optimistic row yet. Applying the seed unconditionally would overwrite
    /// `replies` and silently drop a reply that was just sent successfully,
    /// with no recovery if the subsequent network refetch then fails (its
    /// `catch` intentionally keeps whatever `replies` already holds). Only
    /// seed from cache when there is nothing to show yet.
    nonisolated static func shouldApplyCacheSeed(currentReplies: [MeeshyMessage], seeded: [MeeshyMessage]) -> Bool {
        currentReplies.isEmpty && !seeded.isEmpty
    }

    /// Cache-first: seeds `replies` from the conversation's already-cached
    /// message list (`CacheCoordinator.shared.messages`, the same store
    /// `ConversationViewModel` maintains) BEFORE the network round-trip, so
    /// a cold/offline open shows the replies that were already delivered
    /// instead of a flat-empty thread under a bubble whose reply count is
    /// visibly non-zero. Read-only: this view only ever filters a subset
    /// out of that cache, never writes back to it (writing a partial
    /// reply-only subset would corrupt the full per-conversation list other
    /// consumers rely on).
    private func loadReplies() async {
        let seeded = await CacheCoordinator.shared.messages.load(for: conversationId)
            .snapshot()?
            .filter { $0.replyToId == parentMessage.id }
            .sorted { $0.createdAt < $1.createdAt } ?? []
        if Self.shouldApplyCacheSeed(currentReplies: replies, seeded: seeded) {
            replies = seeded
        }
        isLoading = replies.isEmpty
        let user = AuthManager.shared.currentUser
        do {
            replies = try await ThreadRepliesLoader().loadReplies(
                conversationId: conversationId,
                parentMessageId: parentMessage.id,
                currentUserId: user?.id ?? "",
                currentUsername: user?.username
            )
        } catch {
            // Network failure — keep the cache seed instead of clearing it
            // (was unconditionally silent with no fallback; ThreadView has
            // no dedicated error surface — that limitation is unchanged).
        }
        isLoading = false
    }

    /// Was a direct REST POST with no optimistic row and no offline fallback
    /// — a reply typed offline threw straight into the `catch` branch, the
    /// composer text came back, and the reply was gone for good (no queue,
    /// no retry). Now: an optimistic bubble appears immediately (capture →
    /// apply local → send → rollback on failure), and offline the reply is
    /// durably enqueued via the SAME `ofq_*` outbox row
    /// `OutboxDispatcher.dispatchSendMessage` already replays for
    /// `ConversationViewModel`, instead of being attempted (and lost).
    ///
    /// #11379 — dans une conversation chiffrée, `replyDispatcher` passe par
    /// l'envoi de la conversation : la bulle (en échec, renvoyable) vit au
    /// fil principal, et le fil de réponses dit pourquoi rien n'est parti.
    private func sendReply(in answered: String? = nil) {
        let text = replyText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !isSending, !text.isEmpty else { return }
        let declared = DefaultComposerLanguage.resolve()
        guard answered != nil || !languageGate.holds(text: text, declared: declared, isDeclaredByHand: false,
                                                     wording: .message) else { return }
        languageGate = ComposeLanguageGate()

        let savedText = replyText
        replyText = ""
        isSending = true
        sendError = nil

        let sealed = replyDispatcher.requiresSeal()

        Task {
            var posed: String?
            do {
                let outcome = try await replyDispatcher.submit(text, language: answered ?? declared,
                                                               composition: replyComposition) { clientMessageId in
                    posed = clientMessageId
                    if !sealed { replies.append(optimisticReply(text: text, clientMessageId: clientMessageId)) }
                }
                switch outcome {
                case .sent?:
                    isSending = false
                    await loadReplies()
                case .queued?:
                    isSending = false
                case .refused(let reason)?:
                    sendError = reason
                    isSending = false
                case nil:
                    break
                }
            } catch {
                replies.removeAll { $0.id == posed }
                replyText = savedText
                sendError = error.localizedDescription
                isSending = false
            }
        }
    }

    private func optimisticReply(text: String, clientMessageId: String) -> MeeshyMessage {
        let user = AuthManager.shared.currentUser
        return MeeshyMessage(
            id: clientMessageId,
            clientMessageId: clientMessageId,
            conversationId: conversationId,
            senderId: user?.id ?? "",
            content: text,
            replyToId: parentMessage.id,
            createdAt: Date(),
            senderName: user?.displayName ?? user?.username,
            senderUsername: user?.username,
            senderAvatarURL: user?.avatar,
            deliveryStatus: .sending,
            isMe: true
        )
    }
}
