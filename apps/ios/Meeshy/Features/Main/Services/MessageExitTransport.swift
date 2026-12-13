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
        guard message.exitOffer.offers(.copy), let source = StickerClipboard.source(of: message) else { return false }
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
        BubbleContent.displayedText(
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
        return MediaSaveRequest(
            kind: attachment.kind,
            origin: .transmitted,
            remoteURLString: attachment.fileUrl.isEmpty ? (attachment.thumbnailUrl ?? "") : attachment.fileUrl,
            suggestedFileName: attachment.originalName.isEmpty ? nil : attachment.originalName,
            attachmentId: attachment.id.isEmpty ? nil : attachment.id,
            mimeType: attachment.mimeType.isEmpty ? nil : attachment.mimeType
        )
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
        Task { await coordinator.keepInKernel(request, source: .conversation) }
        return true
    }

    /// Le message peut-il partir dans la feuille de partage système ?
    static func mayShare(_ message: Message) -> Bool {
        message.exitOffer.offers(.share)
    }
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
