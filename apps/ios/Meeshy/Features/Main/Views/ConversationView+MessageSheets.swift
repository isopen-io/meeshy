import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Les feuilles d'un message : « Plus… », détail d'appel, réaction, partage, fil
//
// Extrait de `ConversationView.swift` (cohésion). Cinq feuilles, une seule
// source de présentation (`ConversationOverlayState`) et un seul message visé :
// elles se lisent d'un tenant. Ce que la feuille « Plus… » DÉCLENCHE hors de
// son périmètre (citer, éditer, supprimer, exporter, armer la sélection) reste
// à l'hôte et lui est remis par `ConversationMessageActions` — la
// citation en particulier se compose chez lui (`triggerReply`), une seconde
// écriture divergerait de la bannière du composer.

/// Les gestes que les menus d'un message (feuilles et overlay d'appui long)
/// rendent à la conversation.
struct ConversationMessageActions {
    let reply: (Message) -> Void
    let beginSelection: (String) -> Void
    let deleteMedia: (Message) -> Void
    let requestDelete: (String) -> Void
    let beginEdit: (Message) -> Void
    let export: (Message, Bool) -> Void
    /// « Composer » (#23013) : la carte Imager tirée au hasard, caméra armée.
    let compose: (Message) -> Void
    /// « Post it » : l'ancien Composer, le studio semé avec le message.
    let postIt: (Message) -> Void
    /// L'écran de partage avec ces messages, dans l'ordre du fil (#24913).
    var forward: ([Message]) -> Void = { _ in }

    func create(_ creation: MessageCreation, _ message: Message) {
        switch creation {
        case .compose: compose(message)
        case .imagine: export(message, false)
        case .postIt: postIt(message)
        }
    }
}

struct ConversationMessageSheets: ViewModifier {
    @ObservedObject var viewModel: ConversationViewModel
    @Binding var overlayState: ConversationOverlayState
    let conversation: Conversation?
    let accentColor: String
    let isDark: Bool
    let authority: ConversationMenuAuthority
    let mediaSaveCoordinator: MediaSaveCoordinator
    let actions: ConversationMessageActions

    @EnvironmentObject private var statusViewModel: StatusViewModel

    func body(content: Content) -> some View {
        content
            .sheet(item: $overlayState.detailSheetMessage) { msg in
                // #11214 — la fabrique unique : les verdicts de la loi partagée, jamais une règle locale.
                let ctx = MessageMenuContext.make(message: msg, viewModel: viewModel, authority: authority)
                MessageMoreSheet(
                    message: msg,
                    contactColor: conversation?.accentColor ?? MeeshyColors.brandPrimaryHex,
                    conversationId: viewModel.conversationId,
                    sections: MessageActionResolver.moreSections(ctx),
                    initialItem: overlayState.moreSheetInitialItem,
                    textTranslations: UnencryptedMessageGate.translations(of: msg, in: viewModel),
                    transcription: viewModel.messageTranscriptions[msg.id],
                    translatedAudios: UnencryptedMessageGate.translatedAudios(of: msg, in: viewModel),
                    editRevisions: viewModel.editRevisions(for: msg.id),
                    onReply: { actions.reply(msg) },
                    // #4021 — transférer ARME la sélection multiple au lieu d'ouvrir directement
                    // le picker pour ce seul message : l'utilisateur peut revenir cocher d'autres
                    // messages, ou transférer juste celui-ci via le bouton de la barre de
                    // sélection (qui, lui, ouvre réellement le picker).
                    onForward: { actions.beginSelection(msg.id) },
                    onThread: {
                        overlayState.replyThreadParentId = msg.id
                        overlayState.showReplyThread = true
                    },
                    onSaveMedia: { if MessageExitTransport.save(msg, through: mediaSaveCoordinator) { HapticFeedback.light() } },
                    onDeleteMedia: { actions.deleteMedia(msg) },
                    onPin: { Task { await viewModel.togglePin(messageId: msg.id) } },
                    onToggleStar: {
                        _ = viewModel.toggleStar(messageId: msg.id, conversationName: conversation?.name, conversationAccentColor: accentColor)
                    },
                    onToggleStickerFavorite: { if MessageStickerFavorite.toggle(of: msg) { HapticFeedback.light() } },
                    onDeleteMessage: { actions.requestDelete(msg.id) },
                    onEdit: { actions.beginEdit(msg) },
                    onCopy: { MessageExitTransport.copyFromMenu(msg, in: viewModel) { HapticFeedback.success() } },
                    onShare: { if shareOutPayload(of: msg) != nil { overlayState.shareMessage = msg } }, onImagine: { actions.export(msg, false) },
                    onReact: { emoji in viewModel.toggleReaction(messageId: msg.id, emoji: emoji) },
                    onSelectTranslation: { translation in
                        viewModel.setActiveTranslation(for: msg.id, translation: translation)
                    },
                    onSelectAudioLanguage: { langCode in
                        viewModel.setActiveAudioLanguage(for: msg.id, language: langCode)
                    },
                    onReport: { type, reason in
                        Task {
                            let success = await viewModel.reportMessage(messageId: msg.id, reportType: type, reason: reason)
                            if success { HapticFeedback.success() }
                            else { HapticFeedback.error() }
                        }
                    },
                    translatingTextLanguages: viewModel.translatingTextLanguages[msg.id] ?? [],
                    translatingAudioLanguages: viewModel.translatingAudioLanguages[msg.id] ?? [],
                    translationRequestFailedPublisher: viewModel.translationRequestFailed.eraseToAnyPublisher(),
                    onRequestTextTranslation: { targetLang, sourceLang in
                        Task {
                            await viewModel.requestTextTranslation(
                                messageId: msg.id, content: msg.content,
                                sourceLanguage: sourceLang, targetLanguage: targetLang,
                                conversationEncryptionMode: authority.conversation.encryptionMode
                            )
                        }
                    },
                    onRequestAudioTranslation: { targetLang, attachmentId in
                        Task {
                            await viewModel.requestAudioTranslation(
                                messageId: msg.id, attachmentId: attachmentId,
                                sourceLanguage: msg.originalLanguage, targetLanguage: targetLang,
                                conversationEncryptionMode: authority.conversation.encryptionMode
                            )
                        }
                    },
                    serverFeaturesAbsent: ctx.serverFeaturesAbsent
                )
            }
            .sheet(item: $overlayState.callDetailMessage) { msg in
                if let summary = msg.callSummary {
                    CallSummaryDetailSheet(
                        summary: summary,
                        isOutgoing: summary.initiatorId == viewModel.currentUserIdForView,
                        accentHex: accentColor,
                        timestamp: msg.createdAt,
                        onCallBack: { s in viewModel.callBack(for: s) }
                    )
                }
            }
            .sheet(item: $overlayState.fullReactionPickerMessage) { msg in
                fullReactionPicker(for: msg)
            }
            .sheet(item: $overlayState.shareMessage) { shareOutSheet(for: $0) }
            .sheet(isPresented: $overlayState.showReplyThread) {
                if let parentId = overlayState.replyThreadParentId,
                   let parent = viewModel.messages.first(where: { $0.id == parentId }) {
                    ThreadView(parentMessage: parent, conversationId: viewModel.conversationId, replyDispatcher: ThreadReplyDispatcher(viewModel: viewModel, parentMessageId: parent.id))
                        .environmentObject(statusViewModel)
                }
            }
            .modifier(ConversationPollResultsHost(viewModel: viewModel, accentColor: accentColor, isDark: isDark))
    }

    /// « Partager » emporte le média et le texte que la bulle affiche (#25184).
    private func shareOutPayload(of msg: Message) -> MessageShareOutPayload? {
        MessageExitTransport.shareOutPayload(for: msg, caption: MessageExitTransport.displayedText(msg, in: viewModel))
    }

    @ViewBuilder
    private func shareOutSheet(for msg: Message) -> some View {
        if let payload = shareOutPayload(of: msg) {
            MessageShareOutSheet(payload: payload, message: msg, coordinator: mediaSaveCoordinator)
                .presentationDetents([.medium, .large])
        }
    }

    /// Le picker CATÉGORISÉ du « + » de la barre de réactions, et non le
    /// clavier emoji standard. Il se quitte par son ✕ ou par le glissement.
    private func fullReactionPicker(for msg: Message) -> some View {
        CategorizedEmojiPickerSheet(
            style: isDark ? .dark : .light,
            onReact: { emoji in
                viewModel.toggleReaction(messageId: msg.id, emoji: emoji)
                overlayState.fullReactionPickerMessage = nil
            }
        )
        .overlay(alignment: .topTrailing) {
            MeeshyGlassButton(
                systemImage: "xmark",
                label: String(localized: "common.close", defaultValue: "Fermer", bundle: .main),
                size: .s36,
                tone: .theme
            ) {
                overlayState.fullReactionPickerMessage = nil
            }
            .padding(MeeshySpacing.md)
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
    }
}

// MARK: - « Partager » hors de Meeshy (#25184)

/// La feuille système d'un message : le texte part aussitôt ; un média se
/// prépare d'abord — depuis le cache, sinon téléchargé — sous un indicateur
/// visible, puis part en FICHIER avec sa légende. Si le fichier ne vient pas,
/// la feuille se referme sur un toast : jamais la légende seule à sa place.
struct MessageShareOutSheet: View {
    let payload: MessageShareOutPayload
    let message: Message
    let coordinator: MediaSaveCoordinator

    @State private var items: [Any]?
    @Environment(\.dismiss) private var dismiss

    init(payload: MessageShareOutPayload, message: Message, coordinator: MediaSaveCoordinator) {
        self.payload = payload
        self.message = message
        self.coordinator = coordinator
        if case .text(let text) = payload { _items = State(initialValue: [text]) }
    }

    var body: some View {
        Group {
            if let items {
                ShareSheet(activityItems: items)
            } else {
                preparing
            }
        }
        .task {
            guard items == nil else { return }
            guard let prepared = await MessageExitTransport.shareOutItems(payload, of: message, through: coordinator) else {
                dismiss()
                return
            }
            items = prepared
        }
    }

    private var preparing: some View {
        VStack(spacing: MeeshySpacing.md) {
            ProgressView()
            Text(NSLocalizedString("media.save.preparing", value: "Préparation…", comment: "Shown while the media is being resolved and watermarked before saving"))
                .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .medium))
                .foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("message-share-out-preparing")
    }
}
