import XCTest
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// A comment reads tier by tier (#24936, #26425): the author and « … », the time
/// under the name; the text under the avatar; « Voir en français » at the foot of
/// that text when it translates; then the reactions on the leading edge and Reply,
/// its legend, then the wand on the trailing edge.
@MainActor
final class CommentRowAnatomyTests: XCTestCase {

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

    func test_tiers_withATranslationToOffer_theMarkFollowsTheBody_beforeTheActions() {
        XCTAssertEqual(CommentRowAnatomy.tiers(showsTranslation: true), [.identity, .body, .translation, .actions])
    }

    func test_tiers_nothingToTranslate_identityThenBodyThenActions_withoutAnEmptyTier() {
        XCTAssertEqual(CommentRowAnatomy.tiers(showsTranslation: false), [.identity, .body, .actions])
    }

    func test_nameLine_nameThenTheMoreMenuAtTheTrailingEdge() {
        XCTAssertEqual(CommentRowAnatomy.nameLine, [.name, .spacer, .more])
    }

    // MARK: - What gives a comment its translation tier (#26425)

    private static func makeTranslation() -> SocialTranslation {
        let reader = MeeshyUser(id: "lecteur", username: "lecteur", systemLanguage: "fr", deviceLocale: "fr")
        return SocialTranslation(
            center: .isolated(),
            store: TranslationDisplayStore(suiteName: "meeshy.tests.comment-anatomy.\(UUID().uuidString)"),
            socket: MockSocialSocket(), reader: { reader }, interfaceLanguage: { "fr" }, reread: { _, _ in nil }
        )
    }

    private func tiers(of comment: FeedComment) -> [CommentRowAnatomy.Tier] {
        let content = TranslatableContent(comment: comment, postId: "p1")
        return CommentRowAnatomy.tiers(showsTranslation: Self.makeTranslation().offersMark(for: content))
    }

    func test_aCommentInALanguageTheReaderDoesNotRead_carriesTheMarkUnderItsText() {
        let comment = FeedComment(id: "c1", author: "Lucía", authorId: "u1", content: "Hola a todos", originalLanguage: "es")

        XCTAssertEqual(tiers(of: comment), [.identity, .body, .translation, .actions])
    }

    func test_aVoiceCommentWithoutText_carriesNoOrphanMark() {
        let voice = FeedComment(id: "c2", author: "Lucía", authorId: "u1", content: "", originalLanguage: "es",
                                media: [FeedMedia(id: "m1", type: .audio)])

        XCTAssertEqual(tiers(of: voice), [.identity, .body, .actions])
    }

    func test_aCommentTheReaderAlreadyReads_carriesNoMark() {
        let comment = FeedComment(id: "c3", author: "Awa", authorId: "u2", content: "Salut à tous", originalLanguage: "fr")

        XCTAssertEqual(tiers(of: comment), [.identity, .body, .actions])
    }

    func test_aRowWithNothingTranslatable_offersNoMark() {
        XCTAssertFalse(Self.makeTranslation().offersMark(for: nil))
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

    // MARK: - The rows obey the anatomy (source guard)

    private func source(_ name: String) throws -> String {
        AppSourceGuard.stripComments(try MyStoriesSourceCorpus.text(of: AppSourceGuard.featureViewPath(name)))
    }

    private static let rows = ["CommentRowView.swift", "StoryCommentRowView.swift"]

    func test_bothRows_layTheirTiersAndLinesThroughTheAnatomy() throws {
        for row in Self.rows {
            let text = try source(row)
            XCTAssertTrue(text.contains("ForEach(CommentRowAnatomy.tiers(showsTranslation:"), "\(row) : les étages suivent la loi")
            XCTAssertTrue(text.contains("CommentIdentityLine("), "\(row) : l'auteur et « … » sur une ligne")
            XCTAssertTrue(text.contains("CommentActionLine("), "\(row) : réactions à gauche, Répondre et la baguette à droite")
            XCTAssertTrue(text.contains("CommentRowAnatomy.displayName(comment.author)"), "\(row) : le nom est tronqué à 18")
        }
        let parts = try source("CommentRowParts.swift")
        XCTAssertTrue(parts.contains("ForEach(CommentRowAnatomy.nameLine"))
        XCTAssertTrue(parts.contains("ForEach(CommentRowAnatomy.trailingActions(showsSeeReplies:"))
    }

    func test_bothRows_followTheirTranslation_andOpenItsSheet() throws {
        for row in Self.rows {
            XCTAssertTrue(try source(row).contains(".modifier(SocialTranslated("), "\(row) : la rangée suit et porte sa feuille")
        }
    }

    /// #26425 — la marque est au pied du texte, avant « Répondre » : la ligne de l'auteur ne la porte plus.
    func test_bothRows_mountTheOneMarkInItsOwnTier_neverUnderTheName() throws {
        for row in Self.rows {
            let text = try source(row)
            XCTAssertEqual(AppSourceGuard.occurrences(ofIdentifier: "SocialTranslationMark", in: text), 1,
                           "\(row) : une seule marque par commentaire, celle du kit")
            XCTAssertTrue(text.contains("case .translation: translationTier"), "\(row) : la marque a son étage")
            let tier = try XCTUnwrap(text.range(of: "var translationTier: some View"), "\(row) : l'étage de la marque")
            let mark = try XCTUnwrap(text.range(of: "SocialTranslationMark("))
            XCTAssertLessThan(tier.lowerBound, mark.lowerBound, "\(row) : la marque n'est montée que par son étage")
            XCTAssertTrue(text.contains("translation.offersMark(for: translatable)"),
                          "\(row) : sans rien à traduire, l'étage n'existe pas")
        }
        let parts = try source("CommentRowParts.swift")
        XCTAssertFalse(parts.contains("SocialTranslationMark("), "la ligne de l'auteur ne porte plus la marque")
        XCTAssertFalse(parts.contains("CommentMetaLine"), "sous le nom, il ne reste que l'heure")
    }

    /// Les réactions débordent de `rowTrim` au-dessus de leur rangée : la marque, posée juste au-dessus, garde cet
    /// écart pour qu'un toucher sur son verbe ne parte pas en réaction.
    func test_theMark_staysClearOfTheReactionsTouchArea() throws {
        XCTAssertEqual(MeeshySpacing.xs + CommentReactionBar.clearanceAbove, CommentReactionBar.rowTrim)
        for row in Self.rows {
            let text = try source(row)
            let tiers = try XCTUnwrap(text.range(of: "ForEach(CommentRowAnatomy.tiers("))
            XCTAssertTrue(text[..<tiers.lowerBound].trimmingCharacters(in: .whitespacesAndNewlines)
                            .hasSuffix("VStack(alignment: .leading, spacing: MeeshySpacing.xs) {"),
                          "\(row) : l'écart entre étages est celui que la garde complète")
            XCTAssertTrue(text.contains(".padding(.bottom, CommentReactionBar.clearanceAbove)"), "\(row) : la marque garde son pied libre")
        }
    }

    /// Le texte d'un commentaire de story en cours de modification n'est plus à l'écran : pas de marque sous l'éditeur.
    func test_storyRow_hidesTheMarkWhileItsTextIsBeingEdited() throws {
        XCTAssertTrue(try source("StoryCommentRowView.swift").contains("!isEditing && translation.offersMark(for: translatable)"))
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
