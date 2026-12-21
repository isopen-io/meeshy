import XCTest
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// A comment reads in three tiers (#24936): the author and « … », then the time ·
/// the flags · translate; the text under the avatar; then the reactions on the
/// leading edge and Reply, its legend, then the wand on the trailing edge.
@MainActor
final class CommentRowAnatomyTests: XCTestCase {

    private static func comment(content: String = "Hello", originalLanguage: String? = "en",
                                translatedContent: String? = nil,
                                translations: [String: PostTranslation]? = nil) -> FeedComment {
        FeedComment(id: "c1", author: "Awa", authorId: "u-awa", content: content,
                    originalLanguage: originalLanguage, translatedContent: translatedContent,
                    translations: translations)
    }

    // MARK: - The name

    func test_displayName_withinTheLimit_isUnchanged() {
        XCTAssertEqual(CommentRowAnatomy.displayName("Awa Ndiaye"), "Awa Ndiaye")
    }

    func test_displayName_exactlyEighteen_isUnchanged() {
        let name = String(repeating: "a", count: 18)
        XCTAssertEqual(CommentRowAnatomy.displayName(name), name)
    }

    func test_displayName_beyondEighteen_keepsEighteenThenEllipsis() {
        XCTAssertEqual(CommentRowAnatomy.displayName("Jean-Christophe Dupont-Martin"), "Jean-Christophe Du…")
    }

    func test_displayName_countsGraphemes_notBytesNorScalars() {
        let family = "👩‍👩‍👧‍👦"
        let name = String(repeating: family, count: 20)
        let shown = CommentRowAnatomy.displayName(name)
        XCTAssertEqual(shown, String(repeating: family, count: 18) + "…")
        XCTAssertEqual(CommentRowAnatomy.displayName("Hélène-Émilie Lefèvre"), "Hélène-Émilie Lefè…")
        let decomposed = "E\u{0301}" + String(repeating: "e", count: 17)
        XCTAssertEqual(CommentRowAnatomy.displayName(decomposed), decomposed)
    }

    func test_displayName_cutOnASpace_dropsTheSpaceBeforeTheEllipsis() {
        XCTAssertEqual(CommentRowAnatomy.displayName("Marie-Josephine Al Fassi"), "Marie-Josephine Al…")
        XCTAssertEqual(CommentRowAnatomy.displayName("Abdoulaye Mamadou Konaté"), "Abdoulaye Mamadou…")
    }

    // MARK: - The tiers

    func test_tiers_identityThenBodyThenActions() {
        XCTAssertEqual(CommentRowAnatomy.tiers, [.identity, .body, .actions])
    }

    func test_nameLine_nameThenTheMoreMenuAtTheTrailingEdge() {
        XCTAssertEqual(CommentRowAnatomy.nameLine, [.name, .spacer, .more])
    }

    func test_metaLine_withFlags_timeDotFlagsThenTranslateLast() {
        XCTAssertEqual(CommentRowAnatomy.metaLine(showsFlags: true, showsTranslate: true),
                       [.time, .dot, .flags, .translate])
    }

    func test_metaLine_withoutFlags_timeDotThenTranslate() {
        XCTAssertEqual(CommentRowAnatomy.metaLine(showsFlags: false, showsTranslate: true), [.time, .dot, .translate])
    }

    func test_metaLine_flagsWithoutTranslate_timeDotFlags() {
        XCTAssertEqual(CommentRowAnatomy.metaLine(showsFlags: true, showsTranslate: false), [.time, .dot, .flags])
    }

    func test_metaLine_nothingAfterTheTime_timeAloneWithoutDot() {
        XCTAssertEqual(CommentRowAnatomy.metaLine(showsFlags: false, showsTranslate: false), [.time])
    }

    func test_actions_reactionsLead() {
        XCTAssertEqual(CommentRowAnatomy.leadingActions, [.reactions])
    }

    func test_trailingActions_replyThenTheWandLast() {
        XCTAssertEqual(CommentRowAnatomy.trailingActions(showsSeeReplies: false), [.reply, .imager])
    }

    func test_trailingActions_withHiddenReplies_seeRepliesFollowsReply_beforeTheWand() {
        XCTAssertEqual(CommentRowAnatomy.trailingActions(showsSeeReplies: true), [.reply, .seeReplies, .imager])
    }

    // MARK: - The translation choice

    func test_text_chosenLanguage_servesItsTranslation() {
        let comment = Self.comment(translatedContent: "Bonjour",
                                   translations: ["fr": PostTranslation(text: "Bonjour"), "es": PostTranslation(text: "Hola")])
        XCTAssertEqual(CommentTranslationChoice.text(of: comment, chosen: "es", showOriginal: false), "Hola")
        XCTAssertEqual(CommentTranslationChoice.text(of: comment, chosen: "ES", showOriginal: false), "Hola")
    }

    func test_text_noChoice_servesThePrism() {
        let comment = Self.comment(translatedContent: "Bonjour", translations: ["fr": PostTranslation(text: "Bonjour")])
        XCTAssertEqual(CommentTranslationChoice.text(of: comment, chosen: nil, showOriginal: false), "Bonjour")
    }

    func test_text_original_winsOverAChoice() {
        let comment = Self.comment(translations: ["es": PostTranslation(text: "Hola")])
        XCTAssertEqual(CommentTranslationChoice.text(of: comment, chosen: "es", showOriginal: true), "Hello")
    }

    func test_text_choiceWithoutItsTranslation_fallsBackToThePrism() {
        let comment = Self.comment(translatedContent: "Bonjour", translations: ["fr": PostTranslation(text: "Bonjour")])
        XCTAssertEqual(CommentTranslationChoice.text(of: comment, chosen: "de", showOriginal: false), "Bonjour")
    }

    func test_translatedLanguage_choiceNamesTheSecondFlag() {
        let comment = Self.comment(translations: ["es": PostTranslation(text: "Hola")])
        XCTAssertEqual(CommentTranslationChoice.translatedLanguage(of: comment, chosen: "es", readerLanguages: ["fr"]), "es")
    }

    func test_translatedLanguage_servedTranslation_namesTheServedRank() {
        let comment = Self.comment(translatedContent: "Hola", translations: ["es": PostTranslation(text: "Hola")])
        XCTAssertEqual(CommentTranslationChoice.translatedLanguage(of: comment, chosen: nil, readerLanguages: ["fr", "es"]), "es")
    }

    func test_translatedLanguage_nothingTranslated_isNil() {
        XCTAssertNil(CommentTranslationChoice.translatedLanguage(of: Self.comment(), chosen: nil, readerLanguages: ["fr"]))
    }

    func test_translations_everyServedLanguage_inTheSheetShape_sorted() {
        let comment = Self.comment(translations: ["fr": PostTranslation(text: "Bonjour"), "es": PostTranslation(text: "Hola")])
        let rows = CommentTranslationChoice.translations(of: comment, readerLanguages: ["fr"])
        XCTAssertEqual(rows.map(\.targetLanguage), ["es", "fr"])
        XCTAssertEqual(rows.map(\.translatedContent), ["Hola", "Bonjour"])
        XCTAssertEqual(rows.map(\.sourceLanguage), ["en", "en"])
        XCTAssertEqual(rows.map(\.messageId), ["c1", "c1"])
    }

    func test_translations_cacheWithoutTheMap_keepsTheServedTranslation() {
        let comment = Self.comment(translatedContent: "Bonjour")
        let rows = CommentTranslationChoice.translations(of: comment, readerLanguages: ["fr"])
        XCTAssertEqual(rows.map(\.targetLanguage), ["fr"])
        XCTAssertEqual(rows.map(\.translatedContent), ["Bonjour"])
    }

    func test_offersSheet_whenTheLanguageIsKnown_orATranslationExists() {
        XCTAssertTrue(CommentTranslationChoice.offersSheet(Self.comment()))
        XCTAssertTrue(CommentTranslationChoice.offersSheet(
            Self.comment(originalLanguage: nil, translations: ["fr": PostTranslation(text: "Bonjour")])))
        XCTAssertFalse(CommentTranslationChoice.offersSheet(Self.comment(originalLanguage: nil)))
        XCTAssertFalse(CommentTranslationChoice.offersSheet(Self.comment(originalLanguage: " ")))
    }

    // MARK: - The rows obey the anatomy (source guard)

    private func source(_ name: String) throws -> String {
        AppSourceGuard.stripComments(try MyStoriesSourceCorpus.text(of: AppSourceGuard.featureViewPath(name)))
    }

    private static let rows = ["CommentRowView.swift", "StoryCommentRowView.swift"]

    func test_bothRows_layTheirTiersAndLinesThroughTheAnatomy() throws {
        for row in Self.rows {
            let text = try source(row)
            XCTAssertTrue(text.contains("ForEach(CommentRowAnatomy.tiers"), "\(row) : les étages suivent la loi")
            XCTAssertTrue(text.contains("CommentIdentityLine("), "\(row) : l'auteur et « … » sur une ligne")
            XCTAssertTrue(text.contains("CommentMetaLine("), "\(row) : l'heure, les drapeaux et traduire sous le nom")
            XCTAssertTrue(text.contains("CommentActionLine("), "\(row) : réactions à gauche, Répondre et la baguette à droite")
            XCTAssertTrue(text.contains("CommentRowAnatomy.displayName(comment.author)"), "\(row) : le nom est tronqué à 18")
        }
        let parts = try source("CommentRowParts.swift")
        XCTAssertTrue(parts.contains("ForEach(CommentRowAnatomy.nameLine"))
        XCTAssertTrue(parts.contains("ForEach(CommentRowAnatomy.metaLine(showsFlags:"))
        XCTAssertTrue(parts.contains("ForEach(CommentRowAnatomy.trailingActions(showsSeeReplies:"))
    }

    func test_theTranslateIcon_opensTheCommentTranslationSheet() throws {
        let parts = try source("CommentRowParts.swift")
        XCTAssertTrue(parts.contains("TranslationsBadge(metrics: metrics, action: onOpenTranslations)"),
                      "l'icône traduire est un contrôle qui ouvre la feuille")
        for row in Self.rows {
            let text = try source(row)
            XCTAssertTrue(text.contains("onOpenTranslations: translationOpener"), "\(row) : l'icône est branchée")
            XCTAssertTrue(text.contains(".sheet(isPresented: $translationSheetOpen)"), "\(row) : la feuille se présente")
            XCTAssertTrue(text.contains("CommentTranslationSheet("), "\(row) : c'est la feuille des traductions")
        }
        let sheet = try source("CommentTranslationSheet.swift")
        XCTAssertTrue(sheet.contains("MessageLanguageDetailView("), "la feuille réutilise celle des messages")
        XCTAssertTrue(sheet.contains("onRequestTextTranslation:"), "une langue absente se demande depuis la feuille")
        XCTAssertTrue(sheet.contains("fetchesMessageTranslations: false"), "un commentaire n'est pas un message")
    }

    func test_storyHost_wiresTheTranslationRequest() throws {
        let host = try source("StoryViewerView+CommentMenu.swift")
        XCTAssertTrue(host.contains("onRequestTranslation: CommentSheetRules.translationRequester(postId: currentStory?.id, commentId: comment.id)"))
        XCTAssertNil(CommentSheetRules.translationRequester(postId: nil, commentId: "c1"), "sans story, rien à demander")
    }

    func test_bothRows_repaintWhenATranslationArrives() throws {
        for row in Self.rows {
            XCTAssertTrue(try source(row).contains("lhs.comment.translations?.mapValues(\\.text) == rhs.comment.translations?.mapValues(\\.text)"),
                          "\(row) : une langue demandée depuis la feuille doit atteindre la ligne")
        }
    }

    // MARK: - L'avatar de l'auteur, comme partout (#24936)

    func test_postCommentContext_drawsTheStoryRingAndTheMood_andTakesTheTouch() {
        XCTAssertTrue(AvatarContext.postComment.showsStoryRing, "l'anneau de stories se dessine sur l'avatar d'un commentaire")
        XCTAssertTrue(AvatarContext.postComment.showsMoodBadge, "l'humeur se pose sur l'avatar d'un commentaire")
        XCTAssertTrue(AvatarContext.postComment.isTappable, "toucher l'avatar suit la loi de la personne")
        XCTAssertFalse(AvatarContext.postComment.animatesStoryRing, "une liste ne fait pas tourner ses anneaux")
    }

    func test_personId_knownAccount_isTheAuthor() {
        XCTAssertEqual(CommentAuthorAvatar.personId(of: makeComment(authorId: "u42")), "u42")
    }

    func test_personId_noAccount_isNil() {
        XCTAssertNil(CommentAuthorAvatar.personId(of: makeComment(authorId: "")), "sans compte, aucun menu de personne")
    }

    func test_commentAvatar_carriesPresenceMoodCircleAndStories() throws {
        let avatar = try source("CommentAuthorAvatar.swift")
        let wrapper = try XCTUnwrap(avatar.range(of: "LivePresence { MeeshyAvatar("), "la présence se repeint en direct")
        let presence = try XCTUnwrap(avatar.range(of: "presenceState: PresenceManager.shared.knownPresenceState(for: comment.authorId)"))
        XCTAssertLessThan(wrapper.lowerBound, presence.lowerBound)
        for wiring in ["context: .postComment", "storyState: storyState", "moodEmoji: moodEmoji", "ring: comment.authorRing",
                       "circleUserId: comment.authorId", "personId: Self.personId(of: comment)",
                       "onViewProfile: onViewProfile", "onMoodTap: onMoodTap"] {
            XCTAssertTrue(avatar.contains(wiring), "l'avatar d'un commentaire reçoit \(wiring)")
        }
        for row in Self.rows {
            XCTAssertTrue(try source(row).contains("CommentAuthorAvatar("), "\(row) : l'avatar commun")
        }
    }

    func test_bothRows_feedTheMoodAndTheRingFromTheSameSources() throws {
        let post = try source("CommentRowView.swift")
        XCTAssertTrue(post.contains("moodEmoji: moodEmoji, storyState: storyState"), "les hôtes résolvent humeur et anneau")
        XCTAssertTrue(post.contains("onMoodTap: moodTapResolver?(comment.authorId)"))
        XCTAssertTrue(post.contains("lhs.moodEmoji == rhs.moodEmoji"), "une humeur changée repeint la ligne")
        XCTAssertTrue(post.contains("lhs.storyState == rhs.storyState"), "une story vue repeint l'anneau")
        let story = try source("StoryCommentRowView.swift")
        for wiring in ["moodEmoji: moodEmojiResolver?(comment.authorId)",
                       "storyState: storyRingResolver?(comment.authorId) ?? .none",
                       "onMoodTap: moodTapResolver?(comment.authorId)"] {
            XCTAssertTrue(story.contains(wiring), "le lecteur de stories : \(wiring)")
        }
    }

    // MARK: - La décoration de l'auteur (#24936)

    private static let ring = ServedProfileDecorItem(pack: "contours-essentiels", item: "filet", origin: .builtin)
    private static let servedComment = #"{"id":"c9","content":"salut","createdAt":"2026-01-01T00:00:00.000Z","author":{"id":"u1","username":"ana","profileDecor":{"avatarRing":{"pack":"contours-essentiels","item":"filet","origin":"builtin"}}}}"#

    func test_servedComment_carriesTheAuthorDecoration() {
        let api: APIPostComment = JSONStub.decode(Self.servedComment)
        XCTAssertEqual(FeedComment(api: api, preferredLanguages: ["fr"]).authorRing, Self.ring)
    }

    func test_sentComment_keepsTheServedDecoration() {
        let api: APIPostComment = JSONStub.decode(Self.servedComment)
        let sent = FeedComment(sent: api, parentId: nil, effectFlags: nil, quoted: nil)
        XCTAssertEqual(sent.authorRing, Self.ring, "le commentaire que je viens d'envoyer garde mon cadre")
    }

    func test_optimisticComment_wearsMyDecoration() {
        let me = MeeshyUser(id: "me", username: "moi", profileDecor: ServedProfileDecor(avatarRing: Self.ring))
        let optimistic = FeedComment.optimistic(id: "cmid", by: me, content: "hi", parentId: nil,
                                                effectFlags: nil, originalLanguage: "fr")
        XCTAssertEqual(optimistic.authorRing, Self.ring, "mon commentaire porte mon cadre dès l'envoi")
    }

    /// Tous les cadres du catalogue, films compris, à la taille d'un avatar de
    /// commentaire : la loi les tient dans leur boîte normalisée, et cette
    /// boîte tient dans la ligne du nom sans mordre sur le liseré ni le nom.
    func test_everyCatalogDecoration_staysInsideTheCommentRow() {
        let footprint = AvatarContext.postComment.size
        let designs = AvatarRingCatalog.shared.packs.flatMap(\.rings)
        XCTAssertFalse(designs.isEmpty, "le catalogue des cadres se lit")
        for design in designs {
            let painted = AvatarRingLayout.make(design, avatarSize: footprint).paintedSide
            XCTAssertLessThanOrEqual(painted, MeeshyControlSize.tapTarget,
                                     "\(design.id) : le cadre tient dans la hauteur de la ligne du nom")
            XCTAssertLessThanOrEqual((painted - footprint) / 2, MeeshySpacing.sm,
                                     "\(design.id) : le cadre ne mord ni sur le liseré ni sur le nom")
        }
    }

    func test_bothRows_repaintWhenTheAuthorDecorationArrives() throws {
        for row in Self.rows {
            XCTAssertTrue(try source(row).contains("lhs.comment.authorRing == rhs.comment.authorRing"),
                          "\(row) : le cadre servi au rapprochement atteint l'avatar")
        }
    }

    private func makeComment(authorId: String) -> FeedComment {
        FeedComment(id: "c1", author: "Awa", authorId: authorId, content: "Salut")
    }
}
