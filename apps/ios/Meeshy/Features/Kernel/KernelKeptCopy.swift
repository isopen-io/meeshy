import Foundation
import MeeshySDK

/// Les mots des messages gardés (#26055).
enum KernelKeptCopy {
    static var folder: String { String(localized: "kernel.kept.folder", defaultValue: "Conversations") }
    static var unknownAuthor: String { String(localized: "kernel.kept.author.unknown", defaultValue: "Auteur inconnu") }
    static var guest: String { String(localized: "kernel.kept.author.guest", defaultValue: "Invité") }

    // MARK: Garder

    static func goesTo(_ shape: KernelKeptParcel.Shape) -> String {
        switch shape {
        case .text: String(localized: "kernel.kept.goes.text", defaultValue: "Le message entier se range dans Conversations.")
        case .photo: String(localized: "kernel.kept.goes.photo", defaultValue: "Le message et sa photo se rangent ensemble dans Conversations.")
        case .video: String(localized: "kernel.kept.goes.video", defaultValue: "Le message et sa vidéo se rangent ensemble dans Conversations.")
        case .voice: String(localized: "kernel.kept.goes.voice", defaultValue: "Le vocal et sa transcription se rangent ensemble dans Conversations.")
        case .file: String(localized: "kernel.kept.goes.file", defaultValue: "Le message et son fichier se rangent ensemble dans Conversations.")
        case .several(let count): String(localized: "kernel.kept.goes.several", defaultValue: "Le message et ses fichiers (\(count)) se rangent ensemble dans Conversations.")
        }
    }

    /// La pièce d'un message, quand le message ne part pas avec elle (#26551).
    static var pieceOnly: String { String(localized: "kernel.kept.goes.pieceOnly", defaultValue: "Seulement la pièce, pas le message.") }

    /// Sous les interrupteurs des genres à part : quand un ajout y entre, et ce que Meeshy en sait alors.
    static var apartNotice: String {
        String(localized: "kernel.kept.apartNotice",
               defaultValue: "Ce que tu ajoutes ensuite rejoint son dossier quand tu l'ouvres. Meeshy sait alors combien ce dossier en contient, jamais lesquels.")
    }

    static var apartNotEmptied: String {
        String(localized: "kernel.kept.apartNotEmptied",
               defaultValue: "Des éléments de ce dossier ne s'ouvrent pas. Enlève-les d'abord, ou garde ce code.")
    }

    static var opensWithKernelCode: String {
        String(localized: "kernel.kept.opensWithKernelCode",
               defaultValue: "Gardés dans un message, photos et fichiers s'ouvrent avec le code du Kernel.")
    }

    /// Ce qui se garde est un message, ou le lien d'une publication ou d'une communauté (#26059) : chaque phrase le nomme.
    static func kept(_ subject: KernelKeptParcel.Subject) -> String { subject == .message ? kept : KernelBookmarkCopy.kept }
    static func notKept(_ subject: KernelKeptParcel.Subject) -> String {
        switch subject {
        case .message: notKept
        case .publication: KernelBookmarkCopy.notKept
        case .community: KernelBookmarkCopy.communityNotKept
        }
    }
    static func maybeKept(_ subject: KernelKeptParcel.Subject) -> String { subject == .message ? maybeKept : KernelBookmarkCopy.maybeKept }
    static func inProgress(_ subject: KernelKeptParcel.Subject) -> String { subject == .message ? inProgress : KernelBookmarkCopy.inProgress }
    static func unconfirmed(_ subject: KernelKeptParcel.Subject) -> String { subject == .message ? unconfirmed : KernelBookmarkCopy.unconfirmed }

    static var kept: String { String(localized: "kernel.kept.done", defaultValue: "Message gardé dans le Kernel") }
    static var alreadyKept: String { String(localized: "kernel.kept.already", defaultValue: "Déjà dans ton Kernel") }
    static var tooLarge: String { String(localized: "kernel.kept.tooLarge", defaultValue: "Ce message est trop volumineux pour le Kernel.") }

    static var notKept: String { String(localized: "kernel.kept.notKept", defaultValue: "Message non gardé. Recommence depuis la conversation.") }
    /// La réponse s'est perdue, le brouillon est encore là : il repart sans se doubler.
    static var maybeKept: String {
        String(localized: "kernel.kept.maybeKept", defaultValue: "Ce message est peut-être déjà gardé. Réessaie : il ne sera pas gardé deux fois.")
    }
    static var inProgress: String { String(localized: "kernel.kept.inProgress", defaultValue: "Ce message est en train d'être gardé.") }
    /// La passerelle n'a pas répondu : ne jamais affirmer que rien n'est gardé.
    static var unconfirmed: String {
        String(localized: "kernel.kept.unconfirmed", defaultValue: "Impossible de vérifier si le message est gardé. Regarde dans ton Kernel.")
    }

    static func refusal(_ refusal: KernelKeptRefusal) -> String {
        switch refusal {
        case .gone: String(localized: "kernel.kept.refusal.gone", defaultValue: "Ce message n'est plus disponible.")
        case .protected: String(localized: "kernel.kept.refusal.protected", defaultValue: "Ce message disparaît ou se masque : il ne se garde pas.")
        case .livePlace: String(localized: "kernel.kept.refusal.livePlace", defaultValue: "Une position en direct ne se garde pas.")
        case .notAPerson: String(localized: "kernel.kept.refusal.notAPerson", defaultValue: "Seuls les messages écrits par quelqu'un se gardent.")
        case .notSent: String(localized: "kernel.kept.refusal.notSent", defaultValue: "Attends que ce message soit envoyé pour le garder.")
        case .undecrypted: String(localized: "kernel.kept.refusal.undecrypted", defaultValue: "Ce message n'est pas encore lisible sur ce téléphone.")
        case .unknownType: String(localized: "kernel.kept.refusal.unknownType", defaultValue: "Mets Meeshy à jour pour garder ce message.")
        }
    }

    // MARK: Lister

    /// Une conversation sans nom au moment de la garde (un échange à deux) le dit simplement.
    static func title(of group: KernelKeptGroup) -> String {
        switch group.id {
        case .conversation: group.title ?? String(localized: "kernel.kept.group.untitled", defaultValue: "Conversation")
        case .other: String(localized: "kernel.kept.group.other", defaultValue: "Autres")
        }
    }

    static var empty: String { String(localized: "kernel.kept.empty", defaultValue: "Appuie longuement sur un message pour le garder ici") }
    static var listFailed: String { String(localized: "kernel.kept.list.failed", defaultValue: "Tes messages gardés ne se chargent pas") }
    static var newer: String { String(localized: "kernel.kept.newer", defaultValue: "Mets Meeshy à jour pour le lire") }
    static var unreadable: String { String(localized: "kernel.kept.unreadable", defaultValue: "Message illisible") }
    static var deleteQuestion: String {
        String(localized: "kernel.kept.delete.question", defaultValue: "Enlever ce message du Kernel ? Ta copie sera perdue.")
    }

    /// Ce qu'une ligne dit d'un message sans texte.
    static func kind(_ messageType: String) -> String {
        switch messageType.lowercased() {
        case "image": String(localized: "kernel.kept.kind.image", defaultValue: "Photo")
        case "video": String(localized: "kernel.kept.kind.video", defaultValue: "Vidéo")
        case "audio": MediaKindLabel.voiceMessageTitle()
        case "location": String(localized: "kernel.kept.kind.location", defaultValue: "Lieu")
        case "poll": String(localized: "kernel.kept.kind.poll", defaultValue: "Sondage")
        case "sticker": String(localized: "kernel.kept.kind.sticker", defaultValue: "Sticker")
        case "file": String(localized: "kernel.kept.kind.file", defaultValue: "Fichier")
        default: String(localized: "kernel.kept.kind.text", defaultValue: "Message")
        }
    }

    static func symbol(_ messageType: String) -> String {
        switch messageType.lowercased() {
        case "image": "photo.fill"
        case "video": "video.fill"
        case "audio": "waveform"
        case "location": "mappin.and.ellipse"
        case "poll": "chart.bar.fill"
        case "sticker": "face.smiling"
        case "file": "doc.fill"
        default: "text.bubble.fill"
        }
    }

    // MARK: Lire

    static func keptOn(_ date: String) -> String { String(localized: "kernel.kept.keptOn", defaultValue: "Copie gardée le \(date)") }
    static func sentOn(_ date: String) -> String { String(localized: "kernel.kept.sentOn", defaultValue: "Envoyé le \(date)") }
    static func editedOn(_ date: String) -> String { String(localized: "kernel.kept.editedOn", defaultValue: "Modifié le \(date)") }
    static func forwarded(_ author: String?) -> String {
        guard let author else { return String(localized: "kernel.kept.forwarded", defaultValue: "Message transféré") }
        return String(localized: "kernel.kept.forwarded.from", defaultValue: "Transféré de \(author)")
    }
    static var openFailed: String { String(localized: "kernel.kept.open.failed", defaultValue: "Ce message ne se charge pas") }
    static var quoteWithheld: String { String(localized: "kernel.kept.quote.withheld", defaultValue: "Message cité non gardé") }
    static var repliesToStory: String { String(localized: "kernel.kept.quote.story", defaultValue: "Réponse à une story") }
    static var repliesToMood: String { String(localized: "kernel.kept.quote.mood", defaultValue: "Réponse à une humeur") }
    static var showOriginal: String { String(localized: "kernel.kept.showOriginal", defaultValue: "Voir l'original") }
    static var showTranslation: String { String(localized: "kernel.kept.showTranslation", defaultValue: "Voir la traduction") }
    static var openInMaps: String { String(localized: "kernel.kept.openInMaps", defaultValue: "Ouvrir dans Plans") }
    static var loadSticker: String { String(localized: "kernel.kept.loadSticker", defaultValue: "Afficher l'image") }
    static var myVote: String { String(localized: "kernel.kept.poll.mine", defaultValue: "Ton choix") }
    static var pollClosed: String { String(localized: "kernel.kept.poll.closed", defaultValue: "Sondage terminé") }

    /// La date d'un instant gardé, dans la langue de l'appareil ; le texte tel quel s'il ne se lit pas.
    static func day(_ instant: String) -> String {
        guard let date = WireDate.date(from: instant) else { return instant }
        return date.formatted(date: .abbreviated, time: .shortened)
    }
}
