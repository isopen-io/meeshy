import Foundation
import MeeshySDK

/// Ce que le fil sait d'un groupe de rangées, lu sur la fenêtre AFFICHÉE (même source que `isFirstInGroup`) : les
/// ids du groupe qu'un choix de langue touche, en bulles comme en rangées plates (#24663, #26424), et le bloc que
/// coiffe la ligne de l'auteur en Script et en Focal (#24913). Les règles pures sont dans `MessageGroupRules`.
@MainActor
struct MessageRowGroupReader {
    let prep: MessageListSnapshotPrep?
    let store: MessageStore
    weak var viewModel: ConversationViewModel?
    let currentUserId: String

    /// Ids de MESSAGE (`serverId ?? localId`, clé de `bubbleLanguageSelections`), du dernier au plus ancien, du
    /// groupe qui se termine à `messageId` : le choix de langue du porteur vaut pour tout le groupe (#24663).
    func messageIds(inGroupEndingAt messageId: String) -> [String] {
        let window = MessageRowGrouping.displayedWindow(of: localId(of: messageId), prep: prep, store: store)
        guard let lastIndex = window.index else { return [messageId] }
        return MessageGroupRules.members(endingAt: lastIndex, in: window.records).map { $0.serverId ?? $0.localId }
    }

    /// Le toucher de la marque d'une suite, posé sur son porteur (bulle ou rangée plate) : chaque membre prend la
    /// version que SA propre action propose ; `nil` rend l'original (#24663, #26424). Une marque qui dit la demande
    /// d'un autre membre n'agit que sur lui (#26433).
    func showLanguage(_ language: String?, inGroupEndingAt messageId: String) {
        if let mark = suiteMark(borneBy: localId(of: messageId)) {
            viewModel?.showLanguage(language, for: mark.about)
        } else {
            viewModel?.showLanguage(language, inGroup: messageIds(inGroupEndingAt: messageId))
        }
    }

    /// La marque de la suite que porte cette rangée, quand elle parle d'un AUTRE de ses membres.
    func suiteMark(borneBy localId: String) -> TranslationSuite.Mark? {
        MessageGroupFlagCarrier.mark(borneBy: localId, prep: prep, store: store, viewModel: viewModel, currentUserId: currentUserId)
    }

    private func localId(of messageId: String) -> String {
        prep?.serverIdToLocalId[messageId] ?? store.messages.first { $0.serverId == messageId }?.localId ?? messageId
    }

    /// Le nombre de messages du bloc qui commence à cette rangée, elle comprise.
    func blockSize(startingAt localId: String) -> Int {
        let window = MessageRowGrouping.displayedWindow(of: localId, prep: prep, store: store)
        guard let index = window.index else { return 1 }
        return max(1, MessageGroupRules.members(startingAt: index, in: window.records).count)
    }

    /// Les messages du bloc, dans l'ordre du fil, nommés par leur début tel que la citation d'une réponse le
    /// dirait (Prisme compris, protégé masqué), et ce que leur loi permet.
    func blockMembers(startingAt localId: String, rowOffer: ((MeeshyMessage) -> MessageRowOffer)?) -> [FocalBlockMember] {
        let window = MessageRowGrouping.displayedWindow(of: localId, prep: prep, store: store)
        guard let index = window.index else { return [] }
        return MessageGroupRules.members(startingAt: index, in: window.records).compactMap { record in
            guard let message = store.domainMessage(for: record.localId, currentUserId: currentUserId) else { return nil }
            let offer = rowOffer?(message) ?? .closed
            return FocalBlockMember(id: message.id, excerpt: excerpt(of: message),
                                    canReply: offer.canReply, canForward: offer.canForward)
        }
    }

    /// L'offre de la ligne de l'auteur : la tête d'un groupe seulement. Répondre emprunte le chemin du glissé,
    /// Transférer celui de l'écran de partage unique.
    func authorBlock(head message: MeeshyMessage, localId: String, size: Int,
                     callbacks: MessageCellCallbacks, offered: Bool) -> FocalAuthorBlockOffer? {
        guard offered else { return nil }
        let reader = self
        return FocalAuthorBlockOffer(
            headId: message.id, size: size,
            members: { reader.blockMembers(startingAt: localId, rowOffer: callbacks.rowOffer) },
            reply: { callbacks.swipeReply?($0) },
            forward: { callbacks.forwardMessages?($0) }
        )
    }

    private func excerpt(of message: MeeshyMessage) -> String {
        let viewModel = self.viewModel
        let reference = QuotedReferenceFactory.reference(
            quoting: message, citing: nil, viewerId: currentUserId,
            servedTranscript: { viewModel?.servedAudioTrack(for: $0, message: message).transcript },
            servedText: { viewModel.flatMap { UnencryptedMessageGate.preferredTranslation(of: message, in: $0)?.translatedContent } }
        )
        return FocalAuthorBlock.excerpt(reference.previewText)
    }
}
