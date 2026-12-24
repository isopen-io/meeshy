import Foundation
import MeeshySDK
import MeeshyUI

/// Les entrées des menus qui mènent à l'atelier « Imagine » — libellés,
/// symboles et le fait qui ouvre « Export rapide ». Un seul site pour tous
/// leurs lecteurs : liste verticale, overlay, menu natif, menu du double tap,
/// feuille « Plus… » et menu d'un commentaire (#8692).
enum MessageCardExportMenu {

    static let imageSymbol = "photo.on.rectangle.angled"
    static let quickSymbol = "bolt"
    /// Le (>) du menu du double tap : il déplie « Composer » ET « Imager ».
    static let createSymbol = "wand.and.stars"

    /// « Imager » — directive porteur 2026-09-29 : l'action s'appelle ainsi
    /// partout ; l'atelier qu'elle ouvre est titré « Imagine ».
    static var imageLabel: String {
        String(localized: "message.menu.export", defaultValue: "Imager", bundle: .main)
    }

    static var quickLabel: String {
        String(localized: "message.menu.exportQuick", defaultValue: "Export rapide", bundle: .main)
    }

    static var createLabel: String {
        String(localized: "message.action.create", defaultValue: "Créer", bundle: .main)
    }

    /// Un format par défaut est-il enregistré sur l'appareil ? « Export rapide »
    /// n'existe qu'avec lui.
    static var hasDefaultFormat: Bool {
        MessageCardFormat.readDefault(from: UserDefaultsMessageCardStore()) != nil
    }

    /// **Un message devient une carte** (#8692) : le texte que le Prisme sert au lecteur, ou
    /// l'original, ses médias — et ceux du message cité quand il est en mémoire (#8901) — puis la
    /// carte de chaque langue où il existe. `nil` pour un message que rien ne peint. Site unique
    /// de la conversation et de la vitrine (#8855).
    ///
    /// Un son part dans sa piste SERVIE (#8979) : celle que la bulle fait entendre au lecteur
    /// (`audioPrism`, `audioOverride` — la bascule du drapeau), ou celle de la langue d'export.
    /// Le vocal CITÉ suit la même loi, avec la bascule de SON drapeau (`quotedAudioOverride`).
    static func request(message: Message, translations: [MessageTranslation], servedText: String?, viewer: MessageCardSubject.Viewer, handle: String?, quotedMessage: Message?, conversationTitle: String?, accentColor: String, quick: Bool,
                        isEndToEndEncrypted: Bool,
                        audioPrism: [String] = [], audioOverride: String? = nil, quotedAudioOverride: String? = nil) -> MessageCardExportRequest? {
        let texts = Dictionary(translations.map { ($0.targetLanguage.lowercased(), $0.translatedContent) }, uniquingKeysWith: { first, _ in first })
        let quotedAt = quotedMessage?.createdAt
        let served: (String?) -> [String: String] = { language in
            servedAudioLanguages(of: message, quotedMessage: quotedMessage, exportLanguage: language,
                                 prism: audioPrism, override: audioOverride, quotedOverride: quotedAudioOverride)
        }
        guard let subject = MessageCardSubject.of(
            message: message, servedText: servedText, translations: texts, viewer: viewer,
            quotedAt: quotedAt, quotedMessage: quotedMessage,
            audioLanguages: served(nil),
            stickerLabel: String(localized: "attachment.sticker", bundle: .main),
            now: Date()
        ) else { return nil }
        return MessageCardExportRequest(
            subject: subject,
            languages: MessageCardSubject.languages(of: message, translations: texts),
            subjectIn: { language in
                MessageCardSubject.of(
                    message: message, servedText: servedText, translations: texts,
                    viewer: viewer, language: language, quotedAt: quotedAt, quotedMessage: quotedMessage,
                    audioLanguages: served(language),
                    stickerLabel: String(localized: "attachment.sticker", bundle: .main),
                    now: Date()
                )
            },
            handle: handle,
            conversationTitle: conversationTitle,
            accentColor: accentColor,
            quick: quick,
            isEndToEndEncrypted: isEndToEndEncrypted || DeviceTranslationEligibility.isEndToEnd(message, conversationEncryptionMode: nil),
            openPieces: MessageCardExportRequest.opening([message, quotedMessage].compactMap { $0 })
        )
    }

    /// **Le message d'une conversation, tel que son lecteur le lit** : le texte
    /// que le Prisme sert, la citation en mémoire, la piste que la bulle fait
    /// entendre. « Imager » et « Composer » (#23013) partent de la même demande.
    @MainActor
    static func request(message: Message, in viewModel: ConversationViewModel, conversationTitle: String?, accentColor: String, quick: Bool) -> MessageCardExportRequest? {
        let user = AuthManager.shared.currentUser
        return request(
            message: message,
            translations: UnencryptedMessageGate.translations(of: message, in: viewModel),
            servedText: UnencryptedMessageGate.preferredTranslation(of: message, in: viewModel)?.translatedContent,
            viewer: MessageCardSubject.Viewer(id: user?.id ?? "", displayName: user?.displayName, username: user?.username),
            handle: user?.username,
            quotedMessage: message.replyTo.flatMap { reference in viewModel.messages.first { $0.id == reference.messageId } },
            conversationTitle: conversationTitle,
            accentColor: accentColor,
            quick: quick,
            isEndToEndEncrypted: isEndToEndEncrypted(viewModel),
            audioPrism: viewModel.preferredLanguages,
            audioOverride: viewModel.bubbleLanguageSelections[message.id]?.activeDisplayLangCode,
            quotedAudioOverride: message.replyTo.flatMap { viewModel.bubbleLanguageSelections[$0.messageId]?.activeDisplayLangCode }
        )
    }

    /// Le régime que l'appareil retient l'emporte sur celui que le serveur sert (#12949).
    @MainActor
    static func isEndToEndEncrypted(_ viewModel: ConversationViewModel) -> Bool {
        viewModel.startupDependencies.encryptedEra.regime(of: viewModel).isEndToEnd
    }

    static func announceFailure() {
        FeedbackToastManager.shared.showError(
            String(localized: "export.announce.failed", defaultValue: "Impossible de créer l’image", bundle: .main)
        )
    }

    /// **La piste SERVIE de chaque son de la carte** (#8979), par identifiant de
    /// pièce — la loi de la bulle (`AudioTrackLanguageResolver`) : une langue
    /// d'export désigne sa piste traduite (l'original sinon) ; « comme je le
    /// lis » rejoue la bascule du drapeau, puis le Prisme du lecteur. Un son
    /// absent de la table part dans son original.
    ///
    /// Le vocal CITÉ en fait partie (revue #8979) — une réponse texte à un
    /// vocal, c'est ce vocal que la carte fait entendre : en mémoire, avec la
    /// bascule de SON drapeau (`ConversationViewModel+QuotedAudio`) ; hors de
    /// la fenêtre, depuis les pistes que la citation porte, sur le seul Prisme.
    static func servedAudioLanguages(of message: Message, quotedMessage: Message? = nil, exportLanguage: String?,
                                     prism: [String], override: String?, quotedOverride: String? = nil) -> [String: String] {
        var served = servedTracks(of: message.attachments, originalLanguage: message.originalLanguage, override: exportLanguage ?? override, prism: prism)
        guard let reference = message.replyTo else { return served }
        if let quotedMessage, quotedMessage.id == reference.messageId {
            let quoted = servedTracks(of: quotedMessage.attachments, originalLanguage: quotedMessage.originalLanguage,
                                      override: exportLanguage ?? quotedOverride, prism: prism)
            return served.merging(quoted) { own, _ in own }
        }
        guard let attachment = reference.quotedAttachment, attachment.type == .audio,
              let tracks = reference.quotedAudioTracks, !tracks.urlsByLanguage.isEmpty,
              let language = AudioTrackLanguageResolver.resolve(
                  manualOverride: exportLanguage,
                  originalLanguage: tracks.originalLanguage ?? "",
                  preferredLanguages: prism,
                  availableLanguages: Array(tracks.urlsByLanguage.keys)
              ) else { return served }
        served[attachment.id] = served[attachment.id] ?? language
        return served
    }

    private static func servedTracks(of attachments: [MessageAttachment], originalLanguage: String, override: String?, prism: [String]) -> [String: String] {
        let served = attachments.compactMap { attachment -> (String, String)? in
            let available = (attachment.audioTranslations ?? [:])
                .filter { !$0.value.url.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
                .map(\.key)
            guard attachment.type == .audio, !available.isEmpty,
                  let language = AudioTrackLanguageResolver.resolve(
                      manualOverride: override,
                      originalLanguage: originalLanguage,
                      preferredLanguages: prism,
                      availableLanguages: available
                  ) else { return nil }
            return (attachment.id, language)
        }
        return Dictionary(served, uniquingKeysWith: { first, _ in first })
    }

    /// **Un commentaire devient une carte** : le texte que le lecteur a sous
    /// les yeux (`showOriginal` suit la puce de langue de la ligne), son auteur,
    /// ses médias. `nil` pour un commentaire protégé ou vide. Une réponse
    /// emporte sa racine (`quoting`) en citation — l'arbre de réponses (#8709).
    ///
    /// Son vocal part dans la piste que le Prisme du lecteur (`audioPrism`) sert — l'original
    /// quand la ligne montre l'original (#8979).
    static func request(comment: FeedComment, showOriginal: Bool, accentColor: String, viewer: MessageCardSubject.Viewer, handle: String?, quoting root: FeedComment? = nil,
                        audioPrism: [String] = []) -> MessageCardExportRequest? {
        let served = showOriginal ? [:] : servedAudioLanguages(of: comment, prism: audioPrism)
        guard let subject = MessageCardSubject.of(comment: comment, viewer: viewer, showOriginal: showOriginal, quoting: root, audioLanguages: served) else { return nil }
        return MessageCardExportRequest(
            subject: subject,
            languages: [],
            subjectIn: { _ in nil },
            handle: handle,
            conversationTitle: nil,
            accentColor: accentColor,
            quick: false,
            isEndToEndEncrypted: false
        )
    }

    /// **Un commentaire de POST devient une carte composée** (#9686) : le post en
    /// tête et le commentaire, ou — pour une réponse — le fil jusqu'à elle, le
    /// post + la racine + elle, ou les réponses choisies. L'atelier ouvre sur le
    /// mode par défaut et offre les autres au-dessus de l'aperçu. `nil` quand
    /// rien ne s'image (`PostCommentCardComposition` en tient les gardes).
    ///
    /// Le support est un POST ou un RÉEL (`post`) ou une STORY (`story`, #10915) : son
    /// visuel s'imprime en HERO au sommet de la carte, avant tout texte.
    static func request(post: FeedPost?, story: PostCommentCardStory? = nil, comment: FeedComment, thread: [FeedComment], showOriginal: Bool, accentColor: String,
                        viewer: MessageCardSubject.Viewer, handle: String?, audioPrism: [String] = []) -> MessageCardExportRequest? {
        let source = PostCommentCardSource.reading(post: post, target: comment, thread: thread, viewer: viewer, showOriginal: showOriginal, story: story)
        let threadServed = (thread + [comment]).reduce(into: [String: String]()) { languages, item in
            guard !(item.id == comment.id && showOriginal) else { return }
            languages.merge(servedAudioLanguages(of: item, prism: audioPrism)) { own, _ in own }
        }
        let supportServed = post.map { servedAudioLanguages(of: $0.media, originalLanguage: $0.originalLanguage, prism: audioPrism) } ?? [:]
        let served = threadServed.merging(supportServed) { own, _ in own }
        let composition = MessageCardCommentComposition(source: source, audioLanguages: served)
        guard let mode = composition.modes.first,
              let subject = composition.subject(mode: mode, showsPost: mode.showsPostByDefault, chosen: composition.initialChoice)
        else { return nil }
        return MessageCardExportRequest(
            subject: subject,
            languages: [],
            subjectIn: { _ in nil },
            handle: handle,
            conversationTitle: nil,
            accentColor: accentColor,
            quick: false,
            isEndToEndEncrypted: false,
            composition: composition
        )
    }

    /// La piste servie de chaque son d'un commentaire — même loi que celle d'un message.
    static func servedAudioLanguages(of comment: FeedComment, prism: [String]) -> [String: String] {
        servedAudioLanguages(of: comment.media, originalLanguage: comment.originalLanguage, prism: prism)
    }

    /// La piste servie de chaque son de ces médias — celui d'un commentaire, ou celui du post
    /// mis en tête (#11783) : même loi que celle d'un message.
    static func servedAudioLanguages(of media: [FeedMedia], originalLanguage: String?, prism: [String]) -> [String: String] {
        let served = media.compactMap { item -> (String, String)? in
            let available = item.translatedAudios.filter { !$0.url.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }.map(\.targetLanguage)
            guard item.type == .audio, !available.isEmpty,
                  let language = AudioTrackLanguageResolver.resolve(
                      originalLanguage: item.transcription?.language ?? originalLanguage ?? "",
                      preferredLanguages: prism,
                      availableLanguages: available
                  ) else { return nil }
            return (item.id, language)
        }
        return Dictionary(served, uniquingKeysWith: { first, _ in first })
    }
}

/// **Les compositions qu'offre un commentaire de post** (#9686) — la source
/// lue une fois, les modes qu'elle permet, et la carte de chaque choix. Les
/// règles vivent dans `PostCommentCardComposition` (SDK) ; ici, les mots.
struct MessageCardCommentComposition {
    let source: PostCommentCardSource
    /// La piste servie de chaque son du fil, par identifiant de pièce.
    let audioLanguages: [String: String]
    let modes: [PostCommentCardMode]
    let choosable: [FeedComment]
    let initialChoice: Set<String>
    /// « Post en tête » se bascule à part — pour une réponse ; au premier niveau, les deux modes SONT la bascule.
    let offersPostToggle: Bool
    /// Les médias du support que la tête peut montrer (#11783) — photo, vidéo, son.
    let headMedia: [MessageCardSubjectMedia]
    /// Le support existe mais son audience (non publique) le retient : la feuille le DIT (#11783).
    let withheldByAudience: Bool

    init(source: PostCommentCardSource, audioLanguages: [String: String]) {
        self.source = source
        self.audioLanguages = audioLanguages
        modes = PostCommentCardComposition.modes(of: source)
        choosable = PostCommentCardComposition.choosable(of: source)
        initialChoice = PostCommentCardComposition.initialChoice(of: source)
        offersPostToggle = source.target.parentId != nil && PostCommentCardComposition.offersPost(source)
        headMedia = PostCommentCardComposition.headMedia(of: source, audioLanguages: audioLanguages)
        withheldByAudience = PostCommentCardComposition.withheldByAudience(source)
    }

    /// Une barre de composition n'a rien à offrir avec un seul mode et sans bascule.
    var offersChoice: Bool { modes.count > 1 || offersPostToggle }

    /// Choisir le média de tête n'a de sens qu'à partir de deux.
    var offersHeadChoice: Bool { headMedia.count > 1 }

    /// La barre se montre dès qu'elle a quelque chose à offrir ou à dire.
    var showsBar: Bool { offersChoice || offersHeadChoice || withheldByAudience }

    /// Le média de tête par défaut : le premier visuel, à défaut le premier.
    var defaultHeadMediaID: String? {
        (headMedia.first { $0.media.kind.isVisual } ?? headMedia.first)?.media.id
    }

    func subject(mode: PostCommentCardMode, showsPost: Bool, chosen: Set<String>, headMediaID: String? = nil) -> MessageCardSubject? {
        PostCommentCardComposition.subject(
            of: source, mode: mode, showsPost: showsPost, chosen: chosen,
            title: MessageCardExportText.text("export.compose.thread", "Fil de commentaires"),
            foldedLabel: { String(format: MessageCardExportText.text("export.compose.folded", "+%lld réponses"), $0) },
            audioLanguages: audioLanguages,
            headMediaID: headMediaID
        )
    }

    static var withheldNotice: String {
        MessageCardExportText.text("export.compose.withheld",
                                   "Cette publication n’est pas publique : son contenu ne figure pas sur l’image.")
    }

    static var headPickerTitle: String {
        MessageCardExportText.text("export.compose.head", "Média en tête")
    }

    /// Le libellé lu d'un média de tête : « Photo 1 », « Vidéo 2 », « Son 3 ».
    static func headLabel(of kind: MessageCardMediaKind, position: Int) -> String {
        let format: String
        switch kind {
        case .image: format = MessageCardExportText.text("export.compose.head.image", "Photo %lld")
        case .video: format = MessageCardExportText.text("export.compose.head.video", "Vidéo %lld")
        case .audio: format = MessageCardExportText.text("export.compose.head.audio", "Son %lld")
        }
        return String(format: format, position)
    }

    static func label(of mode: PostCommentCardMode) -> String {
        switch mode {
        case .postAndComment: return MessageCardExportText.text("export.compose.postAndComment", "Post + commentaire")
        case .commentAlone: return MessageCardExportText.text("export.compose.commentAlone", "Commentaire seul")
        case .threadToHere: return MessageCardExportText.text("export.compose.threadToHere", "Fil jusqu’ici")
        case .postRootAndReply: return MessageCardExportText.text("export.compose.postRootAndReply", "Post + racine + réponse")
        case .chosenReplies: return MessageCardExportText.text("export.compose.chosenReplies", "Choisir les réponses")
        }
    }

    static var postToggleLabel: String {
        MessageCardExportText.text("export.compose.post", "Post en tête")
    }
}
