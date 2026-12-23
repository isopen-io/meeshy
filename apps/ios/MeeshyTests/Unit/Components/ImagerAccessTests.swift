import XCTest
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// **« Imager » (#8692)** — où l'action se trouve : l'appui long, « Plus… »,
/// le double tap (qui la met à la place de « Composer ») et le (>) qui déplie
/// « Composer » ET « Imager ». Messages et commentaires.
@MainActor
final class ImagerAccessTests: XCTestCase {

    private func ctx(hasText: Bool = true, hasMedia: Bool = false, paintable: Bool = false, isBlurred: Bool = false, isViewOnce: Bool = false) -> MessageMenuContext {
        var context = MessageMenuContext(isMine: false, canEdit: false, canDelete: false,
                                         hasText: hasText, hasMedia: hasMedia, hasTimebasedMedia: false,
                                         isPinned: false, isStarred: false, isEdited: false, hasEditRevisions: false,
                                         isViewOnce: isViewOnce, isBlurred: isBlurred)
        context.hasPaintableMedia = paintable
        return context
    }

    private func actionItems(_ sections: [MoreSection]) -> [MoreItem] {
        sections.flatMap { section -> [MoreItem] in
            if case .actions(let items) = section { return items }
            return []
        }
    }

    // MARK: - Appui long et « Plus… »

    func test_primaryActions_aMediaOnlyMessage_offersImager() {
        XCTAssertTrue(MessageActionResolver.primaryActions(ctx(hasText: false, hasMedia: true, paintable: true)).contains(.exportImage))
        XCTAssertFalse(MessageActionResolver.primaryActions(ctx(hasText: false, hasMedia: true, paintable: false)).contains(.exportImage),
                       "un document seul n'a rien à peindre")
    }

    /// « Partager » a quitté « Plus… » pour la feuille d'envoi (#25346) :
    /// « Imager » suit désormais « Copier », son voisin de sortie.
    func test_moreSections_offersImagerNextToCopy() {
        let items = actionItems(MessageActionResolver.moreSections(ctx()))
        guard let copy = items.firstIndex(of: .copy), let imager = items.firstIndex(of: .imager) else {
            return XCTFail("« Imager » doit figurer dans « Plus… »")
        }
        XCTAssertEqual(imager, copy + 1)
    }

    func test_moreSections_aProtectedMessageNeverOffersImager() {
        XCTAssertFalse(actionItems(MessageActionResolver.moreSections(ctx(isBlurred: true))).contains(.imager))
        XCTAssertFalse(actionItems(MessageActionResolver.moreSections(ctx(isViewOnce: true))).contains(.imager))
        XCTAssertFalse(actionItems(MessageActionResolver.moreSections(ctx(hasText: false, hasMedia: true))).contains(.imager))
    }

    // MARK: - Double tap et (>)

    private func primaires(composer: Bool, imager: Bool, postIt: Bool = false) -> [MessageEditMenuAction] {
        MessageEditMenuAction.primaires(
            messageId: "m1",
            peutEditer: false,
            editer: nil,
            selectionner: { _ in },
            composer: composer ? { _ in } : nil,
            imager: imager ? { _ in } : nil,
            postIt: postIt ? { _ in } : nil,
            repondre: { _ in },
            transferer: { _ in },
            plus: { _ in }
        )
    }

    func test_doubleTap_imagerTakesTheThirdPlace_andTheChevronUnfoldsComposeImagineAndPostIt() {
        let actions = primaires(composer: true, imager: true, postIt: true)
        XCTAssertEqual(actions.map(\.id), ["select", "imagine", "reply", "forward", "create", "more"])
        let create = actions.first { $0.id == "create" }
        XCTAssertEqual(create?.children.map(\.id), ["compose", "imagine", "postIt"])
        XCTAssertTrue(actions.filter { $0.id != "create" }.allSatisfy(\.children.isEmpty))
    }

    func test_doubleTap_withoutPostIt_theChevronStillUnfoldsComposeAndImagine() {
        let create = primaires(composer: true, imager: true).first { $0.id == "create" }
        XCTAssertEqual(create?.children.map(\.id), ["compose", "imagine"])
    }

    func test_doubleTap_aMessageThatCannotBeImaged_keepsPostItThird_withoutChevron() {
        let actions = primaires(composer: false, imager: false, postIt: true)
        XCTAssertEqual(actions.map(\.id), ["select", "postIt", "reply", "forward", "more"])
    }

    func test_doubleTap_withoutPostIt_imagerStaysThird_withoutChevron() {
        let actions = primaires(composer: false, imager: true)
        XCTAssertEqual(actions.map(\.id), ["select", "imagine", "reply", "forward", "more"])
    }

    func test_doubleTap_theChevronEntriesDoWhatTheirNamesSay() {
        var composed: [String] = []
        var imagined: [String] = []
        var posted: [String] = []
        let actions = MessageEditMenuAction.primaires(
            messageId: "m9", peutEditer: false, editer: nil, selectionner: nil,
            composer: { composed.append($0) }, imager: { imagined.append($0) }, postIt: { posted.append($0) },
            repondre: nil, transferer: nil, plus: nil
        )
        actions.first { $0.id == "create" }?.children.forEach { $0.perform() }
        XCTAssertEqual(composed, ["m9"])
        XCTAssertEqual(imagined, ["m9"])
        XCTAssertEqual(posted, ["m9"])
    }

    // MARK: - #23013 — « Composer » pose une carte Imager tirée au hasard

    func test_composeCard_drawsAmongTheFeaturedTemplatesOnly() {
        let tirages = [0.0, 0.2, 0.5, 0.83, 0.999].map { valeur in ComposerCardSeed.pickTemplate { valeur } }
        XCTAssertTrue(tirages.allSatisfy(MessageCardTemplates.featured.contains))
        XCTAssertEqual(tirages.first, MessageCardTemplates.featured.first)
        XCTAssertEqual(tirages.last, MessageCardTemplates.featured.last)
    }

    func test_composeCard_paintsTheChosenTemplate_onTheTextThePrismServes() throws {
        let message = MeeshyMessage(id: "m1", conversationId: "c1", senderId: "u-giulia", content: "Ciao a tutti", originalLanguage: "it", senderName: "Giulia", senderUsername: "giulia.r")
        let request = try XCTUnwrap(MessageCardExportMenu.request(
            message: message, translations: [], servedText: "Salut tout le monde", viewer: viewer(), handle: "moi",
            quotedMessage: nil, conversationTitle: nil, accentColor: "#6366F1", quick: false, isEndToEndEncrypted: false
        ))
        let vedette = MessageCardTemplates.featured[3]
        let input = ComposerCardSeed(request: request, template: vedette).input(media: [])
        XCTAssertEqual(input.template, vedette)
        XCTAssertEqual(input.reply.text, "Salut tout le monde")
    }

    func test_composeCard_seedsAForegroundPNG_andLeavesTheBackgroundToTheCamera() async throws {
        let message = MeeshyMessage(id: "m1", conversationId: "c1", senderId: "u-giulia", content: "On se voit demain ?", originalLanguage: "fr", senderName: "Giulia", senderUsername: "giulia.r")
        let request = try XCTUnwrap(MessageCardExportMenu.request(
            message: message, translations: [], servedText: nil, viewer: viewer(), handle: "moi",
            quotedMessage: nil, conversationTitle: nil, accentColor: "#6366F1", quick: false, isEndToEndEncrypted: false
        ))
        let graine = await ComposerCardSeeding.seed(for: ComposerCardSeed(request: request))
        guard case .foregroundImage(let bitmap, let fichier, let objectId)? = graine?.payload else {
            return XCTFail("la carte doit entrer au premier plan")
        }
        addTeardownBlock { try? FileManager.default.removeItem(at: fichier) }
        XCTAssertEqual(fichier.lastPathComponent, "\(objectId).png", "le canvas relie le bitmap par le nom du fichier")
        XCTAssertTrue(FileManager.default.fileExists(atPath: fichier.path))
        XCTAssertGreaterThan(bitmap.size.width, 0)
        XCTAssertEqual(graine?.origin?.mimeType, "image/png")
    }

    // MARK: - Commentaires

    private func viewer() -> MessageCardSubject.Viewer {
        MessageCardSubject.Viewer(id: "u-me", displayName: "Moi", username: "moi")
    }

    func test_message_imagesTheTextThePrismServes_andOffersItsOriginal() throws {
        let message = MeeshyMessage(id: "m1", conversationId: "c1", senderId: "u-giulia", content: "Ciao a tutti", originalLanguage: "it", senderName: "Giulia", senderUsername: "giulia.r")
        let francais = MessageTranslation(id: "t1", messageId: "m1", sourceLanguage: "it", targetLanguage: "FR", translatedContent: "Salut tout le monde", translationModel: nil, confidenceScore: nil)
        let request = try XCTUnwrap(MessageCardExportMenu.request(
            message: message, translations: [francais], servedText: "Salut tout le monde", viewer: viewer(), handle: "moi",
            quotedMessage: nil, conversationTitle: "Pizza Night 🍕", accentColor: "#6366F1", quick: false, isEndToEndEncrypted: false
        ))
        XCTAssertEqual(request.subject.reply.text, "Salut tout le monde")
        XCTAssertEqual(request.languages.first, "it")
        XCTAssertTrue(request.languages.contains("fr"), "La traduction se range sous son code en minuscules.")
        XCTAssertEqual(request.subjectIn("it")?.reply.text, "Ciao a tutti")
        XCTAssertEqual(request.conversationTitle, "Pizza Night 🍕")
        XCTAssertEqual(request.handle, "moi")
        XCTAssertFalse(request.quick)
    }

    /// Un vocal part dans la piste que la bulle fait entendre — et une langue
    /// d'export choisie fait partir SA piste traduite, sinon l'original (#8979).
    func test_message_aVoiceLeavesInTheTrackTheReaderHears_orInTheExportLanguage() throws {
        let voice = MeeshyMessageAttachment(
            id: "snd", mimeType: "audio/mp4", fileUrl: "https://x/fr.m4a", duration: 12_000,
            transcription: .init(text: "Bonjour à tous.", language: "fr"),
            audioTranslations: ["en": .init(url: "https://x/en.m4a", transcription: "Hello everyone.", durationMs: 9_000)]
        )
        let message = MeeshyMessage(id: "m3", conversationId: "c1", senderId: "u-awa", content: "", originalLanguage: "fr",
                                    attachments: [voice], senderName: "Awa")
        let request = try XCTUnwrap(MessageCardExportMenu.request(
            message: message, translations: [], servedText: nil, viewer: viewer(), handle: "moi",
            quotedMessage: nil, conversationTitle: nil, accentColor: "#6366F1", quick: false, isEndToEndEncrypted: false,
            audioPrism: ["en", "fr"]
        ))
        XCTAssertEqual(request.subject.media.first?.fileURL, "https://x/en.m4a", "le Prisme du lecteur sert la piste anglaise")
        XCTAssertEqual(request.subject.media.first?.media.transcript?.cues.first?.text, "Hello everyone.")
        XCTAssertEqual(request.subjectIn("fr")?.media.first?.fileURL, "https://x/fr.m4a", "la langue d'origine fait partir l'original")
        XCTAssertEqual(request.subjectIn("en")?.media.first?.media.duration, 9)

        let flipped = try XCTUnwrap(MessageCardExportMenu.request(
            message: message, translations: [], servedText: nil, viewer: viewer(), handle: nil,
            quotedMessage: nil, conversationTitle: nil, accentColor: "#6366F1", quick: false, isEndToEndEncrypted: false,
            audioPrism: ["en", "fr"], audioOverride: "fr"
        ))
        XCTAssertEqual(flipped.subject.media.first?.fileURL, "https://x/fr.m4a", "la bascule du drapeau vers l'original est respectée")
    }

    // MARK: - Le vocal CITÉ suit le Prisme (revue #8979)

    private func quotedVoiceMessage() -> MeeshyMessage {
        let voice = MeeshyMessageAttachment(
            id: "q-snd", mimeType: "audio/mp4", fileUrl: "https://x/q-fr.m4a", duration: 12_000,
            transcription: .init(text: "Bonjour à tous.", language: "fr"),
            audioTranslations: ["en": .init(url: "https://x/q-en.m4a", transcription: "Hello everyone.", durationMs: 9_000)]
        )
        return MeeshyMessage(id: "q", conversationId: "c1", senderId: "u-awa", content: "", originalLanguage: "fr", attachments: [voice], senderName: "Awa")
    }

    private func textReplyToAVoice() -> MeeshyMessage {
        var reference = ReplyReference(
            messageId: "q", authorName: "Awa", previewText: "🎤 Message vocal",
            attachmentType: "audio", attachmentId: "q-snd", attachmentFileUrl: "https://x/q-fr.m4a",
            attachmentFacts: ReplyReference.QuotedAttachmentFacts(thumbHash: nil, width: nil, height: nil, durationMs: 12_000, fileSize: nil, pageCount: nil, mimeType: "audio/mp4")
        )
        reference.quotedAudioTracks = .init(originalLanguage: "fr", urlsByLanguage: ["en": "https://x/q-en.m4a"])
        reference.quotedExitNature = .ordinary
        var reply = MeeshyMessage(id: "r", conversationId: "c1", senderId: "u-me", content: "Trop bien !", originalLanguage: "fr", senderName: "Moi")
        reply.replyTo = reference
        return reply
    }

    /// Une réponse TEXTE à un vocal : le son de la carte EST le vocal cité. La
    /// carte et la vidéo portent la piste que la bulle fait entendre — et celle
    /// de la langue d'export quand on en choisit une.
    func test_message_aTextReplyToAVoice_theCardAndTheVideoCarryTheServedTrack() throws {
        let request = try XCTUnwrap(MessageCardExportMenu.request(
            message: textReplyToAVoice(), translations: [], servedText: nil, viewer: viewer(), handle: "moi",
            quotedMessage: quotedVoiceMessage(), conversationTitle: nil, accentColor: "#6366F1", quick: false, isEndToEndEncrypted: false,
            audioPrism: ["en", "fr"]
        ))
        let sound = try XCTUnwrap(request.subject.media.first { $0.media.kind == .audio })
        XCTAssertEqual(sound.fileURL, "https://x/q-en.m4a", "le Prisme du lecteur sert la piste anglaise du vocal cité")
        XCTAssertEqual(sound.media.transcript?.cues.first?.text, "Hello everyone.")
        let english = URL(fileURLWithPath: "/tmp/q-en.m4a")
        let loaded = MessageCardLoadedMedia(pictures: .none, sounds: [
            "https://x/q-fr.m4a": MessageCardLoadedSound(samples: [], duration: 12, file: URL(fileURLWithPath: "/tmp/q-fr.m4a")),
            "https://x/q-en.m4a": MessageCardLoadedSound(samples: [], duration: 9, file: english),
        ])
        XCTAssertEqual(loaded.soundFile(of: request.subject.media), english, "la vidéo fait entendre la piste servie")
        XCTAssertEqual(request.subjectIn("fr")?.media.first?.fileURL, "https://x/q-fr.m4a", "la langue d'export suit le vocal cité")
        XCTAssertEqual(request.subjectIn("en")?.media.first?.fileURL, "https://x/q-en.m4a")

        let flipped = try XCTUnwrap(MessageCardExportMenu.request(
            message: textReplyToAVoice(), translations: [], servedText: nil, viewer: viewer(), handle: "moi",
            quotedMessage: quotedVoiceMessage(), conversationTitle: nil, accentColor: "#6366F1", quick: false, isEndToEndEncrypted: false,
            audioPrism: ["en", "fr"], quotedAudioOverride: "fr"
        ))
        XCTAssertEqual(flipped.subject.media.first?.fileURL, "https://x/q-fr.m4a", "la bascule du drapeau du vocal cité est respectée")
    }

    func test_message_aTextReplyToAVoiceOutOfTheWindow_servesTheTrackTheQuoteCarries() throws {
        let request = try XCTUnwrap(MessageCardExportMenu.request(
            message: textReplyToAVoice(), translations: [], servedText: nil, viewer: viewer(), handle: "moi",
            quotedMessage: nil, conversationTitle: nil, accentColor: "#6366F1", quick: false, isEndToEndEncrypted: false,
            audioPrism: ["en", "fr"]
        ))
        XCTAssertEqual(request.subject.media.first?.fileURL, "https://x/q-en.m4a")
        XCTAssertNil(request.subject.media.first?.media.transcript, "la citation ne porte pas le texte de la piste")
    }

    func test_message_withNothingToPaint_isNeverImaged() {
        let vide = MeeshyMessage(id: "m2", conversationId: "c1", senderId: "u-x", content: "", originalLanguage: "fr")
        XCTAssertNil(MessageCardExportMenu.request(
            message: vide, translations: [], servedText: nil, viewer: viewer(), handle: nil,
            quotedMessage: nil, conversationTitle: nil, accentColor: "#6366F1", quick: false, isEndToEndEncrypted: false
        ))
    }

    func test_comment_imagesTheServedText() {
        let comment = FeedComment(author: "Awa", authorId: "u-awa", authorUsername: "awa", content: "Bonjour", originalLanguage: "fr", translatedContent: "Hello")
        let request = MessageCardExportMenu.request(comment: comment, showOriginal: false, accentColor: "#6366F1", viewer: viewer(), handle: "moi")
        XCTAssertEqual(request?.subject.reply.text, "Hello")
        XCTAssertEqual(request?.handle, "moi")
        XCTAssertEqual(MessageCardExportMenu.request(comment: comment, showOriginal: true, accentColor: "#6366F1", viewer: viewer(), handle: nil)?.subject.reply.text, "Bonjour")
    }

    func test_comment_aProtectedCommentIsNeverImaged() {
        let protections: [MessageEffectFlags] = [.blurred, .viewOnce, .ephemeral]
        for flag in protections {
            let comment = FeedComment(author: "Awa", content: "Secret", effectFlags: Int(flag.rawValue))
            XCTAssertNil(MessageCardExportMenu.request(comment: comment, showOriginal: false, accentColor: "#6366F1", viewer: viewer(), handle: nil), "\(flag)")
        }
    }

    // MARK: - Le média de tête d'un commentaire de post (#11783)

    private static let headPhoto = FeedMedia(id: "pic", type: .image, url: "https://x/p.jpg", width: 1600, height: 900)
    private static let headClip = FeedMedia(id: "vid", type: .video, url: "https://x/v.mp4", thumbnailUrl: "https://x/v.jpg", width: 1080, height: 1920)
    private static let headVoice = FeedMedia(
        id: "aud", type: .audio, url: "https://x/a-fr.m4a", duration: 5,
        transcription: MessageTranscription(attachmentId: "aud", text: "Bonjour", language: "fr", confidence: 0.9, durationMs: 5_000, segments: []),
        translatedAudios: [MessageTranslatedAudio(id: "ta", attachmentId: "aud", targetLanguage: "en", url: "https://x/a-en.m4a",
                                                  transcription: "Hello", durationMs: 4_000, format: "m4a", cloned: false,
                                                  quality: 0.9, ttsModel: "chatterbox", segments: [])]
    )

    private func supportPost(_ media: [FeedMedia], visibility: String = "PUBLIC") -> FeedPost {
        var post = FeedPost(id: "p", author: "Awa", authorId: "awa", authorUsername: "awa", type: "POST",
                            content: "Coucher de soleil", timestamp: Date(), media: media, originalLanguage: "fr")
        post.visibility = visibility
        return post
    }

    private func postComment() -> FeedComment {
        FeedComment(id: "c", author: "Bob", authorId: "bob", authorUsername: "bob", content: "Magnifique", timestamp: Date())
    }

    private func composition(_ post: FeedPost, prism: [String] = []) throws -> MessageCardCommentComposition {
        let request = try XCTUnwrap(MessageCardExportMenu.request(post: post, comment: postComment(), thread: [], showOriginal: false,
                                                                  accentColor: "#6366F1", viewer: viewer(), handle: "moi", audioPrism: prism))
        return try XCTUnwrap(request.composition)
    }

    func test_postComment_offersEachMediaOfThePostForTheHead_andPaintsTheChosenOne() throws {
        let composition = try composition(supportPost([Self.headPhoto, Self.headClip, Self.headVoice]))
        XCTAssertEqual(composition.headMedia.map(\.media.id), ["pic", "vid", "aud"])
        XCTAssertTrue(composition.offersHeadChoice)
        XCTAssertEqual(composition.defaultHeadMediaID, "pic")
        XCTAssertEqual(composition.subject(mode: .postAndComment, showsPost: true, chosen: [])?.heroID, "pic")
        XCTAssertEqual(composition.subject(mode: .postAndComment, showsPost: true, chosen: [], headMediaID: "vid")?.heroID, "vid")
        let sound = composition.subject(mode: .postAndComment, showsPost: true, chosen: [], headMediaID: "aud")
        XCTAssertNil(sound?.heroID)
        XCTAssertEqual(sound?.media.first?.media.kind, .audio)
    }

    func test_postComment_theHeadPickerShows_onlyWhenThePostIsOnTop_andHasSeveralMedia() throws {
        let several = try composition(supportPost([Self.headPhoto, Self.headClip]))
        XCTAssertTrue(MessageCardCompositionBar.showsHeadPicker(offersHeadChoice: several.offersHeadChoice, showsPost: true))
        XCTAssertFalse(MessageCardCompositionBar.showsHeadPicker(offersHeadChoice: several.offersHeadChoice, showsPost: false))
        let single = try composition(supportPost([Self.headPhoto]))
        XCTAssertFalse(single.offersHeadChoice)
        XCTAssertFalse(MessageCardCompositionBar.showsHeadPicker(offersHeadChoice: single.offersHeadChoice, showsPost: true))
    }

    func test_postComment_aFriendsPost_saysItsAudienceWithholdsIt() throws {
        let composition = try composition(supportPost([Self.headPhoto], visibility: "FRIENDS"))
        XCTAssertEqual(composition.modes, [.commentAlone])
        XCTAssertTrue(composition.withheldByAudience)
        XCTAssertTrue(composition.showsBar, "la feuille DIT pourquoi le média manque")
        XCTAssertTrue(composition.headMedia.isEmpty)
        XCTAssertFalse(MessageCardCommentComposition.withheldNotice.isEmpty)
    }

    func test_postComment_aPublicPost_saysNothingAboutItsAudience() throws {
        XCTAssertFalse(try composition(supportPost([Self.headPhoto])).withheldByAudience)
    }

    func test_postComment_theSoundOfThePostHeadsInTheTrackTheReaderHears() throws {
        let composition = try composition(supportPost([Self.headVoice]), prism: ["en", "fr"])
        let subject = try XCTUnwrap(composition.subject(mode: .postAndComment, showsPost: true, chosen: []))
        XCTAssertEqual(subject.media.first?.fileURL, "https://x/a-en.m4a", "le Prisme du lecteur sert la piste anglaise du son du post")
    }

    func test_postComment_aHeadMediaIsNamedByItsKindAndPosition() {
        XCTAssertFalse(MessageCardCommentComposition.headLabel(of: .image, position: 1).isEmpty)
        XCTAssertTrue(MessageCardCommentComposition.headLabel(of: .audio, position: 3).contains("3"))
    }
}
