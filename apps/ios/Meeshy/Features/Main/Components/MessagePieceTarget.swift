import Foundation
import CoreGraphics
import MeeshySDK
import MeeshyUI

// MARK: - La pièce qu'un geste vise dans un message (milestone « Chaque pièce d'un message se vise seule »)

/// **Ce qu'un geste sur une PIÈCE désigne, et ce qu'il a le droit d'atteindre.**
///
/// Un message porte souvent plusieurs pièces. Jusqu'ici, toute action de menu
/// partait du MESSAGE et se rabattait sur sa première pièce quand il fallait en
/// nommer une : « Supprimer le média » effaçait `attachments.first`, quelle que
/// soit la photo que l'utilisateur avait en tête (#9906). La règle vit ici,
/// pure, pour que chaque surface — la feuille « Plus… », l'aperçu d'appui long,
/// le plein écran — pose la MÊME question à la MÊME fonction.
nonisolated enum MessagePieceTarget {

    /// **La pièce que « Supprimer le média » efface — jamais une voisine.**
    ///
    /// - une pièce VISÉE l'est si elle appartient bien au message ;
    /// - sans visée, un message qui ne porte qu'UNE pièce (hors lieu) la
    ///   désigne sans ambiguïté ;
    /// - sans visée, un LOT ne désigne rien : effacer la première serait
    ///   effacer une pièce que personne n'a choisie.
    static func deletableMedia(in message: Message, targeted attachmentId: String?) -> String? {
        let pieces = message.attachments.filter { $0.type != .location }
        if let attachmentId {
            return pieces.first { $0.id == attachmentId }?.id
        }
        return pieces.count == 1 ? pieces[0].id : nil
    }

    // MARK: - L'aperçu d'UNE pièce (#9907)

    /// Les pièces que l'aperçu fait défiler, dans l'ordre où le message les
    /// porte : photos, vidéos, documents et sons. Un lieu et une carte de visite
    /// n'en sont pas : ils ne s'enregistrent pas.
    static func pieces(of message: Message) -> [MessageAttachment] {
        message.attachments.filter { $0.type != .location && !$0.isContactCard }
    }

    /// Une photo ou une vidéo, dessinée en tuile dans la bulle : elle seule y
    /// porte une pastille de réaction.
    static func isTile(_ piece: MessageAttachment) -> Bool {
        piece.type == .image || piece.type == .video
    }

    /// Le message porte plusieurs pièces : l'appui long en vise une. Seule, elle
    /// laisse la pression au message entier.
    static func hasSeveralPieces(_ message: Message) -> Bool {
        pieces(of: message).count > 1
    }

    /// La pièce visée, si elle appartient bien à CE message. `nil` ⇒ l'appui
    /// long vise le message entier, et l'aperçu reste celui du message.
    ///
    /// **Fail-closed sur le MESSAGE** : un message protégé n'ouvre jamais
    /// l'aperçu d'une pièce, même quand la pièce ne porte aucun drapeau (cache
    /// ancien, envoi optimiste). L'appui long retombe sur l'aperçu du message,
    /// qui rend sa forme protégée (`OverlayPreviewProtection`).
    static func piece(_ attachmentId: String?, in message: Message) -> MessageAttachment? {
        guard let attachmentId, !messageIsProtected(message) else { return nil }
        return pieces(of: message).first { $0.id == attachmentId }
    }

    /// **Le message retient-il son contenu ?** Le prédicat de l'appui long
    /// existant (`OverlayPreviewProtection.form` : vue unique, flou du message
    /// ou d'une pièce), le chiffrement, et la loi de sortie (flamme, flamme
    /// après lecture) — un contenu qui ne peut pas sortir ne se montre pas en
    /// clair, pièce par pièce, dans un aperçu qui offrirait de l'enregistrer.
    static func messageIsProtected(_ message: Message) -> Bool {
        OverlayPreviewProtection.form(for: message) != .clear
            || message.isEncrypted
            || message.attachments.contains { $0.isEncrypted }
            || !message.exitOffer.offers(.save)
    }

    /// Le rang (à partir de 0) de la pièce parmi celles du message.
    static func index(of attachmentId: String, in message: Message) -> Int? {
        pieces(of: message).firstIndex { $0.id == attachmentId }
    }

    /// L'indicateur visible : « 3/7 ».
    static func position(index: Int, count: Int) -> String {
        "\(index + 1)/\(max(count, index + 1))"
    }

    /// **La pièce se montre-t-elle en clair dans l'aperçu ?** Non dès qu'elle,
    /// ou son message, est à vue unique, floutée ou chiffrée : l'appui long ne
    /// dévoile pas ce que le fil retient (#8009), et ne l'enregistre pas.
    static func isProtected(_ piece: MessageAttachment, in message: Message) -> Bool {
        ComposableAttachment.isProtected(piece) || messageIsProtected(message)
    }

    /// **La taille d'une pièce dans la scène de l'aperçu, à son RATIO.**
    ///
    /// La plus grande taille qui tient dans `bounds` sans changer le rapport
    /// largeur/hauteur : jamais étirée, jamais rognée. Un ratio inconnu (≤ 0)
    /// vaut un carré.
    static func fittedSize(ratio: CGFloat, in bounds: CGSize) -> CGSize {
        guard bounds.width > 0, bounds.height > 0 else { return .zero }
        let safeRatio = ratio > 0 ? ratio : 1
        let widthBound = CGSize(width: bounds.width, height: bounds.width / safeRatio)
        guard widthBound.height > bounds.height else { return widthBound }
        return CGSize(width: bounds.height * safeRatio, height: bounds.height)
    }

    /// **L'ancre d'une réponse à UNE pièce** (#9908) — ce que l'envoi transmet
    /// sous `attachmentReplyTo`. Elle n'existe que si la citation en attente
    /// NOMME encore la pièce choisie : un autre geste de réponse (glisser,
    /// « Répondre » du message) remplace la citation, et l'ancre tombe d'elle-même.
    static func replyAnchor(pending: ReplyReference?, pieceId: String?) -> QuotedAttachmentSend? {
        guard let pieceId, let pending, !pending.isStoryReply,
              pending.attachmentId == pieceId else { return nil }
        return QuotedAttachmentSend(attachmentId: pieceId)
    }

    /// La pièce suivante (`step = 1`) ou précédente (`-1`), bornée à celles du
    /// message — le geste d'accessibilité « balayer vers le haut / le bas ».
    static func neighbour(of attachmentId: String, step: Int, in message: Message) -> String? {
        let all = pieces(of: message)
        guard let current = all.firstIndex(where: { $0.id == attachmentId }) else { return nil }
        let next = current + step
        guard all.indices.contains(next) else { return nil }
        return all[next].id
    }
}

// MARK: - Le menu de la pièce (#9907, #9908)

/// **Le menu d'une pièce visée** — logique pure, à côté de
/// `MessageActionResolver` dont il partage le vocabulaire (`PrimaryAction`).
enum MessagePieceMenu {

    /// Ce que le menu sait de la pièce visée — des VERDICTS, jamais des
    /// drapeaux bruts à recombiner.
    struct Context: Equatable {
        /// `MessagePieceTarget.isProtected` : vue unique, flou, chiffrement.
        let isProtected: Bool
        /// La loi de sortie du message porteur (`Message.exitOffer`).
        let exits: MessageExitOffer
        /// L'utilisateur a-t-il le droit de supprimer sur la passerelle
        /// (`MessageMenuContext.canDeleteOnServer`) — jamais « pour moi ».
        let canDelete: Bool
        /// Le verdict `forward` de la loi partagée (E2EE, avis, envoi raté).
        var canForward: Bool = true
        /// Le verdict `canReply` de la loi : conversation fermée, lecteur sans
        /// le droit d'écrire (mineur dans Global, invité muet, annonce) ⇒ la
        /// pièce ne se cite pas non plus.
        var canReply: Bool = true
        /// Le verdict `canReact` de la loi : sans lui, ni bande d'emojis ni
        /// réaction sur la pièce affichée.
        var canReact: Bool = true
        /// Le Kernel est disponible (`MessageMenuContext.offersKernel`).
        var offersKernel: Bool = false
    }

    /// **La bande de réactions de l'aperçu d'une pièce** suit le même verdict
    /// que celle du message : disparu, conversation fermée, non-membre ou avis
    /// système n'ont rien à réagir. Une pièce protégée ne se réagit jamais.
    static func offersReaction(_ ctx: Context) -> Bool {
        ctx.canReact && !ctx.isProtected
    }

    /// Répondre, enregistrer, supprimer : chacun atteint la pièce AFFICHÉE.
    ///
    /// - la citation suit le droit d'écrire du lecteur (`canReply`), comme le
    ///   menu du message ; la pièce, comme lui, ne s'épingle pas (pas d'entrée) ;
    /// - une pièce protégée ne se cite ni ne s'enregistre : sa forme se montre,
    ///   jamais son contenu ;
    /// - l'enregistrement suit la loi de sortie du message (#9573) ;
    /// - la suppression suit le droit de l'utilisateur, protégée ou non ;
    /// - « Tout le message » ferme toujours la liste : l'aperçu d'une pièce ne
    ///   retire jamais l'accès au message entier.
    /// - « Envoyer » ouvre l'écran de partage sur CETTE pièce (V2) : la
    ///   passerelle ne recopie que la pièce choisie (`forwardedAttachmentIds`,
    ///   #9914) — jamais une pièce protégée. Quand la loi refuse le transfert
    ///   mais laisse sortir la pièce, l'écran s'ouvre sans destinataire Meeshy :
    ///   « Partager » y vit (#25346).
    static func actions(_ ctx: Context) -> [PrimaryAction] {
        let saves = ctx.exits.offers(.save)
        let sends = (ctx.canForward && ctx.exits.offers(.forward)) || ctx.exits.offers(.share)
        let offers = MediaPieceActionLaw.Offers(
            reply: ctx.canReply, forward: sends,
            save: saves, keepInKernel: saves && ctx.offersKernel)
        var out = MediaPieceActionLaw.actions(offers, isProtected: ctx.isProtected).compactMap(\.pieceMenuAction)
        if ctx.canDelete { out.append(.deletePiece) }
        out.append(.wholeMessage)
        return out
    }
}

// MARK: - Les actions d'UN média, sur toutes les surfaces (#25188)

/// **Un acte sur un média, quelle que soit la surface qui l'offre** — le menu
/// d'une pièce de la bulle, le rail du plein écran (image, vidéo, vocal), donc
/// aussi la galerie ouverte depuis l'onglet Médias. Chaque cas se nomme par le
/// verbe du vocabulaire unique des messages : « Créer avec ce média » et
/// « Post it » ouvraient le même atelier sous deux noms.
enum MediaPieceAction: CaseIterable, Hashable {
    case react, reply, forward, imager, save, keepInKernel, postIt

    /// `nil` pour Réagir : il ouvre la bande d'émojis, que le menu du message
    /// porte au-dessus de sa liste et non comme une entrée.
    var verb: MessageActionVerb? {
        switch self {
        case .react: return nil
        case .reply: return .reply
        case .forward: return .forward
        case .imager: return .imager
        case .save: return .saveMedia
        case .keepInKernel: return .keepInKernel
        case .postIt: return .postIt
        }
    }

    var label: String {
        verb?.label ?? String(localized: "media.react.title", defaultValue: "Réagir", bundle: .main)
    }

    var symbol: String { verb?.symbol ?? FullscreenChromeSymbol.react }

    /// L'entrée du menu d'une pièce de la bulle, quand il porte cet acte.
    var pieceMenuAction: PrimaryAction? {
        switch self {
        case .reply: return .replyToPiece
        case .forward: return .forwardPiece
        case .save: return .saveMedia
        case .keepInKernel: return .keepInKernel
        case .react, .imager, .postIt: return nil
        }
    }

    init?(pieceMenuAction: PrimaryAction) {
        guard let action = Self.allCases.first(where: { $0.pieceMenuAction == pieceMenuAction }) else { return nil }
        self = action
    }
}

/// **La loi des actions d'un média** : ce qui s'offre, dans quel ordre. Chaque
/// surface résout ses verdicts (loi de sortie, porteur connu, rappel câblé) ;
/// la loi les ORDONNE et retire tout d'une pièce protégée. Une action fermée
/// est absente, jamais grisée.
enum MediaPieceActionLaw {

    struct Offers: Equatable {
        var react = false
        var reply = false
        var forward = false
        var imager = false
        var save = false
        var keepInKernel = false
        var postIt = false

        func offers(_ action: MediaPieceAction) -> Bool {
            switch action {
            case .react: return react
            case .reply: return reply
            case .forward: return forward
            case .imager: return imager
            case .save: return save
            case .keepInKernel: return keepInKernel
            case .postIt: return postIt
            }
        }
    }

    /// Réagir et Répondre d'abord (on parle du média sans le quitter), puis ce
    /// qui l'EMPORTE — Envoyer, Imager, Enregistrer, Kernel —, et « Post it »,
    /// qui ouvre l'atelier, en dernier : l'ordre du menu du message.
    static func actions(_ offers: Offers, isProtected: Bool) -> [MediaPieceAction] {
        guard !isProtected else { return [] }
        return MediaPieceAction.allCases.filter(offers.offers)
    }
}

extension MessagePieceMenu.Context {
    /// Le menu d'une pièce lit les verdicts de la fabrique du message
    /// (#11214) : la suppression serveur, jamais « pour moi », et le transfert.
    init(isProtected: Bool, menu: MessageMenuContext) {
        self.init(
            isProtected: isProtected, exits: menu.exits, canDelete: menu.canDeleteOnServer,
            canForward: menu.canForward, canReply: menu.canReply, canReact: menu.canReact,
            offersKernel: menu.offersKernel)
    }
}
