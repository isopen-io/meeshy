import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Les feuilles d'un message : « Plus… », détail d'appel, réaction, fil
//
// Extrait de `ConversationView.swift` (cohésion). Quatre feuilles, une seule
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

    private func showThread(of message: Message) {
        overlayState.replyThreadParentId = message.id
        overlayState.showReplyThread = true
    }

    func body(content: Content) -> some View {
        content
            .task { await KernelKeptAvailability.shared.learnIfUnknown(isRegistered: authority.viewer.isRegistered) }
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
                    // #25346 — « Envoyer » ouvre la feuille d'envoi (décision du porteur
                    // sur #21305), où vit « Partager ». La sélection multiple reste à
                    // « Sélectionner » et au glissé (#4021).
                    onForward: { actions.forward([msg]) },
                    onThread: { showThread(of: msg) },
                    onSaveMedia: { if MessageExitTransport.save(msg, through: mediaSaveCoordinator) { HapticFeedback.light() } },
                    onDeleteMedia: { actions.deleteMedia(msg) },
                    onPin: { Task { await viewModel.togglePin(messageId: msg.id) } },
                    onToggleStar: {
                        _ = viewModel.toggleStar(messageId: msg.id, conversationName: conversation?.name, conversationAccentColor: accentColor)
                    },
                    onToggleStickerFavorite: { if MessageStickerFavorite.toggle(of: msg) { HapticFeedback.light() } },
                    onDeleteMessage: { actions.requestDelete(msg.id) },
                    onEdit: { actions.beginEdit(msg) },
                    onKeepInKernel: { if MessageExitTransport.keepInKernel(msg, in: viewModel, through: mediaSaveCoordinator) { HapticFeedback.light() } },
                    onCopy: { MessageExitTransport.copyFromMenu(msg, in: viewModel) { HapticFeedback.success() } },
                    onImagine: { actions.export(msg, false) },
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
            .sheet(isPresented: $overlayState.showReplyThread) {
                if let parentId = overlayState.replyThreadParentId,
                   let parent = viewModel.messages.first(where: { $0.id == parentId }) {
                    ThreadView(parentMessage: parent, conversationId: viewModel.conversationId, replyDispatcher: ThreadReplyDispatcher(viewModel: viewModel, parentMessageId: parent.id))
                        .environmentObject(statusViewModel)
                }
            }
            .modifier(ConversationPollResultsHost(viewModel: viewModel, accentColor: accentColor, isDark: isDark))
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
