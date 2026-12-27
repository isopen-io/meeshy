import UIKit
import MeeshySDK

/// **Le SECOND verrou des sorties d'un message** (#9573).
///
/// Le premier verrou est le rendu : un bouton que `MessageExitOffer` n'offre
/// pas n'est pas monté. Celui-ci tient le GESTE — copier, enregistrer, partager
/// — pour qu'un gestionnaire appelé par une autre porte (menu resté ouvert
/// pendant que le message change de nature, hôte qui oublie de filtrer) ne
/// fasse rien. Les sites qui exécutent une sortie passent par ici au lieu
/// d'écrire dans le presse-papiers ou de composer une requête eux-mêmes.
@MainActor
enum MessageExitTransport {

    /// Copie `text` si le message offre la copie ; sinon ne touche à rien.
    @discardableResult
    static func copy(_ text: String, of message: Message, to pasteboard: UIPasteboard = .general) -> Bool {
        guard message.exitOffer.offers(.copy) else { return false }
        pasteboard.string = text
        return true
    }

    /// Copie le STICKER en image (#23150) : son image jointe, sinon le glyphe de
    /// sa référence. Rien ne s'écrit si la loi de sortie retient le message ou
    /// si l'image n'est pas lisible.
    @discardableResult
    static func copySticker(_ message: Message, to pasteboard: UIPasteboard = .general) async -> Bool {
        guard message.exitOffer.offers(.copy), !message.exitOffer.holdsUnknownProtection, let source = StickerClipboard.source(of: message) else { return false }
        let image: UIImage?
        switch source {
        case .emoji(let glyph):
            image = ConversationStickerRendering.emojiImage(glyph)
        case .picture(let urlString):
            image = await CacheCoordinator.shared.images.image(for: MeeshyConfig.resolveMediaURL(urlString)?.absoluteString ?? urlString)
        }
        guard let image, message.exitOffer.offers(.copy) else { return false }
        pasteboard.image = image
        return true
    }

    /// « Copier » du menu : le sticker en image, le texte affiché sinon. `done`
    /// ne joue que si quelque chose a été copié.
    static func copyFromMenu(_ message: Message, in viewModel: ConversationViewModel, done: @escaping @MainActor () -> Void) {
        guard StickerClipboard.copiesAsSticker(message) else {
            if copyDisplayed(message, in: viewModel) { done() }
            return
        }
        Task { if await copySticker(message) { done() } }
    }

    /// Copie le texte que la bulle AFFICHE (#11233) — la langue du drapeau
    /// basculé, la traduction préférée sinon, l'original faute de traduction —
    /// lu là où la cellule le lit, jamais recomposé par le site d'appel.
    @discardableResult
    static func copyDisplayed(_ message: Message, in viewModel: ConversationViewModel) -> Bool {
        copy(displayedText(message, in: viewModel), of: message)
    }

    /// Ce que la bulle affiche, dans TOUS les modes de lecture : la Rivière le
    /// lit aussi, pour que « Copier » copie ce qu'elle montre.
    static func displayedText(_ message: Message, in viewModel: ConversationViewModel) -> String {
        displayedVersion(message, in: viewModel).text
    }

    /// La langue de ce texte et son origine, pour la voix de lecture (#26430).
    static func spokenVersion(_ message: Message, in viewModel: ConversationViewModel) -> SpokenVersion {
        SpokenVersion(language: displayedVersion(message, in: viewModel).language, originalLanguage: message.originalLanguage)
    }

    /// Ce que la bulle affiche et la langue où il se lit : les réponses suggérées donnent au modèle le texte
    /// que l'écran a servi, jamais une autre descente du Prisme (#22908).
    static func displayedVersion(_ message: Message, in viewModel: ConversationViewModel) -> (text: String, language: String) {
        BubbleContent.displayedVersion(
            of: message,
            translations: UnencryptedMessageGate.translations(of: message, in: viewModel),
            preferredTranslation: UnencryptedMessageGate.preferredTranslation(of: message, in: viewModel),
            activeDisplayLangCode: viewModel.bubbleLanguageSelections[message.id]?.activeDisplayLangCode
        )
    }

    /// La requête d'enregistrement de la pièce que le menu désigne — la pièce
    /// VISÉE quand il y en a une (#9908), sinon la première qui n'est pas un
    /// lieu —, ou `nil` quand la loi de sortie la retient. Une pièce visée
    /// protégée — elle ou son MESSAGE (vue unique, flou, chiffrement,
    /// flamme) — ne s'enregistre jamais.
    static func saveRequest(for message: Message, piece attachmentId: String? = nil) -> MediaSaveRequest? {
        guard message.exitOffer.offers(.save),
              let attachment = message.attachments.first(where: { candidate in
                  guard candidate.type != .location else { return false }
                  guard let attachmentId else { return true }
                  return candidate.id == attachmentId && !MessagePieceTarget.isProtected(candidate, in: message)
              }) else { return nil }
        return pieceRequest(for: attachment).from(message.senderName, at: message.createdAt)
    }

    /// Enregistre la pièce que le menu désigne par le coordinateur de l'hôte,
    /// auquel il remet le portillon DE CE MESSAGE : le coordinateur refuse de
    /// lui-même si la loi retient la pièce. Rend `false` quand rien n'est parti.
    @discardableResult
    static func save(_ message: Message, piece attachmentId: String? = nil, through coordinator: MediaSaveCoordinator) -> Bool {
        coordinator.exitGate = message.exitGate
        guard let request = saveRequest(for: message, piece: attachmentId) else { return false }
        coordinator.save(request)
        return true
    }

    /// « Ajouter au Kernel » (#22453) : la MÊME requête qu'« Enregistrer », la
    /// même loi de sortie, le même portillon — seule la destination change.
    @discardableResult
    static func keepInKernel(_ message: Message, piece attachmentId: String? = nil, through coordinator: MediaSaveCoordinator) -> Bool {
        coordinator.exitGate = message.exitGate
        guard let request = saveRequest(for: message, piece: attachmentId) else { return false }
        HapticFeedback.light()
        Task { await coordinator.keepInKernel(request, source: .conversation) }
        return true
    }

    /// « Ajouter au Kernel » depuis le menu d'un MESSAGE (#26055) : le message entier quand ce serveur sait en garder
    /// un, sinon sa pièce seule, comme avant. Rend `false` quand rien n'est parti.
    @discardableResult
    static func keepInKernel(_ message: Message, in viewModel: ConversationViewModel, through coordinator: MediaSaveCoordinator,
                             availability: KernelKeptAvailability = .shared) -> Bool {
        let thread = KernelKeptThread(viewModel: viewModel)
        guard availability.verdict() == .served, thread.offers(message) else { return keepInKernel(message, through: coordinator) }
        let frozen = KernelKeptSource.reading(message, in: viewModel)
        HapticFeedback.light()
        Task {
            await coordinator.keepInKernel(messageId: message.id) { resolver in
                var source = frozen
                source.authorAvatar = await KernelKeptPreparer.portrait(message.senderAvatarURL)
                return await KernelKeptPreparer.prepare(source, resolver: resolver) { await thread.refusalBeforeCommit(of: message) }
            }
        }
        return true
    }

    /// « Ajouter au Kernel » depuis la feuille « Envoyer » (#26192) : la pièce choisie seule, sinon le message, par les
    /// chemins du menu.
    static func keepSentInKernel(_ message: Message, piece attachmentId: String?, in viewModel: ConversationViewModel,
                                 through coordinator: MediaSaveCoordinator) {
        if let attachmentId {
            keepInKernel(message, piece: attachmentId, through: coordinator)
        } else {
            keepInKernel(message, in: viewModel, through: coordinator)
        }
    }

    /// Le message peut-il partir dans la feuille de partage système ?
    static func mayShare(_ message: Message) -> Bool {
        message.exitOffer.offers(.share)
    }

    /// **Ce que « Partager » emporte hors de Meeshy** (#25184) : le FICHIER de
    /// la pièce visée — sinon de la première qui n'est pas un lieu —, avec le
    /// texte affiché s'il y en a un ; le texte seul pour un message sans média.
    /// Une pièce protégée — elle ou son message : vue unique, flou, chiffrement,
    /// flamme — ne quitte jamais Meeshy ; la légende suit alors la loi de
    /// sortie du message. `nil` : rien à partager.
    static func shareOutPayload(for message: Message, caption: String, piece attachmentId: String? = nil) -> MessageShareOutPayload? {
        guard mayShare(message) else { return nil }
        let text = caption.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : caption
        let pieces = message.attachments.filter { $0.type != .location }
        if let attachmentId {
            guard let piece = pieces.first(where: { $0.id == attachmentId }),
                  !MessagePieceTarget.isProtected(piece, in: message) else { return nil }
            return .media(pieceRequest(for: piece), caption: text)
        }
        if let piece = pieces.first, !MessagePieceTarget.isProtected(piece, in: message) {
            return .media(pieceRequest(for: piece), caption: text)
        }
        return text.map(MessageShareOutPayload.text)
    }

    /// **Ce que le « Partager » de la feuille d'envoi emporte** (#25346) : pour UN
    /// message, le texte que la bulle AFFICHE (`displayedText`, Prisme compris) ou
    /// le fichier et sa légende affichée ; une pièce choisie part sans le texte du
    /// message. Plusieurs messages : `nil`, la feuille partage son propre texte.
    static func sendSheetShareOut(for message: Message, displayedText: String, piece attachmentId: String?,
                                  sharesAlone: Bool) -> MessageShareOutPayload? {
        guard sharesAlone else { return nil }
        return shareOutPayload(for: message, caption: attachmentId == nil ? displayedText : "", piece: attachmentId)
    }

    /// Ce que la feuille système reçoit : le texte tel quel, ou le fichier
    /// préparé par le coordinateur — sous le portillon DE CE MESSAGE — suivi de
    /// sa légende. `nil` quand le fichier n'a pas pu être préparé : l'échec se
    /// dit par un toast, et rien ne part sans le média.
    static func shareOutItems(_ payload: MessageShareOutPayload, of message: Message,
                              through coordinator: MediaSaveCoordinator) async -> [Any]? {
        switch payload {
        case .text(let text):
            return [text]
        case .media(let request, let caption):
            coordinator.exitGate = message.exitGate
            do {
                let file = try await coordinator.stageForShare(request)
                return [file] + (caption.map { [$0] } ?? [])
            } catch {
                FeedbackToastManager.shared.showError(error.localizedDescription)
                return nil
            }
        }
    }

    /// La requête qui résout le fichier d'une pièce transmise — enregistrer et
    /// partager la composent de la même façon.
    static func pieceRequest(for attachment: MessageAttachment) -> MediaSaveRequest {
        MediaSaveRequest(
            kind: attachment.kind,
            origin: .transmitted,
            remoteURLString: attachment.fileUrl.isEmpty ? (attachment.thumbnailUrl ?? "") : attachment.fileUrl,
            suggestedFileName: attachment.originalName.isEmpty ? nil : attachment.originalName,
            attachmentId: attachment.id.isEmpty ? nil : attachment.id,
            mimeType: attachment.mimeType.isEmpty ? nil : attachment.mimeType
        )
    }
}

/// Ce que la feuille de partage système reçoit d'un message (#25184).
enum MessageShareOutPayload: Equatable {
    /// Un message sans média partageable : le texte que la bulle affiche.
    case text(String)
    /// Le fichier de la pièce, résolu depuis le cache ou téléchargé, et la
    /// légende quand il y en a une.
    case media(MediaSaveRequest, caption: String?)
}

/// **L'aperçu d'une pièce du composeur, AVANT l'envoi** (#9573).
///
/// Ce plein écran ne montre jamais un média de conversation : c'est le fichier
/// que l'auteur vient de choisir sur son propre appareil et n'a pas encore
/// envoyé (`ConversationComposerState.previewMedia`, posé par les bannières du
/// composeur). Aucun message ne le porte, aucune loi de sortie ne le juge — le
/// portillon y est ouvert, et c'est ce type qui le dit, pour que le site ne
/// porte pas une constante sans raison.
enum ComposerPreviewExit {
    static let gate = ContentExitGate.open
}
