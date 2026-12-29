import Foundation
import MeeshySDK

/// Ce que libsignal chiffre : pas le texte nu, une structure versionnée (spec
/// § 4.2). Tout ce qui part À CÔTÉ du corps et qui dit quelque chose du
/// contenu — la langue détectée, le message cité — voyage DEDANS, jamais en
/// champ libre du message (#12526). Les champs que cette version ne connaît pas
/// encore (mentions) sont ignorés à la lecture : une version
/// suivante peut les ajouter sans casser celle-ci.
///
/// Le sticker (#23431) voyage DEDANS : `sticker` (une référence `pack`, `emoji`
/// ou `provider`) et, pour un pack, `stickerRevision` — l'empreinte sha256 du
/// manifeste cité, l'ancre du destinataire contre un serveur qui servirait un
/// autre manifeste sous le même `(pack, rev)`. Leur lecture est TOLÉRANTE : un
/// sticker illisible, `user`, d'un genre inconnu ou un pack sans empreinte valide
/// tombe, et le message se lit par son `text` — d'où le décodage écrit à la main,
/// le synthétisé rendant le message ENTIER illisible. Contrat :
/// `packages/shared/types/e2ee-content.ts`, vecteurs `sticker.vectors.json`.
///
/// La carte d'une position en direct (#24660) voyage DEDANS de même : `liveLocation` (`E2EELiveLocationCard`), lue
/// tolérante, écrite seulement si elle tient son contrat et accompagnée de son `text` de repli. Vecteurs
/// `live-location-card.vectors.json`.
///
/// La cible d'une réponse à une story ou à une humeur (#26120) voyage DEDANS : `storyReplyTo`. Lue tolérante : un
/// client antérieur l'ignore, et une valeur d'un autre type tombe sans emporter le `text`.
///
/// L'origine du texte (D8, #22890) voyage DEDANS : `origin`. C'est le seul endroit où une conversation chiffrée de
/// bout en bout porte une origine : l'envoi libsignal n'en écrit aucune en clair. Lue tolérante : seule une origine que
/// l'auteur peut déclarer se garde ; `forwarded`, une valeur inconnue ou d'un autre type tombe, le `text` reste.
/// L'envoi refuse d'en écrire une autre (`originOutsideContract`). Vecteurs `content.vectors.json`
/// (`suggested-reply`, `origin-unknown`, `origin-of-another-type`).
///
/// Les pièces jointes (#10789) et le lieu fixe (#12526) aussi : `attachments`, `location`. Le contenu reste en
/// VERSION 1, parce qu'un appareil déjà publié acquitte puis perd une version qu'il ne lit pas (#13048). Le `text`
/// ÉCRIT est alors un repli qui dit à un lecteur antérieur ce qu'il ne montre pas (`fallbackText`), et le texte de
/// l'auteur voyage sous `caption`. En mémoire, `text` est TOUJOURS ce qui s'affiche. Vecteurs
/// `attachments.vectors.json` et `location.vectors.json`.
public struct E2EEContent: Codable, Equatable, Sendable {
    public static let currentVersion = 1

    public let v: Int
    /// Le texte à AFFICHER : ce que l'auteur a écrit, ou le repli quand un contenu n'a pas pu se lire en entier.
    public let text: String?
    /// Ce qu'un lecteur antérieur affiche d'un message à pièces ou à lieu ; `nil` pour tout autre contenu.
    public let fallbackText: String?
    public let language: String?
    public let replyTo: String?
    /// La conversation et l'identifiant client du message, DANS le chiffré :
    /// libsignal lie le chiffré à son expéditeur, pas au message ni à la
    /// conversation que le serveur lui associe. Sans eux, un serveur compromis
    /// pourrait ranger un message de Bob dans une autre conversation avec lui.
    public let conversationId: String?
    public let clientMessageId: String?
    /// L'instant de composition, en millisecondes depuis 1970.
    public let sentAt: Int64
    /// L'auteur, DANS le chiffré, posé par le scelleur (#12976) : libsignal
    /// authentifie la clé de l'expéditeur, pas le nom que le serveur lui donne.
    /// Sans lui, un serveur réétiquetait la copie qu'un de mes appareils m'envoie
    /// comme venant de mon contact. Absent chez un client plus ancien.
    public let authorUserId: String?
    public let authorDeviceId: UInt32?
    /// La référence du sticker, scellée : le type extérieur du message ne change pas.
    public let sticker: StickerReference?
    /// L'empreinte du manifeste de la version citée, pour un sticker `pack` seulement.
    public let stickerRevision: String?
    /// La carte d'un partage de position en direct, scellée ; jamais une coordonnée.
    public let liveLocation: E2EELiveLocationCard?
    /// La story ou l'humeur à laquelle ce message répond (vecteur `story-reply`).
    public let storyReplyTo: String?
    /// L'origine du texte, déclarée par l'auteur (vecteur `suggested-reply`).
    public let origin: ContentOrigin?
    /// Les pièces jointes chiffrées sur l'appareil (#10789) : leur pointeur,
    /// clé et condensat compris. Absent d'un contenu sans pièce.
    public let attachments: [E2EEAttachmentPointer]?
    /// Le lieu fixe, scellé (#12526).
    public let location: E2EESealedPlace?

    public init(
        text: String?,
        language: String?,
        replyTo: String?,
        conversationId: String?,
        clientMessageId: String?,
        sentAt: Date,
        authorUserId: String? = nil,
        authorDeviceId: UInt32? = nil,
        sticker: StickerReference? = nil,
        stickerRevision: String? = nil,
        liveLocation: E2EELiveLocationCard? = nil,
        storyReplyTo: String? = nil,
        origin: ContentOrigin? = nil,
        attachments: [E2EEAttachmentPointer]? = nil,
        location: E2EESealedPlace? = nil,
        fallbackText: String? = nil
    ) {
        self.v = Self.currentVersion
        self.attachments = attachments.flatMap { $0.isEmpty ? nil : $0 }
        self.location = location
        self.fallbackText = self.attachments == nil && location == nil ? nil : fallbackText
        self.text = text
        self.language = language
        self.replyTo = replyTo
        self.conversationId = conversationId
        self.clientMessageId = clientMessageId
        self.sentAt = Int64((sentAt.timeIntervalSince1970 * 1000).rounded())
        self.authorUserId = authorUserId
        self.authorDeviceId = authorDeviceId
        let sealed = Self.sealed(sticker, revision: stickerRevision)
        self.sticker = sealed.sticker
        self.stickerRevision = sealed.revision
        self.liveLocation = liveLocation
        self.storyReplyTo = storyReplyTo
        self.origin = origin
    }

    private init(copying content: E2EEContent, authorUserId: String, authorDeviceId: UInt32) {
        self.v = content.v
        self.text = content.text
        self.language = content.language
        self.replyTo = content.replyTo
        self.conversationId = content.conversationId
        self.clientMessageId = content.clientMessageId
        self.sentAt = content.sentAt
        self.authorUserId = authorUserId
        self.authorDeviceId = authorDeviceId
        self.sticker = content.sticker
        self.stickerRevision = content.stickerRevision
        self.liveLocation = content.liveLocation
        self.storyReplyTo = content.storyReplyTo
        self.origin = content.origin
        self.attachments = content.attachments
        self.location = content.location
        self.fallbackText = content.fallbackText
    }

    /// Le même contenu, signé de son auteur avant d'être chiffré.
    public func authored(by userId: String, deviceId: UInt32) -> E2EEContent {
        E2EEContent(copying: self, authorUserId: userId, authorDeviceId: deviceId)
    }

    /// L'auteur porté dans le chiffré est-il l'expéditeur annoncé ? Un contenu
    /// sans auteur (client plus ancien) n'en dit rien.
    public func isAuthored(by userId: String, deviceId: UInt32) -> Bool {
        guard let authorUserId, let authorDeviceId else { return authorUserId == nil && authorDeviceId == nil }
        return authorUserId == userId && authorDeviceId == deviceId
    }

    /// Le serveur range-t-il ce contenu dans la conversation pour laquelle il a été écrit ? Un contenu
    /// qui ne la nomme pas ne se range nulle part.
    public func belongs(to conversationId: String) -> Bool {
        self.conversationId == conversationId
    }

    /// JSON canonique : clés triées, aucun champ absent écrit. C'est le chemin de l'ENVOI : un sticker scellé ou une
    /// carte de position en direct y exigent leur `text` de repli, sans quoi un lecteur antérieur, qui les ignore,
    /// n'afficherait qu'une bulle vide (#9223), et des pièces ou un lieu leur `fallbackText`. Une carte, un lieu ou une
    /// origine qu'un lecteur ferait tomber n'est jamais écrit.
    public func encoded() throws -> Data {
        if let origin, origin.declarable == nil {
            throw E2EEContentError.originOutsideContract
        }
        let blank = (text ?? "").trimmingCharacters(in: Self.fallbackBlank).isEmpty
        if sticker != nil, blank {
            throw E2EEContentError.stickerWithoutFallbackText
        }
        if let liveLocation {
            guard liveLocation.fits(sentAt: sentAt) else { throw E2EEContentError.liveLocationOutsideContract }
            guard !blank else { throw E2EEContentError.liveLocationWithoutFallbackText }
        }
        if attachments != nil || location != nil {
            guard location?.fits ?? true else { throw E2EEContentError.placeOutsideContract }
            guard !(fallbackText ?? "").trimmingCharacters(in: Self.fallbackBlank).isEmpty else {
                throw E2EEContentError.piecesWithoutFallbackText
            }
        }
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        return try encoder.encode(self)
    }

    /// Refuse une version que cet appareil ne sait pas lire : un message d'une
    /// version future ne s'affiche jamais à moitié. La version se lit AVANT
    /// toute autre clé (contrat #18940, verdict `future-version`) : une version
    /// future se reconnaît quelle que soit sa forme, pour être GARDÉE et relue
    /// après la mise à jour (IOS-04) ; une version absente, non entière ou
    /// antérieure à la première rend le contenu illisible. La forme se juge
    /// avant la version : un clair mal formé est illisible, quelle que soit la
    /// version qu'il annonce (`E2EEPlaintextForm`).
    public static func decoded(from data: Data) throws -> E2EEContent {
        try E2EEPlaintextForm.validate(data)
        let version = try JSONDecoder().decode(VersionProbe.self, from: data).v
        guard version == currentVersion else {
            throw version > currentVersion ? E2EEContentError.unsupportedVersion(version) : E2EEContentError.invalidVersion(version)
        }
        return try JSONDecoder().decode(E2EEContent.self, from: data)
    }

    private struct VersionProbe: Decodable {
        let v: Int
    }

    // MARK: - Le sticker scellé (#23431)

    /// Le blanc de `String.prototype.trim` (contrat TS) : les espaces et fins de ligne, plus U+FEFF.
    static let fallbackBlank = CharacterSet.whitespacesAndNewlines.union(CharacterSet(charactersIn: "\u{FEFF}"))

    /// L'empreinte d'un manifeste : 64 chiffres hexadécimaux MINUSCULES.
    public static func isStickerRevision(_ revision: String) -> Bool {
        revision.utf8.count == 64 && revision.utf8.allSatisfy { (0x30...0x39).contains($0) || (0x61...0x66).contains($0) }
    }

    /// Ce qui voyage scellé : `pack` avec une empreinte valide, `emoji`, `provider` ; jamais `user` (#10789),
    /// jamais une empreinte hors d'un pack. Ce qui ne l'est pas tombe, la paire entière pour un pack.
    static func sealed(_ sticker: StickerReference?, revision: String?) -> (sticker: StickerReference?, revision: String?) {
        switch sticker {
        case .pack?:
            guard let revision, isStickerRevision(revision) else { return (nil, nil) }
            return (sticker, revision)
        case .emoji?, .provider?:
            return (sticker, nil)
        case .user?, nil:
            return (nil, nil)
        }
    }

    /// Le sticker peut-il partir scellé tel qu'il est ? Le scelleur le demande AVANT d'écrire : un sticker que
    /// la lecture ferait tomber ne part pas en silence sous son seul texte.
    public static func isSealable(_ sticker: StickerReference, revision: String?) -> Bool {
        let kept = sealed(sticker, revision: revision)
        return kept.sticker == sticker && kept.revision == revision
    }

    /// L'origine telle qu'un lecteur du contrat la garde (`parseDeclaredOrigin`) : déclarable par l'auteur, ou rien.
    static func declaredOrigin(_ raw: String?) -> ContentOrigin? {
        ContentOrigin(wire: raw)?.declarable
    }

    private enum CodingKeys: String, CodingKey {
        case v, text, language, replyTo, conversationId, clientMessageId, sentAt, authorUserId, authorDeviceId
        case sticker, stickerRevision, liveLocation, storyReplyTo, origin, attachments, location, caption
    }

    public init(from decoder: any Decoder) throws {
        let fields = try decoder.container(keyedBy: CodingKeys.self)
        self.v = try fields.decode(Int.self, forKey: .v)
        let written = try fields.decodeIfPresent(String.self, forKey: .text)
        self.language = try fields.decodeIfPresent(String.self, forKey: .language)
        self.replyTo = try fields.decodeIfPresent(String.self, forKey: .replyTo)
        self.conversationId = try fields.decodeIfPresent(String.self, forKey: .conversationId)
        self.clientMessageId = try fields.decodeIfPresent(String.self, forKey: .clientMessageId)
        self.sentAt = try fields.decode(Int64.self, forKey: .sentAt)
        self.authorUserId = try fields.decodeIfPresent(String.self, forKey: .authorUserId)
        self.authorDeviceId = try fields.decodeIfPresent(UInt32.self, forKey: .authorDeviceId)
        let stickerValue: StickerJSONValue? = try? fields.decodeIfPresent(StickerJSONValue.self, forKey: .sticker)
        let revisionValue: StickerJSONValue? = try? fields.decodeIfPresent(StickerJSONValue.self, forKey: .stickerRevision)
        let revision: String? = if case .string(let text)? = revisionValue { text } else { nil }
        let sealed = Self.sealed(stickerValue.flatMap(StickerReference.read), revision: revision)
        self.sticker = sealed.sticker
        self.stickerRevision = sealed.revision
        let sentAt = try fields.decode(Int64.self, forKey: .sentAt)
        let card = try? fields.decodeIfPresent(E2EELiveLocationCard.self, forKey: .liveLocation)
        self.liveLocation = card.flatMap { $0.fits(sentAt: sentAt) ? $0 : nil }
        self.storyReplyTo = try? fields.decodeIfPresent(String.self, forKey: .storyReplyTo)
        let declared = try? fields.decodeIfPresent(String.self, forKey: .origin)
        self.origin = Self.declaredOrigin(declared)
        let pointers = (try? fields.decodeIfPresent([E2EEAttachmentPointer].self, forKey: .attachments)) ?? []
        let place = try? fields.decodeIfPresent(E2EESealedPlace.self, forKey: .location)
        let sealedPlace = place.flatMap { $0.fits ? $0 : nil }
        self.attachments = pointers.isEmpty ? nil : pointers
        self.location = sealedPlace
        let carriesPieces = !pointers.isEmpty || sealedPlace != nil
        self.text = carriesPieces ? (try? fields.decodeIfPresent(String.self, forKey: .caption)) : written
        self.fallbackText = carriesPieces ? written : nil
    }

    /// N'a rien à refuser : c'est aussi l'encodeur du COFFRE des clairs reçus (`E2EEPlaintextRecords`), et un
    /// contenu qu'un pair a scellé sans texte de repli doit s'y ranger, jamais rester en suspens puis se perdre.
    /// L'exigence du repli vit dans `encoded()`, le chemin de l'envoi.
    public func encode(to encoder: any Encoder) throws {
        var fields = encoder.container(keyedBy: CodingKeys.self)
        try fields.encode(v, forKey: .v)
        let carriesPieces = attachments != nil || location != nil
        try fields.encodeIfPresent(carriesPieces ? fallbackText : text, forKey: .text)
        try fields.encodeIfPresent(carriesPieces ? text : nil, forKey: .caption)
        try fields.encodeIfPresent(language, forKey: .language)
        try fields.encodeIfPresent(replyTo, forKey: .replyTo)
        try fields.encodeIfPresent(conversationId, forKey: .conversationId)
        try fields.encodeIfPresent(clientMessageId, forKey: .clientMessageId)
        try fields.encode(sentAt, forKey: .sentAt)
        try fields.encodeIfPresent(authorUserId, forKey: .authorUserId)
        try fields.encodeIfPresent(authorDeviceId, forKey: .authorDeviceId)
        try fields.encodeIfPresent(sticker, forKey: .sticker)
        try fields.encodeIfPresent(stickerRevision, forKey: .stickerRevision)
        try fields.encodeIfPresent(liveLocation, forKey: .liveLocation)
        try fields.encodeIfPresent(storyReplyTo, forKey: .storyReplyTo)
        try fields.encodeIfPresent(origin?.declarable?.rawValue, forKey: .origin)
        try fields.encodeIfPresent(attachments, forKey: .attachments)
        try fields.encodeIfPresent(location, forKey: .location)
    }
}

public enum E2EEContentError: Error, Equatable {
    /// Une version FUTURE : un appareil à jour la lira.
    case unsupportedVersion(Int)
    /// Une version qui n'a jamais existé (zéro, négative) : illisible.
    case invalidVersion(Int)
    /// Le serveur présente ce chiffré dans une autre conversation que la sienne.
    case misattributed
    /// Le serveur présente ce chiffré sous un autre expéditeur que son auteur.
    case misattributedAuthor
    /// Un sticker scellé sans `text` de repli : refusé à l'ENVOI seulement, jamais à la réception.
    case stickerWithoutFallbackText
    /// Une carte de position en direct sans `text` de repli : refusée à l'ENVOI seulement.
    case liveLocationWithoutFallbackText
    /// Une carte qu'un lecteur ferait tomber (identifiant, durée, fin qui ne tient pas sa durée) : jamais écrite.
    case liveLocationOutsideContract
    /// Des pièces jointes ou un lieu sans texte de repli : refusés à l'ENVOI seulement.
    case piecesWithoutFallbackText
    /// Un lieu qu'un lecteur ferait tomber (coordonnées hors bornes, texte trop long) : jamais écrit.
    case placeOutsideContract
    /// Une origine que l'auteur ne peut pas déclarer (`forwarded`) : jamais écrite, seule la passerelle la pose.
    case originOutsideContract
}

extension E2EEContentError {
    /// La version future qu'annonce ce refus, s'il en annonce une.
    var futureVersion: Int? {
        guard case .unsupportedVersion(let version) = self else { return nil }
        return version
    }
}
