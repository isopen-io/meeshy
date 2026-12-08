import SwiftUI
import Combine
import AVFoundation
import MeeshySDK
import MeeshyUI

extension MessageOverlayMenu {
    // MARK: - Primary Actions (liste verticale native-lean)

    var primaryActions: [PrimaryAction] {
        Self.reachable(
            MessageActionResolver.primaryActions(menuContext), context: menuContext,
            hasDeleteHandler: onDelete != nil, hasDeviceTranslationHandler: onTranslateOnDevice != nil)
    }

    /// **Un contrôle existe s'il a un effet** : on retire de la liste ce que
    /// l'hôte n'a pas câblé, au lieu de montrer une ligne qui ne fait rien.
    static func reachable(
        _ actions: [PrimaryAction],
        context: MessageMenuContext,
        hasDeleteHandler: Bool,
        hasDeviceTranslationHandler: Bool
    ) -> [PrimaryAction] {
        let translatesOnlyOnDevice = context.translatesOnDevice && !context.canTranslate
        return actions.filter { action in
            switch action {
            case .deleteMessage: return hasDeleteHandler
            case .translate: return !translatesOnlyOnDevice || hasDeviceTranslationHandler
            default: return true
            }
        }
    }

    /// **La barre d'emojis suit le verdict `canReact` de la loi** : message
    /// disparu, conversation fermée, lecteur non membre ou avis système n'ont
    /// pas de réaction à offrir. Une barre montée pour rien serait un contrôle
    /// que la passerelle refuse ensuite.
    static func showsEmojiQuickBar(for context: MessageMenuContext) -> Bool {
        context.canReact
    }

    /// **« Imager » à droite du « + » de la barre de réactions** (#16162) : l'appui
    /// long montrait Modifier, Sélectionner, Composer… sans Imager, relégué dans
    /// « Plus… », alors que c'est une feature majeure qui doit s'atteindre d'un geste. La tuile suit le MÊME juge que l'action
    /// de la liste (`MessageActionResolver.offersImager`, lu AVANT le plafond de six :
    /// quand la liste déborde, Imager part dans « Plus… » et la tuile reste) : un seul
    /// juge dit si ce message s'image (texte ou média peignable, non protégé, sortie
    /// permise) ; la barre ne la montre que si l'hôte a câblé l'export.
    static func showsImagerTile(for context: MessageMenuContext, hasExportHandler: Bool) -> Bool {
        hasExportHandler && MessageActionResolver.offersImager(context)
    }

    /// La tuile elle-même : le glyphe d'Imager, son nom, et le chemin UNIQUE de l'action
    /// (`handlePrimaryAction(.exportImage)` : garde « n'agit qu'une fois », rappel de
    /// l'hôte, fermeture) — jamais un second chemin à côté de la liste.
    var imagerTile: EmojiReactionPicker.ExtraTile? {
        guard Self.showsImagerTile(for: menuContext, hasExportHandler: onExportImage != nil) else { return nil }
        return EmojiReactionPicker.ExtraTile(
            symbol: FullscreenChromeSymbol.imager,
            accessibilityLabel: MessageCardExportMenu.imageLabel,
            accessibilityIdentifier: "message.overlay.imager",
            action: { handlePrimaryAction(.exportImage) }
        )
    }

    func handlePrimaryAction(_ action: PrimaryAction) {
        guard isVisible else { return }
        switch action {
        case .reply:
            onReply?()
        case .retry:
            onRetry?()
        case .openLink, .copyLink, .openInMaps, .copyAddress, .viewResults:
            performKindAction(action)
        case .edit:
            onEdit?()
        case .translate:
            if menuContext.translatesOnDevice && !menuContext.canTranslate {
                onTranslateOnDevice?()
            } else {
                onShowTranslate?()
            }
        case .copy:
            onCopy?()
        case .saveMedia:
            onSaveMedia?()
        case .keepInKernel:
            onKeepInKernel?()
        case .compose:
            onCompose?()
        case .postIt:
            onPostIt?()
        case .select:
            onSelect?()
        case .more:
            onShowMore?()
        case .deleteMessage:
            onDelete?()
        case .callDetail:
            onShowCallDetail?()
        case .addSticker:
            ReceivedStickerLedger.shared.addSticker(of: message)
        case .favoriteSticker, .unfavoriteSticker:
            HapticFeedback.light()
            MessageStickerFavorite.toggle(for: message.sticker)
        case .exportImage, .exportQuick:
            onExportImage?(action == .exportQuick)
        case .wholeMessage, .replyToPiece, .deletePiece, .forwardPiece:
            return
        }
        dismiss()
    }

    /// Les actions du TYPE (#11214) : la cible se relit sur le message, et la
    /// copie passe par la loi de sortie, comme « Copier ».
    private func performKindAction(_ action: PrimaryAction) {
        let place = message.location
        switch action {
        case .openLink:
            if let link = MessageKindTarget.openableLink(of: message) { openURL(link) }
        case .copyLink:
            if let link = MessageKindTarget.firstRawLink(in: message.content),
               MessageExitTransport.copy(link, of: message) { HapticFeedback.success() }
        case .openInMaps:
            if let url = place.flatMap({ MessageKindTarget.mapsURL(for: $0) }) { openURL(url) }
        case .copyAddress:
            if let place, MessageExitTransport.copy(MessageKindTarget.address(of: place), of: message) { HapticFeedback.success() }
        case .viewResults:
            ConversationPollStores.shared.store(for: message.conversationId).openResults(message.id)
        default:
            return
        }
    }
}
