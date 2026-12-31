import Foundation
import MeeshySDK

nonisolated extension KernelKeptFacts {
    /// Les faits d'un message, lus dans la fiche LOCALE : `messageType` y reste le texte servi, alors que `Message`
    /// replie un type inconnu sur « texte ». Une fiche absente veut dire que le message n'est plus là.
    static func reading(_ record: MessageRecord?, message: Message, hasAccess: Bool, now: Date) -> KernelKeptFacts {
        let isViewOnce = message.holdsViewOnce
        return KernelKeptFacts(
            messageType: record?.messageType ?? message.messageType.rawValue, messageSource: record?.messageSource ?? "",
            isDeleted: record == nil || record?.deletedAt != nil || message.deletedAt != nil,
            hasExpired: message.expiresAt.map { $0 <= now } ?? false, hasAccess: hasAccess,
            isEphemeral: !isViewOnce && message.contentExitLaw.nature != .ordinary, isViewOnce: isViewOnce, isBlurred: message.holdsBlur,
            hasProtectedPiece: message.attachments.contains { $0.declaresViewOnce || $0.declaresBlur },
            hasLivePlace: message.location.map { !$0.isFixed } ?? false,
            isSent: record.map { $0.serverId != nil && ![.draft, .queued, .sending, .failed].contains($0.state) } ?? false,
            // Le fichier d'une pièce chiffrée n'est pas en clair sur l'appareil : garder ses octets garderait du bruit.
            isDecrypted: !EndToEndThreadPlaintexts.awaitsPlaintext(message) && !message.attachments.contains(where: \.isEncrypted))
    }
}

/// Tout ce que l'app sait d'un message au moment du geste (#26055) : rien d'arrivé après n'entre dans la copie.
struct KernelKeptSource {
    /// Le compte pour qui la copie se fait : elle ne se garde chez aucun autre.
    var account: String
    var message: Message
    var messageType: String
    var translations: [MessageTranslation] = []
    var transcriptions: [String: MessageTranscription] = [:]
    var audios: [MessageTranslatedAudio] = []
    var preferredLanguages: [String] = []
    /// Le message cité, quand le fil l'a en mémoire.
    var quoted: Message?
    var poll: PollViewerResults?
    /// Demande au serveur les réponses que l'écran n'a pas (#26612) ; `nil` : elles ne viennent pas.
    var readPoll: @MainActor () async -> PollViewerResults? = { nil }
    var authorName: String
    var authorAvatar: Data?
    var conversationTitle: String?
    var conversationType: String?
    var wasE2EE = false
    var keptAt = Date()

    var lacksPoll: Bool { messageType.lowercased() == "poll" && poll == nil }
}

/// Un fichier à lire pour la copie, au même rang que sa pièce.
struct KernelKeptFileRequest: Equatable {
    let request: MediaSaveRequest
    let category: KernelCategory
}

/// Le corps d'un message gardé et ses fichiers, composés d'un seul tenant : une règle par nature de message
/// (conception D2). Pur : aucun réseau, aucun singleton.
enum KernelKeptComposer {
    static func compose(_ source: KernelKeptSource,
                        isOnDevice: (String) -> Bool) -> (message: KernelKeptMessage, files: [KernelKeptFileRequest]) {
        let message = source.message
        let links = KernelKeptLinks(message.trackedLinkMap)
        let pieces = pieces(of: source, links: links, isOnDevice: isOnDevice)
        let kept = KernelKeptMessage(
            keptAt: instant(source.keptAt), sentAt: instant(message.createdAt),
            editedAt: message.isEdited ? message.editedAt.map(instant) : nil,
            messageType: source.messageType, text: text(of: source, links: links), author: author(of: source),
            pieces: pieces.map(\.piece), sticker: sticker(of: message), place: place(of: message),
            poll: source.poll.map { poll($0, now: source.keptAt) }, quote: quote(of: source, links: links),
            forward: message.forwardedFrom.map { KernelKeptForward(author: filled($0.senderName)) },
            ref: KernelKeptOrigin(conversationId: message.conversationId, messageId: message.id,
                                  conversationTitle: filled(source.conversationTitle),
                                  conversationType: source.conversationType, wasE2EE: source.wasE2EE))
        return (kept, pieces.map(\.file))
    }

    /// `YYYY-MM-DDTHH:MM:SS.mmmZ`, la forme que le contrat accepte.
    static func instant(_ date: Date) -> String { WireDate.string(from: date) }

    private static func filled(_ text: String?) -> String? {
        guard let text, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        return text
    }

    // MARK: Texte, auteur, citation

    private static func text(of source: KernelKeptSource, links: KernelKeptLinks) -> KernelKeptText? {
        guard let content = filled(source.message.content) else { return nil }
        let translations = source.translations.compactMap { translation in
            filled(translation.translatedContent).map {
                KernelKeptTranslation(language: translation.targetLanguage, text: links.restored(in: $0))
            }
        }
        return KernelKeptText(content: links.restored(in: content), language: source.message.originalLanguage, translations: translations)
    }

    private static func author(of source: KernelKeptSource) -> KernelKeptAuthor {
        let message = source.message
        let isGuest = message.senderIsAnonymous
        return KernelKeptAuthor(displayName: source.authorName, userId: isGuest ? nil : message.senderUserId,
                                username: isGuest ? nil : filled(message.senderUsername), isGuest: isGuest ? true : nil,
                                avatar: source.authorAvatar)
    }

    private static func quote(of source: KernelKeptSource, links: KernelKeptLinks) -> KernelKeptQuote? {
        guard let reply = source.message.replyTo else { return nil }
        let author = filled(reply.authorName)
        if reply.isStoryReply { return KernelKeptQuote(kind: KernelKeptQuote.story, author: author) }
        if let emoji = reply.moodEmoji { return KernelKeptQuote(kind: KernelKeptQuote.mood, author: author, emoji: emoji) }
        guard reply.quotedContentMayLeave(quotedMessage: source.quoted) else {
            return KernelKeptQuote(kind: KernelKeptQuote.message, withheld: true)
        }
        return KernelKeptQuote(kind: KernelKeptQuote.message, author: author, sentAt: source.quoted.map { instant($0.createdAt) },
                               text: filled(reply.previewText).map(links.restored(in:)))
    }

    // MARK: Lieu, sondage, sticker

    private static func place(of message: Message) -> KernelKeptPlace? {
        if let place = message.location {
            return KernelKeptPlace(latitude: place.latitude, longitude: place.longitude, name: filled(place.name),
                                   address: filled(place.address), category: place.category)
        }
        guard let pin = message.attachments.first(where: { $0.type == .location }), let latitude = pin.latitude,
              let longitude = pin.longitude else { return nil }
        return KernelKeptPlace(latitude: latitude, longitude: longitude)
    }

    /// Les comptes que l'écran montrait, et mon choix ; jamais qui a voté.
    private static func poll(_ poll: PollViewerResults, now: Date) -> KernelKeptPoll {
        let results = poll.results
        return KernelKeptPoll(
            question: results.question,
            options: results.options.map { .init(text: $0.text, votes: $0.votes, mine: poll.myOptionIds.contains($0.id)) },
            closedAt: results.isClosed(now: now) ? (results.closedAt ?? results.closesAt).map(instant) : nil)
    }

    private static func sticker(of message: Message) -> KernelKeptSticker? {
        message.sticker.map { KernelKeptSticker(ref: $0.ref, emoji: filled($0.emoji), alt: alt(of: $0.ref)) }
    }

    private static func alt(of ref: StickerReference?) -> String? {
        if case .pack(let pack)? = ref { return filled(pack.alt) }
        return nil
    }

    /// Un sticker de pack, un emoji ou une image de fournisseur se garde par sa RÉFÉRENCE : son image n'est pas à la
    /// personne. Un sticker personnel ou un gabarit garde l'image envoyée.
    private static func keepsFiles(of message: Message) -> Bool {
        switch message.sticker?.ref {
        case .provider?, .pack?, .emoji?: false
        case .user?, nil: true
        }
    }

    // MARK: Pièces

    private typealias Placed = (piece: KernelKeptPiece, file: KernelKeptFileRequest)

    private static func pieces(of source: KernelKeptSource, links: KernelKeptLinks, isOnDevice: (String) -> Bool) -> [Placed] {
        guard keepsFiles(of: source.message) else { return [] }
        let originals = source.message.attachments.filter { $0.type != .location }
        let placed = originals.map { original($0, of: source, links: links) }
        let spoken = originals.enumerated().compactMap { rank, attachment in
            translatedTrack(of: attachment, rank: rank, source: source, isOnDevice: isOnDevice)
        }
        return placed + spoken
    }

    private static func original(_ attachment: MessageAttachment, of source: KernelKeptSource, links: KernelKeptLinks) -> Placed {
        let language = source.message.originalLanguage
        let name = filled(attachment.originalName) ?? filled(attachment.fileName)
        let transcript = transcript(of: attachment, source: source, links: links)
        let alt = filled(attachment.alt).map { text in
            KernelKeptCaption(text: links.restored(in: text), language: attachment.altLanguage,
                              translations: attachment.altTranslations.map { sorted($0.mapValues(links.restored(in:))) })
        }
        let piece = KernelKeptPiece(
            mimeType: attachment.mimeType, name: name, language: transcript?.language,
            width: size(attachment.width), height: size(attachment.height), durationMs: size(attachment.duration),
            title: filled(attachment.title).map(links.restored(in:)), alt: alt,
            caption: filled(attachment.caption).map { KernelKeptCaption(text: links.restored(in: $0), language: language) },
            transcript: transcript)
        return (piece, file(url: attachment.fileUrl, kind: attachment.kind, name: name, mimeType: attachment.mimeType, id: attachment.id))
    }

    private static func size(_ value: Int?) -> Int? { value.flatMap { $0 > 0 ? $0 : nil } }

    private static func sorted(_ translations: [String: String]) -> [KernelKeptTranslation] {
        translations.sorted { $0.key < $1.key }.map { KernelKeptTranslation(language: $0.key, text: $0.value) }
    }

    private static func audios(of attachment: MessageAttachment, in source: KernelKeptSource) -> [MessageTranslatedAudio] {
        let live = source.audios.filter { $0.attachmentId == attachment.id }
        let stored = (attachment.audioTranslations ?? [:]).sorted { $0.key < $1.key }.compactMap { language, track in
            live.contains { $0.targetLanguage.caseInsensitiveCompare(language) == .orderedSame } ? nil
                : MessageTranslatedAudio(id: "\(attachment.id).\(language)", attachmentId: attachment.id, targetLanguage: language,
                                         url: track.url, transcription: track.transcription ?? "", durationMs: track.durationMs ?? 0,
                                         format: track.format ?? "", cloned: false, quality: 0, ttsModel: "")
        }
        return live + stored
    }

    private static func transcript(of attachment: MessageAttachment, source: KernelKeptSource,
                                   links: KernelKeptLinks) -> KernelKeptCaption? {
        let served = source.transcriptions[attachment.id].map { ($0.text, $0.language) }
            ?? attachment.transcription.map { ($0.text, $0.language) }
        guard let served, let text = filled(served.0) else { return nil }
        let translations = audios(of: attachment, in: source).compactMap { audio in
            filled(audio.transcription).map { KernelKeptTranslation(language: audio.targetLanguage, text: links.restored(in: $0)) }
        }
        return KernelKeptCaption(text: links.restored(in: text), language: served.1, translations: translations.isEmpty ? nil : translations)
    }

    /// La piste que la personne écoute, et seulement si elle est déjà sur l'appareil.
    private static func translatedTrack(of attachment: MessageAttachment, rank: Int, source: KernelKeptSource,
                                        isOnDevice: (String) -> Bool) -> Placed? {
        guard attachment.type == .audio else { return nil }
        let tracks = audios(of: attachment, in: source)
        let spoken = source.transcriptions[attachment.id]?.language ?? attachment.transcription?.language
        let elected = AudioTrackLanguageResolver.resolve(
            manualOverride: nil,
            originalLanguage: AudioTrackLanguageResolver.originLanguage(transcriptionLanguage: spoken,
                                                                        messageOriginal: source.message.originalLanguage),
            preferredLanguages: source.preferredLanguages, translatedAudios: tracks)
        guard let elected, let track = tracks.first(where: { $0.targetLanguage.caseInsensitiveCompare(elected) == .orderedSame }),
              isOnDevice(track.url) else { return nil }
        let mime = mimeType(ofTrack: track)
        let piece = KernelKeptPiece(role: KernelKeptPiece.translatedAudio, of: rank, mimeType: mime, language: track.targetLanguage,
                                    durationMs: size(track.durationMs))
        return (piece, file(url: track.url, kind: .audio, name: nil, mimeType: mime, id: nil))
    }

    private static func mimeType(ofTrack track: MessageTranslatedAudio) -> String {
        switch track.format.lowercased() {
        case "wav": "audio/wav"
        case "ogg", "opus": "audio/ogg"
        case "m4a", "mp4", "aac": "audio/mp4"
        default: "audio/mpeg"
        }
    }

    private static func file(url: String, kind: AttachmentKind, name: String?, mimeType: String, id: String?) -> KernelKeptFileRequest {
        KernelKeptFileRequest(
            request: MediaSaveRequest(kind: kind, origin: .transmitted, remoteURLString: url, suggestedFileName: name,
                                      attachmentId: id, mimeType: mimeType),
            category: KernelCategory.inferred(fromMimeType: mimeType))
    }
}

/// **Les liens suivis redeviennent l'adresse d'origine** : `m+jeton` et `…/l/jeton` disent à Meeshy qui ouvre quoi. Une
/// copie gardée n'en porte aucun ; un jeton inconnu reste écrit, et le lecteur ne l'ouvre pas. Le texte se lit de gauche à
/// droite, comme l'app en fait des liens : du code, un e-mail ou l'adresse d'un autre domaine passent en entier, sans
/// changer. Une adresse s'arrête avant une marque d'emphase collée à un autre lien ; sans `https://`, elle s'arrête aussi à
/// son nom de domaine, sauf si `/`, `?` ou `#` la suit. Mêmes morceaux et mêmes cas qu'Android et le web
/// (`kernel-kept-links.vectors.json`).
nonisolated struct KernelKeptLinks {
    private static let fence = #"(?:^|\n)[ \t]{0,3}```[ \t]*[A-Za-z0-9_+#.-]*[ \t]*(?=\n)[\s\S]*?(?:\n[ \t]{0,3}```[ \t]*(?=\n|$)|$)"#
    private static let code = #"`[^`\n]+`"#
    private static let closing = #"(?:\*+|~~+|__+)(?:m\+|https?://|www\.)"#
    private static let label = #"[A-Za-z0-9-]*(?:(?!\#(closing))_[A-Za-z0-9-]*)*"#
    private static let domain = #"(?=[A-Za-z0-9_-])\#(label)(?:\.(?=[A-Za-z0-9_-])\#(label))+"#
    private static let email = #"(?<![\p{L}\p{N}_.+-])[\p{L}\p{N}_.+-]+@\#(domain)"#
    private static let http = #"(?:(?<![@A-Za-z0-9_])|(?<=__))https?://"#
    private static let www = #"(?:(?<![\p{L}\p{N}_./@-])|(?<=__))www\."#
    private static let meeshy = #"(?:[A-Za-z0-9-]+\.)*[mM][eE][eE][sS][hH][yY]\.[mM][eE]\.?(?::[0-9]+)?/[lL]/"#
    private static let token = #"(\#(label)(?<=[A-Za-z0-9]))"#
    private static let addressed = #"[A-Za-z0-9.:/?#@!$&'+,;=%-]*"#
    private static let after = #"(?:(?=[/?#])\#(addressed)(?:(?!\#(closing))_\#(addressed))*(?<=[A-Za-z0-9/=&%+$-]))?"#
    private static let rest = #"\#(addressed)(?:(?!\#(closing))[*_~]\#(addressed))*"#
    private static let tail = #"\#(rest)(?:(?:\(\#(rest)\)|\[\#(rest)\])\#(rest))*"#
    private static let tracked = #"(?:\#(http)(?:[A-Za-z0-9_.~!$&'+,;=:%-]*@)?|\#(www))\#(meeshy)\#(token)\#(after)"#
    private static let short = #"(?<![A-Za-z0-9])m\+\#(token)"#
    private static let other = #"(?:\#(http)\#(tail)|\#(www)\#(domain)(?:(?=[/?#])\#(tail))?)"#
    private static let pattern = [fence, code, email, tracked, short, other].joined(separator: "|")

    private let addresses: [String: String]

    init(_ tokensByAddress: [String: String]) {
        addresses = Dictionary(tokensByAddress.map { ($0.value, $0.key) }, uniquingKeysWith: { first, _ in first })
    }

    func restored(in text: String) -> String {
        guard !addresses.isEmpty else { return text }
        return Self.links(in: text as NSString).reversed().reduce(text) { result, link in
            guard let address = addresses[link.token] else { return result }
            return (result as NSString).replacingCharacters(in: link.range, with: address)
        }
    }

    /// Un lien suivi que la carte ne connaissait pas.
    static func tracks(_ text: String) -> Bool {
        !links(in: text as NSString).isEmpty
    }

    private static func links(in text: NSString) -> [(range: NSRange, token: String)] {
        guard let regex = try? NSRegularExpression(pattern: pattern) else { return [] }
        let matches = regex.matches(in: text as String, range: NSRange(location: 0, length: text.length))
        return matches.compactMap { match -> (range: NSRange, token: String)? in
            guard let token = [match.range(at: 1), match.range(at: 2)].first(where: { $0.location != NSNotFound }) else { return nil }
            return (range: match.range, token: text.substring(with: token))
        }
    }
}
