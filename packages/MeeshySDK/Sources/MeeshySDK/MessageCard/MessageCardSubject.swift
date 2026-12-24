import Foundation

/// Un média qu'une carte a le droit de peindre, et où l'application ira le
/// chercher — le fichier, et l'image d'attente d'une vidéo.
public struct MessageCardSubjectMedia: Equatable, Sendable {
    public let media: MessageCardMedia
    public let fileURL: String
    public let posterURL: String?
    /// Qui l'a posté (#9235) — `nil` : inconnu, la carte ne le signe pas.
    public let author: MessageCardMediaAuthor?
    /// Le type d'un DOCUMENT dont la carte peint la première page (#26305) — `nil` : une photo, une vidéo, un son.
    public let documentMimeType: String?

    public init(media: MessageCardMedia, fileURL: String, posterURL: String? = nil, author: MessageCardMediaAuthor? = nil,
                documentMimeType: String? = nil) {
        self.documentMimeType = documentMimeType
        self.media = media
        self.fileURL = fileURL
        self.posterURL = MessageCardText.nonBlank(posterURL)
        self.author = author
    }

    /// La même pièce, attribuée à `author`.
    public func by(_ author: MessageCardMediaAuthor?) -> MessageCardSubjectMedia {
        MessageCardSubjectMedia(media: media, fileURL: fileURL, posterURL: posterURL, author: author, documentMimeType: documentMimeType)
    }
}

/// **L'AUTEUR D'UN MÉDIA** (#9235) — son nom, son pseudo, et le bloc d'où vient
/// la pièce : un média CITÉ suit l'anonymat de la citation, les autres celui
/// de la réponse. Il se peint comme les autres noms de la carte.
public struct MessageCardMediaAuthor: Equatable, Sendable {
    public let name: String
    public let handle: String?
    public let isQuoted: Bool

    public init(name: String, handle: String? = nil, isQuoted: Bool = false) {
        self.name = name
        self.handle = MessageCardText.nonBlank(handle.map { String($0.drop(while: { $0 == "@" })) })
        self.isQuoted = isQuoted
    }

    init(_ part: MessageCardPart, isQuoted: Bool) {
        self.init(name: part.author, handle: part.handle, isQuoted: isQuoted)
    }
}

/// **CE QU'UNE CARTE D'EXPORT A LE DROIT DE MONTRER** — miroir de
/// `apps/web/src/lib/export/message-card-subject.ts`.
///
/// GARDE : un message protégé (vue unique, flouté, éphémère échu, supprimé,
/// avis système) ne s'exporte pas. Une image est une copie qu'on partage : ce
/// qui ne se copie pas ne se peint pas. La CITATION est celle que la bulle
/// montre déjà (`ReplyReference.previewText`, gravée par le Prisme du lecteur
/// et remplacée par son placeholder quand le message cité est protégé) ; une
/// citation supprimée ou échue ne montre rien.
///
/// LES MOTS SONT CEUX QUE LE LECTEUR VOIT : le texte SERVI, jamais l'original
/// en douce — sauf quand l'exportateur CHOISIT une langue d'export : la
/// réponse part alors dans cette langue (son original, ou la traduction
/// servie), et la citation garde le Prisme du lecteur.
///
/// LES MÉDIAS (#8692) : une photo, une vidéo (sa première image) ou un son se
/// peignent, et la première page d'un document qui se lit sans autre app
/// (PDF, texte — #26305). Une pièce CHIFFRÉE se peint si CET appareil l'a
/// ouverte : le message porte le clair que le coffre a authentifié, et son
/// adresse est dans le coffre. Une pièce floutée ou à vue unique rend le message
/// entier inexportable : la protection d'une pièce protège son message. Le
/// message CITÉ apporte aussi ses médias, après ceux de la réponse (#8901).
///
/// UN SON PART DANS SA PISTE SERVIE (#8979) : la piste traduite que
/// l'application désigne (`audioLanguages`, résolue par le Prisme du lecteur
/// ou la langue d'export), sinon l'original — son fichier, sa durée ET sa
/// transcription voyagent ensemble. Une transcription dans une langue
/// au-dessus d'une voix dans une autre serait pire qu'une transcription absente :
/// une piste servie SANS texte ne montre rien, jamais le texte de l'original,
/// et sans durée déclarée elle laisse son fichier la dire. Le vocal CITÉ suit
/// la même loi — une réponse texte à un vocal, c'est ce vocal qu'on entend.
public struct MessageCardSubject: Equatable, Sendable {
    public let quoted: MessageCardPart?
    public let reply: MessageCardPart
    /// L'heure d'envoi de la réponse — la date qu'une carte peut afficher.
    public let sentAt: Date
    /// L'heure du message cité, quand l'appelant la connaît.
    public let quotedAt: Date?
    public let media: [MessageCardSubjectMedia]
    /// Le média du SUPPORT posé en HERO au sommet de la carte (#10915) — `nil` : pas de hero.
    /// C'est l'identifiant d'un des `media` ; `MessageCardInput.of` le passe à la disposition.
    public let heroID: String?
    /// Ce que la carte montre d'une publication (#26087) — `nil` : un message n'a pas de type.
    public let kind: ImagerKind?

    public init(quoted: MessageCardPart?, reply: MessageCardPart, sentAt: Date, quotedAt: Date? = nil,
                media: [MessageCardSubjectMedia] = [], heroID: String? = nil, kind: ImagerKind? = nil) {
        self.kind = kind
        self.quoted = quoted
        self.reply = reply
        self.sentAt = sentAt
        self.quotedAt = quotedAt
        self.media = media
        self.heroID = heroID.flatMap { id in media.contains { $0.media.id == id && $0.media.kind.isVisual } ? id : nil }
    }

    public struct Viewer: Equatable, Sendable {
        public let id: String
        public let displayName: String?
        public let username: String?

        public init(id: String, displayName: String?, username: String? = nil) {
            self.id = id
            self.displayName = displayName
            self.username = username
        }
    }

    /// Le message peut-il partir en image ? La même famille de gardes que « Copier ».
    /// La loi de sortie décide d'abord (#9573) : un contenu qui disparaît — vue
    /// unique, flamme à durée ou après lecture — ne s'image pas, même vivant.
    ///
    /// **Un message qui CITE un contenu protégé ne s'image pas non plus**
    /// (décision porteur du 2026-10-08) : la carte entière se refuse plutôt que
    /// de peindre la réponse sans ce qu'elle cite
    /// (`ReplyReference.quotesProtectedContent`). Le message cité RÉEL, quand
    /// l'appelant l'a en mémoire (`quotedMessage`), fait foi sur la citation.
    public static func isExportable(_ message: MeeshyMessage, quotedMessage: MeeshyMessage? = nil, now: Date) -> Bool {
        guard holdsExportableContent(message, now: now) else { return false }
        return !(message.replyTo?.quotesProtectedContent(quotedMessage: quotedMessage) ?? false)
    }

    /// Le contenu PROPRE du message peut-il partir en image — sans juger ce
    /// qu'il cite ? C'est la question que pose la peinture des pièces du
    /// message cité : sa propre citation n'est pas peinte.
    static func holdsExportableContent(_ message: MeeshyMessage, now: Date) -> Bool {
        guard message.contentExitLaw.exportable else { return false }
        if message.holdsViewOnce || message.isBlurred || message.attachments.contains(where: { $0.declaresBlur || $0.declaresViewOnce }) { return false }
        if message.isDeleted || message.messageSource == .system { return false }
        if let expiresAt = message.expiresAt, expiresAt <= now { return false }
        return MessageCardText.nonBlank(message.content) != nil || message.sticker?.ref != nil
            || !paintableMedia(of: message).isEmpty
    }

    /// Les pièces qu'une carte peut peindre — photo, vidéo, son, dans l'ordre du message.
    /// - Parameter audioLanguages: la langue de la piste SERVIE de chaque son, par
    ///   identifiant de pièce — absente : l'original.
    public static func paintableMedia(of message: MeeshyMessage, audioLanguages: [String: String] = [:]) -> [MessageCardSubjectMedia] {
        paintableMedia(of: message.attachments, audioLanguages: audioLanguages, stickerMessage: message.sticker != nil,
                       openedOnDevice: message.isContentDecryptedOnDevice)
    }

    /// - Parameter stickerMessage: le message porte un `MessageSticker` — ses images
    ///   transparentes SONT le sticker, quelle que soit leur taille (#10915).
    /// - Parameter openedOnDevice: le message est le clair que cet appareil a déchiffré ; sans cela, aucune pièce
    ///   chiffrée ne se peint, où que son adresse mène.
    static func paintableMedia(of attachments: [MeeshyMessageAttachment], audioLanguages: [String: String] = [:],
                               stickerMessage: Bool = false, openedOnDevice: Bool = false) -> [MessageCardSubjectMedia] {
        attachments.compactMap { attachment in
            guard !attachment.declaresBlur, !attachment.declaresViewOnce,
                  !attachment.isEncrypted || (openedOnDevice && LocalMediaReadCage.holds(attachment.fileUrl)) else { return nil }
            let kind: MessageCardMediaKind
            switch AttachmentKind(mimeType: attachment.mimeType) {
            case .image: kind = .image
            case .video: kind = .video
            case .audio: kind = .audio
            default: return documentPage(of: attachment)
            }
            let file = MessageCardText.nonBlank(attachment.fileUrl) ?? MessageCardText.nonBlank(attachment.thumbnailUrl)
            guard let file else { return nil }
            let declared = MessageCardSticker.declaredAspect(width: attachment.width, height: attachment.height)
            let sticker = kind == .image && MessageCardSticker.isSticker(
                mimeType: attachment.mimeType, fileName: attachment.originalName, width: attachment.width, height: attachment.height, flagged: stickerMessage
            )
            let served = kind == .audio ? servedTrack(of: attachment, in: audioLanguages[attachment.id]) : nil
            return MessageCardSubjectMedia(
                media: MessageCardMedia(
                    id: attachment.id.isEmpty ? file : attachment.id,
                    kind: kind,
                    aspect: declared ?? 1,
                    duration: (served.map(\.durationMs) ?? attachment.duration).map { Double($0) / 1000 },
                    name: kind == .audio ? (attachment.title ?? attachment.originalName) : nil,
                    transcript: kind == .audio ? (served.map(MessageCardTranscript.init) ?? MessageCardTranscript(attachment.transcription)) : nil,
                    isSticker: sticker,
                    aspectKnown: declared != nil
                ),
                fileURL: served.flatMap { MessageCardText.nonBlank($0.url) } ?? file,
                posterURL: kind == .audio ? nil : poster(of: attachment)
            )
        }
    }

    /// La vignette d'une pièce chiffrée ne se lit qu'au coffre : une adresse servie montrerait l'image de quelqu'un d'autre.
    private static func poster(of attachment: MeeshyMessageAttachment) -> String? {
        guard attachment.isEncrypted, let thumbnail = attachment.thumbnailUrl else { return attachment.thumbnailUrl }
        return LocalMediaReadCage.holds(thumbnail) ? thumbnail : nil
    }

    /// La première page d'un document qui se lit sur les deux plateformes sans autre application. Un document Word, un
    /// tableur, une archive n'ont pas de page à peindre : ils se transfèrent, ils ne s'imagent pas.
    private static func documentPage(of attachment: MeeshyMessageAttachment) -> MessageCardSubjectMedia? {
        guard MessageCardDocument.isPaintable(mimeType: attachment.mimeType),
              let file = MessageCardText.nonBlank(attachment.fileUrl) else { return nil }
        return MessageCardSubjectMedia(
            media: MessageCardMedia(id: attachment.id.isEmpty ? file : attachment.id, kind: .image, aspect: MessageCardDocument.pageAspect),
            fileURL: file, documentMimeType: attachment.mimeType
        )
    }

    /// La piste traduite d'un son dans `language` — `nil` : l'original sert.
    private static func servedTrack(of attachment: MeeshyMessageAttachment, in language: String?) -> MeeshyMessageAttachment.EmbeddedAudioTranslation? {
        guard let language = language?.lowercased() else { return nil }
        return attachment.audioTranslations?.first { $0.key.lowercased() == language && MessageCardText.nonBlank($0.value.url) != nil }?.value
    }

    /// - Parameters:
    ///   - servedText: le texte que le lecteur a sous les yeux (Prisme, ou la langue imposée par « Traduire »).
    ///   - translations: les traductions servies du message, par code de langue.
    ///   - language: la langue d'export choisie — `nil` : la carte montre ce que le lecteur lit.
    ///   - quotedAt: l'heure du message cité, quand l'appelant l'a sous la main.
    ///   - quotedMessage: le message cité RÉEL quand il est en mémoire — il apporte
    ///     toutes ses pièces peignables ; sinon la citation apporte la sienne.
    ///   - audioLanguages: la piste SERVIE de chaque son (#8979), par identifiant de pièce.
    ///   - stickerLabel: le mot « Sticker » dans la langue du lecteur, pour un sticker par référence (#23147).
    public static func of(
        message: MeeshyMessage,
        servedText: String?,
        translations: [String: String],
        viewer: Viewer,
        language: String? = nil,
        quotedAt: Date? = nil,
        quotedMessage: MeeshyMessage? = nil,
        audioLanguages: [String: String] = [:],
        stickerLabel: String = MessageCardSticker.defaultLabel,
        now: Date
    ) -> MessageCardSubject? {
        guard isExportable(message, quotedMessage: quotedMessage, now: now) else { return nil }
        let chosen: String
        if let language {
            chosen = language.lowercased() == message.originalLanguage.lowercased()
                ? message.content
                : translation(in: language, of: translations) ?? message.content
        } else {
            chosen = servedText ?? message.content
        }
        let media = paintableMedia(of: message, audioLanguages: audioLanguages)
        let text = message.sticker?.ref.map { MessageCardSticker.referenceText($0, label: stickerLabel, content: chosen) }
            ?? MessageCardText.nonBlank(chosen)
        guard text != nil || !media.isEmpty else { return nil }
        let isViewer = message.isMe || message.senderId == viewer.id
        let reply = MessageCardPart(
            author: author(isViewer: isViewer, names: [message.senderName, message.senderUsername], viewer: viewer),
            text: text ?? "",
            handle: isViewer ? (viewer.username ?? message.senderUsername) : message.senderUsername
        )
        let replyAuthor = MessageCardMediaAuthor(reply, isQuoted: false)
        let quotedAuthor = quotedMediaAuthor(message.replyTo, quotedMessage: quotedMessage, viewer: viewer)
        return MessageCardSubject(
            quoted: quote(message.replyTo, quotedMessage: quotedMessage, viewer: viewer, now: now),
            reply: reply,
            sentAt: message.createdAt,
            quotedAt: message.replyTo == nil ? nil : quotedAt,
            media: media.map { $0.by(replyAuthor) } + quotedMedia(message.replyTo, quotedMessage: quotedMessage, audioLanguages: audioLanguages, now: now).filter { quoted in
                !media.contains { $0.media.id == quoted.media.id }
            }.map { $0.by(quotedAuthor) }
        )
    }

    /// **LE MÉDIA DU MESSAGE CITÉ** (#8901) — répondre à une photo par du texte,
    /// c'est répondre À la photo : la carte la peint, après les médias de la
    /// réponse. Mêmes gardes que la citation (story, humeur, protégée,
    /// supprimée, échue ⇒ rien) ; le message cité RÉEL, quand il est en
    /// mémoire, apporte toutes ses pièces sous SES gardes (`isExportable`,
    /// `paintableMedia`) ; sinon la citation apporte la pièce qu'elle décrit.
    ///
    /// Un vocal cité part dans SA piste servie (`audioLanguages`, par pièce —
    /// revue #8979). Hors de la fenêtre, la citation porte les ADRESSES de ses
    /// pistes (`quotedAudioTracks`), ni leur texte ni leur durée : la piste
    /// servie part alors sans transcription, et son fichier dira sa durée.
    static func quotedMedia(_ reference: ReplyReference?, quotedMessage: MeeshyMessage?, audioLanguages: [String: String] = [:], now: Date) -> [MessageCardSubjectMedia] {
        guard let reference, !reference.isStoryReply, reference.moodEmoji == nil,
              !reference.quotedMediaIsProtected, !reference.isQuotedMessageDeleted else { return [] }
        if let expiresAt = reference.quotedExpiresAt, expiresAt <= now { return [] }
        if let quotedMessage, quotedMessage.id == reference.messageId {
            return holdsExportableContent(quotedMessage, now: now) ? paintableMedia(of: quotedMessage, audioLanguages: audioLanguages) : []
        }
        guard reference.quotedContentMayLeave(quotedMessage: nil), var attachment = reference.quotedAttachment else { return [] }
        if attachment.type == .audio, let tracks = reference.quotedAudioTracks {
            attachment.audioTranslations = tracks.urlsByLanguage.mapValues { MeeshyMessageAttachment.EmbeddedAudioTranslation(url: $0) }
        }
        return paintableMedia(of: [attachment], audioLanguages: audioLanguages)
    }

    /// Qui a posté les pièces du message cité — le message réel quand il est
    /// en mémoire, sinon le nom que la citation porte.
    private static func quotedMediaAuthor(_ reference: ReplyReference?, quotedMessage: MeeshyMessage?, viewer: Viewer) -> MessageCardMediaAuthor? {
        guard let reference else { return nil }
        let real = quotedMessage?.id == reference.messageId ? quotedMessage : nil
        let isViewer = reference.isMe || (real.map { $0.isMe || (!viewer.id.isEmpty && $0.senderId == viewer.id) } ?? false)
        let names: [String?] = [reference.authorName] + (real.map { [$0.senderName, $0.senderUsername] } ?? [])
        return MessageCardMediaAuthor(
            name: author(isViewer: isViewer, names: names, viewer: viewer),
            handle: isViewer ? (viewer.username ?? real?.senderUsername) : real?.senderUsername,
            isQuoted: true
        )
    }

    /// **Un COMMENTAIRE devient une carte** (#8692) — le texte servi par le
    /// Prisme (`displayContent`), son auteur et ses médias. Un commentaire
    /// éphémère, flouté ou à vue unique ne part jamais en image.
    ///
    /// **L'arbre de réponses** (#8709) : une réponse emporte sa RACINE en
    /// citation (`quoting`), dans le texte que le Prisme sert au lecteur. Une
    /// racine protégée ou vide ne se cite pas — la réponse part seule.
    public static func of(comment: FeedComment, viewer: Viewer, showOriginal: Bool = false, quoting root: FeedComment? = nil,
                          audioLanguages: [String: String] = [:]) -> MessageCardSubject? {
        guard !comment.effects.flags.hasLifecycleEffect else { return nil }
        let media = paintableMedia(of: comment, audioLanguages: audioLanguages)
        let text = MessageCardText.nonBlank(showOriginal ? comment.content : comment.displayContent)
        guard text != nil || !media.isEmpty else { return nil }
        let quoted = root.flatMap { quote(comment: $0, viewer: viewer) }
        let reply = part(of: comment, text: text ?? "", viewer: viewer)
        let author = MessageCardMediaAuthor(reply, isQuoted: false)
        return MessageCardSubject(
            quoted: quoted,
            reply: reply,
            sentAt: comment.timestamp,
            quotedAt: quoted == nil ? nil : root?.timestamp,
            media: media.map { $0.by(author) },
            kind: .comment
        )
    }

    private static func quote(comment root: FeedComment, viewer: Viewer) -> MessageCardPart? {
        guard !root.effects.flags.hasLifecycleEffect, let text = MessageCardText.nonBlank(root.displayContent) else { return nil }
        return part(of: root, text: text, viewer: viewer)
    }

    private static func part(of comment: FeedComment, text: String, viewer: Viewer) -> MessageCardPart {
        let isViewer = !viewer.id.isEmpty && comment.authorId == viewer.id
        return MessageCardPart(
            author: author(isViewer: isViewer, names: [comment.author, comment.authorUsername], viewer: viewer),
            text: text,
            handle: comment.authorUsername
        )
    }

    public static func paintableMedia(of comment: FeedComment, audioLanguages: [String: String] = [:]) -> [MessageCardSubjectMedia] {
        paintableMedia(of: comment.media, audioLanguages: audioLanguages)
    }

    /// Les pièces d'un commentaire ou d'un post qu'une carte peut peindre (#9686).
    static func paintableMedia(of items: [FeedMedia], audioLanguages: [String: String] = [:]) -> [MessageCardSubjectMedia] {
        items.compactMap { item in
            let kind: MessageCardMediaKind
            switch item.type {
            case .image: kind = .image
            case .video: kind = .video
            case .audio: kind = .audio
            case .document: return nil
            }
            guard let file = MessageCardText.nonBlank(item.url) ?? MessageCardText.nonBlank(item.thumbnailUrl) else { return nil }
            let declared = MessageCardSticker.declaredAspect(width: item.width, height: item.height)
            let sticker = kind == .image && MessageCardSticker.isSticker(mimeType: nil, fileName: file, width: item.width, height: item.height)
            let language = kind == .audio ? audioLanguages[item.id]?.lowercased() : nil
            let served = language.flatMap { language in
                item.translatedAudios.first { $0.targetLanguage.lowercased() == language && MessageCardText.nonBlank($0.url) != nil }
            }
            return MessageCardSubjectMedia(
                media: MessageCardMedia(
                    id: item.id, kind: kind,
                    aspect: declared ?? 1,
                    duration: served.map { $0.durationMs > 0 ? Double($0.durationMs) / 1000 : nil } ?? item.duration.map { Double($0) },
                    name: kind == .audio ? item.fileName : nil,
                    transcript: kind == .audio ? (served.map(MessageCardTranscript.init) ?? MessageCardTranscript(item.transcription)) : nil,
                    isSticker: sticker,
                    aspectKnown: declared != nil
                ),
                fileURL: served?.url ?? file,
                posterURL: kind == .audio ? nil : item.thumbnailUrl
            )
        }
    }

    /// Les langues dans lesquelles la réponse EXISTE : son original d'abord, puis chaque traduction servie.
    public static func languages(of message: MeeshyMessage, translations: [String: String]) -> [String] {
        guard let original = MessageCardText.nonBlank(message.originalLanguage)?.lowercased() else { return [] }
        let served = translations.filter { MessageCardText.nonBlank($0.value) != nil }.keys.map { $0.lowercased() }.sorted()
        var seen = Set<String>()
        return ([original] + served).filter { seen.insert($0).inserted }
    }

    private static func translation(in language: String, of translations: [String: String]) -> String? {
        translations.first { $0.key.lowercased() == language.lowercased() }.flatMap { MessageCardText.nonBlank($0.value) }
    }

    /// La citation peinte. Le contenu cité garde SON verdict de sortie (#9573) :
    /// une flamme, une vue unique ou une citation dont la nature n'est pas
    /// déclarée ne se peint pas — `ReplyReference.quotedContentMayLeave`.
    private static func quote(_ reference: ReplyReference?, quotedMessage: MeeshyMessage?, viewer: Viewer, now: Date) -> MessageCardPart? {
        guard let reference, !reference.isStoryReply, !reference.isQuotedMessageDeleted else { return nil }
        guard reference.quotedContentMayLeave(quotedMessage: quotedMessage) else { return nil }
        if let expiresAt = reference.quotedExpiresAt, expiresAt <= now { return nil }
        guard let text = MessageCardText.nonBlank(reference.previewText) else { return nil }
        return MessageCardPart(
            author: author(isViewer: reference.isMe, names: [reference.authorName], viewer: viewer),
            text: text,
            handle: reference.isMe ? viewer.username : nil
        )
    }

    static func author(isViewer: Bool, names: [String?], viewer: Viewer) -> String {
        let candidates = isViewer ? [viewer.displayName] + names : names
        return candidates.lazy.compactMap { MessageCardText.nonBlank($0) }.first ?? "Meeshy"
    }

    /// Le nom du fichier : lisible dans une galerie, sans rien du contenu.
    public static func fileName(at date: Date, output: MessageCardOutput = .image, calendar: Calendar = .current) -> String {
        let parts = calendar.dateComponents([.year, .month, .day, .hour, .minute, .second], from: date)
        let pad: (Int?) -> String = { String(format: "%02d", $0 ?? 0) }
        return "meeshy-\(parts.year ?? 0)\(pad(parts.month))\(pad(parts.day))-\(pad(parts.hour))\(pad(parts.minute))\(pad(parts.second)).\(output.fileExtension)"
    }
}

public extension MessageCardInput {
    /// La carte telle que le format la demande — un titre absent ou vide n'est
    /// jamais « affiché », et un auteur anonymisé cède son nom à `anonymousLabel`.
    /// « Pseudo au lieu du nom affiché » peint `@pseudo` quand on le connaît.
    /// Le filigrane, lui, garde toujours le pseudo de qui exporte.
    static func of(
        subject: MessageCardSubject,
        format: MessageCardFormat,
        handle: String?,
        conversationTitle: String?,
        anonymousLabel: String,
        formatDate: (Date) -> String,
        formatTime: (Date) -> String = { _ in "" },
        kindLabel: (ImagerKind) -> String = { $0.rawValue },
        media: [MessageCardMedia]? = nil,
        forwardedBy: String? = nil
    ) -> MessageCardInput {
        let named: (MessageCardPart, ImagerIdentity) -> MessageCardPart = { part, identity in
            part.named(identity, reply: format.replyIdentity, quoted: format.quotedIdentity, anonymousLabel: anonymousLabel)
        }
        var disposition = format.disposition
        disposition.heroMediaID = subject.heroID
        // L'auteur d'un média se nomme comme son bloc (#9235) — et se tait sous un nom masqué ou absent.
        let credit: (MessageCardMediaAuthor) -> String? = { author in
            let painted = (author.isQuoted ? format.quotedIdentity : format.replyIdentity)
                .painted(name: author.name, handle: author.handle, anonymousLabel: anonymousLabel)
            return painted.flatMap { $0.mask == nil ? $0.text : nil }
        }
        let credits: [String: String] = format.disposition.showsMediaAuthor
            ? Dictionary(subject.media.compactMap { item in item.author.flatMap(credit).map { (item.media.id, $0) } }, uniquingKeysWith: { first, _ in first })
            : [:]
        var input = MessageCardInput(
            quoted: subject.quoted.map { named($0, format.quotedIdentity) },
            reply: named(subject.reply, format.replyIdentity),
            template: format.template,
            handle: handle,
            title: format.showConversationTitle ? conversationTitle.flatMap { subject.withholds($0, format: format) ? nil : $0 } : nil,
            date: format.showDate ? formatDate(subject.sentAt) : nil,
            showAuthors: format.showAuthors,
            media: (media ?? subject.media.map(\.media)).map { $0.with(credit: credits[$0.id]) },
            disposition: disposition,
            quotedTime: format.showTimes ? subject.quotedAt.map(formatTime) : nil,
            replyTime: format.showTimes ? formatTime(subject.sentAt) : nil
        )
        input.kind = format.kindBadge.painted(subject.kind).map { MessageCardKindMark($0, word: kindLabel($0.kind)) }
        input.forwardedBy = format.showForwarder ? forwardedBy : nil
        return input
    }
}

public extension MessageCardSubject {
    /// Le pseudo que « Pseudo » peindrait dans la réponse — celui d'une ligne visée quand elle est un fil.
    var replyHandle: String? { reply.handle ?? reply.thread.first { $0.isReply && $0.handle != nil }?.handle }

    /// Le même pour l'auteur cité, ou pour le reste d'un fil, qui suit la citation.
    var quotedHandle: String? { quoted?.handle ?? reply.thread.first { !$0.isReply && $0.handle != nil }?.handle }

    /// La carte nomme un autre auteur que celui de la réponse : une citation, ou le reste d'un fil.
    var namesAnother: Bool { quoted != nil || reply.thread.contains { !$0.isReply && $0.author != nil } }

    /// Les pseudos sont-ils connus ? L'option « pseudo au lieu du nom affiché » n'existe qu'alors.
    var hasHandles: Bool { reply.handle != nil || quoted?.handle != nil || media.contains { $0.author?.handle != nil } }

    /// Le titre d'une conversation à deux est le nom de l'autre : sous un masque, il ne se peint pas.
    func withholds(_ title: String, format: MessageCardFormat) -> Bool {
        ImagerWithheld.holds(maskedNames(format), in: title)
    }

    /// Les noms et pseudos que le format tait — rien de ce que l'export produit ne doit les porter.
    func maskedNames(_ format: MessageCardFormat) -> Set<String> {
        let lines = [quoted, reply].compactMap { $0 }.flatMap(\.thread)
        let threaded = lines.filter { !($0.isReply ? format.replyIdentity : format.quotedIdentity).reveals }.flatMap { [$0.author, $0.handle] }
        let blocks = (format.quotedIdentity.reveals ? [] : [quoted?.author, quoted?.handle])
            + (format.replyIdentity.reveals || reply.heading ? [] : [reply.author, reply.handle])
        return Set((blocks + threaded).compactMap { $0 })
    }

    /// Un visuel au moins dit qui l'a posté — l'option « Auteur du média » n'existe qu'alors (#9235).
    var hasMediaAuthors: Bool { media.contains { $0.media.kind.isVisual && $0.author != nil } }
}
