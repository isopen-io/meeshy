import XCTest
import CoreGraphics
import MeeshySDK
@testable import Meeshy

/// Hauteur du média d'une carte de POST — carte non immersive : le texte est
/// affiché, puis le média.
///
/// Le défaut corrigé le 2026-08-10 : `mediaPreview` imposait
/// `.frame(height: 220)` par-dessus une cellule qui calculait déjà sa hauteur
/// depuis le ratio source. Les deux se contredisaient et un clip vertical
/// s'affichait en timbre-poste letterboxé au centre de la carte.
final class FeedPostCardLayoutTests: XCTestCase {

    private let cardWidth: CGFloat = 400

    func test_postCardMediaHeight_portrait_isCappedAtMaxTallRatio() {
        // 9:16 → ratio h/w = 1.78, au-dessus du plafond 1.4.
        // C'est LE cas cassé : le clip vertical letterboxait.
        let h = postCardMediaHeight(mediaWidth: 1080, mediaHeight: 1920, cardWidth: cardWidth)
        XCTAssertEqual(h, 560) // 400 × 1.4
    }

    func test_postCardMediaHeight_landscape_isFlooredAtMinRatio() {
        // 16:9 → ratio h/w = 0.5625, sous le plancher 0.75.
        let h = postCardMediaHeight(mediaWidth: 1920, mediaHeight: 1080, cardWidth: cardWidth)
        XCTAssertEqual(h, 300) // 400 × 0.75
    }

    func test_postCardMediaHeight_squareIsInsideBounds_usesSourceRatio() {
        let h = postCardMediaHeight(mediaWidth: 1000, mediaHeight: 1000, cardWidth: cardWidth)
        XCTAssertEqual(h, 400) // 400 × 1.0
    }

    func test_postCardMediaHeight_fourFive_usesSourceRatio() {
        // 4:5 → 1.25, dans les bornes : ni rogné ni étiré.
        let h = postCardMediaHeight(mediaWidth: 1080, mediaHeight: 1350, cardWidth: cardWidth)
        XCTAssertEqual(h, 500) // 400 × 1.25
    }

    func test_postCardMediaHeight_unknownDimensions_fallsBackToMinRatio() {
        XCTAssertEqual(postCardMediaHeight(mediaWidth: nil, mediaHeight: nil, cardWidth: cardWidth), 300)
    }

    func test_postCardMediaHeight_zeroDimensions_fallsBackToMinRatio() {
        XCTAssertEqual(postCardMediaHeight(mediaWidth: 0, mediaHeight: 0, cardWidth: cardWidth), 300)
    }
}

/// **Ce que l'égalité de la carte voit de ce qui se TRADUIT** (#6560).
///
/// Recette staging du 2026-09-14 : une traduction de LÉGENDE de média reçue par
/// la socket atteignait le store du fil, et le plein écran de scène, monté par
/// la carte, ne la montrait pas — `FeedPostCard.==` comptait les traductions du
/// POST et rien des médias, donc `.equatable()` gardait la carte telle quelle.
final class FeedPostCardTranslatableSignatureTests: XCTestCase {

    private func post(captionTranslations: [String: String]? = nil,
                      caption: String? = "Caption test",
                      postTranslations: [String: PostTranslation]? = nil) -> FeedPost {
        FeedPost(
            id: "p1", author: "alice", authorId: "a1",
            content: "Contenu du post",
            media: [FeedMedia(id: "m1", type: .image, caption: caption,
                              captionLanguage: "en", captionTranslations: captionTranslations)],
            translations: postTranslations
        )
    }

    func test_uneTraductionDeLegendeArrivee_changeLaSignature() {
        XCTAssertNotEqual(
            FeedPostCard.translatableSignature(of: post(captionTranslations: ["fr": "Légende"])),
            FeedPostCard.translatableSignature(of: post(captionTranslations: ["fr": "Légende", "zh": "标题"]))
        )
    }

    func test_uneLegendeModifiee_changeLaSignature() {
        XCTAssertNotEqual(
            FeedPostCard.translatableSignature(of: post(caption: "Avant")),
            FeedPostCard.translatableSignature(of: post(caption: "Après"))
        )
    }

    func test_uneTraductionDuPostArrivee_changeToujoursLaSignature() {
        XCTAssertNotEqual(
            FeedPostCard.translatableSignature(of: post()),
            FeedPostCard.translatableSignature(of: post(postTranslations: ["en": PostTranslation(text: "Post content")]))
        )
    }

    func test_deuxPostsIdentiques_ontLaMemeSignature() {
        XCTAssertEqual(
            FeedPostCard.translatableSignature(of: post(captionTranslations: ["fr": "Légende"])),
            FeedPostCard.translatableSignature(of: post(captionTranslations: ["fr": "Légende"]))
        )
    }

    /// L'égalité de la carte passe par la signature — sinon la règle testée
    /// ci-dessus ne gouvernerait aucun rendu.
    func test_legaliteDeLaCarte_compareLaSignature() throws {
        let fichier = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Main/Views/FeedPostCard.swift")
        let code = try String(contentsOf: fichier, encoding: .utf8)
        let debut = try XCTUnwrap(code.range(of: "extension FeedPostCard: Equatable"), "L'égalité de la carte a disparu.")
        let egalite = String(code[debut.lowerBound...].prefix(2400))
        XCTAssertTrue(egalite.contains("Self.translatableSignature(of: lhs.post) == Self.translatableSignature(of: rhs.post)"),
                      "L'égalité de la carte ignore ce qui se traduit : une légende traduite en direct ne redessine rien.")
    }

    /// #10325 — un original que la modération met hors ligne repart en
    /// `repostOf: null` au rafraîchissement : si l'égalité ne voit ni la source
    /// servie ni son indisponibilité, `.equatable()` garde la carte et le
    /// contenu retenu reste affiché chez le reposteur.
    func test_legaliteDeLaCarte_voitLaSourceDeLaRepublication() throws {
        let fichier = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Main/Views/FeedPostCard.swift")
        let code = try String(contentsOf: fichier, encoding: .utf8)
        let debut = try XCTUnwrap(code.range(of: "extension FeedPostCard: Equatable"), "L'égalité de la carte a disparu.")
        let egalite = String(code[debut.lowerBound...].prefix(2800))
        XCTAssertTrue(egalite.contains("lhs.post.repost?.id == rhs.post.repost?.id"),
                      "L'égalité de la carte ignore la source servie : un original retiré reste affiché.")
        XCTAssertTrue(egalite.contains("lhs.post.isRepostSourceUnavailable == rhs.post.isRepostSourceUnavailable"),
                      "L'égalité de la carte ignore « publication d'origine indisponible ».")
    }
}

/// **Le pied du texte d'une publication** (#26425, loi 2 de `docs/product/traduction-vue-finale.md`) : la marque de
/// traduction est SOUS le texte qu'elle traduit, sur la carte du fil comme au détail ; texte replié, elle est sur la
/// ligne de « voir plus ». L'en-tête ne la porte plus.
@MainActor
final class PostTextFootTests: XCTestCase {

    // MARK: - La loi

    func test_line_foldedTextThatTranslates_seeMoreThenTheMark_onOneLine() {
        XCTAssertEqual(PostTextFoot.line(isFoldable: true, showsTranslation: true), [.fold, .translate])
    }

    func test_line_shortTextThatTranslates_theMarkAlone() {
        XCTAssertEqual(PostTextFoot.line(isFoldable: false, showsTranslation: true), [.translate])
    }

    func test_line_foldedTextTheReaderReads_seeMoreAlone() {
        XCTAssertEqual(PostTextFoot.line(isFoldable: true, showsTranslation: false), [.fold])
    }

    func test_line_nothingToFoldNorToTranslate_isEmpty() {
        XCTAssertEqual(PostTextFoot.line(isFoldable: false, showsTranslation: false), [])
    }

    /// Sur la carte, « voir moins » ne part pas quand la version choisie tient sans repli : la marque s'y ajoute, elle
    /// ne retire rien de ce que la carte montrait avant elle.
    func test_foldsOnCard_anExpandedText_keepsSeeLess_evenWhenTheShownVersionIsShort() {
        XCTAssertTrue(PostTextFoot.foldsOnCard(isTruncated: false, isExpanded: true))
        XCTAssertTrue(PostTextFoot.foldsOnCard(isTruncated: true, isExpanded: true))
        XCTAssertEqual(
            PostTextFoot.line(isFoldable: PostTextFoot.foldsOnCard(isTruncated: false, isExpanded: true), showsTranslation: true),
            [.fold, .translate]
        )
    }

    func test_foldsOnCard_aCollapsedText_foldsOnlyWhenItIsCut() {
        XCTAssertTrue(PostTextFoot.foldsOnCard(isTruncated: true, isExpanded: false))
        XCTAssertFalse(PostTextFoot.foldsOnCard(isTruncated: false, isExpanded: false))
    }

    // MARK: - Ce qui donne sa marque à un post

    private static func makeTranslation() -> SocialTranslation {
        let reader = MeeshyUser(id: "lecteur", username: "lecteur", systemLanguage: "fr", deviceLocale: "fr")
        return SocialTranslation(
            center: .isolated(),
            store: TranslationDisplayStore(suiteName: "meeshy.tests.post-text-foot.\(UUID().uuidString)"),
            socket: MockSocialSocket(), reader: { reader }, interfaceLanguage: { "fr" }, reread: { _, _ in nil }
        )
    }

    private func foot(of post: FeedPost, isFoldable: Bool = false) -> [PostTextFoot.Slot] {
        let showsTranslation = Self.makeTranslation().offersMark(for: TranslatableContent(post: post))
        return PostTextFoot.line(isFoldable: isFoldable, showsTranslation: showsTranslation)
    }

    func test_aPostInALanguageTheReaderDoesNotRead_carriesTheMarkUnderItsText() {
        let post = FeedPost(id: "p1", author: "Lucía", authorId: "u1", content: "Hola a todos", originalLanguage: "es")

        XCTAssertEqual(foot(of: post), [.translate])
        XCTAssertEqual(foot(of: post, isFoldable: true), [.fold, .translate])
    }

    func test_aMediaOnlyPost_carriesNoOrphanMark() {
        let post = FeedPost(id: "p2", author: "Lucía", authorId: "u1", content: "",
                            media: [FeedMedia(id: "m1", type: .image)], originalLanguage: "es")

        XCTAssertEqual(foot(of: post), [])
    }

    func test_aPostTheReaderAlreadyReads_keepsItsSeeMoreAlone() {
        let post = FeedPost(id: "p3", author: "Awa", authorId: "u2", content: "Salut à tous", originalLanguage: "fr")

        XCTAssertEqual(foot(of: post, isFoldable: true), [.fold])
    }

    // MARK: - Les hôtes obéissent à la loi (gardes de source)

    private func source(_ path: String) throws -> String {
        AppSourceGuard.stripComments(
            try String(contentsOf: AppSourceGuard.appRoot.appendingPathComponent(path), encoding: .utf8))
    }

    private static let card = "Meeshy/Features/Main/Views/FeedPostCard.swift"
    private static let detail = "Meeshy/Features/Main/Views/PostDetailView.swift"

    func test_theFootLine_laysItsSlotsThroughTheLaw_andStacksThemInLargeText() throws {
        let foot = try source("Meeshy/Features/Main/Views/PostTextFoot.swift")
        XCTAssertTrue(foot.contains("let slots = PostTextFoot.line(isFoldable: isFoldable, showsTranslation: showsTranslation)"),
                      "l'ordre de la ligne vit dans la loi, et là seulement")
        XCTAssertTrue(foot.contains("ForEach(slots, id: \\.self)"), "la ligne rend la liste de la loi, dans son ordre")
        XCTAssertTrue(foot.contains("if !slots.isEmpty {"), "sans repli ni marque, la ligne n'existe pas")
        XCTAssertTrue(foot.contains("typeSize.isAccessibilitySize"),
                      "en grand texte, « voir plus » et la marque passent l'un sous l'autre, comme la rangée d'actions d'un commentaire")
    }

    func test_neitherHeader_carriesTheMark() throws {
        for path in ["Meeshy/Features/Main/Views/FeedPostCard+Header.swift",
                     "Meeshy/Features/Main/Views/PostDetailView+Header.swift",
                     "Meeshy/Features/Main/Components/PostDetailHeaderIdentity.swift"] {
            XCTAssertFalse(try source(path).contains("SocialTranslationMark("), "\(path) : l'en-tête ne porte plus la marque")
        }
        XCTAssertTrue(try source("Meeshy/Features/Main/Views/FeedPostCard+Header.swift").contains("SocialTranslationMenuItem("),
                      "« Traduire » reste dans le menu de la carte")
    }

    func test_feedCard_mountsTheOneMark_throughTheFootOfItsText() throws {
        let unit = AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.card))
        XCTAssertEqual(AppSourceGuard.occurrences(ofIdentifier: "SocialTranslationMark", in: unit), 1,
                       "une seule marque pour le texte d'un post, citation comprise")
        let card = try source(Self.card)
        let foot = try XCTUnwrap(card.range(of: "PostTextFootLine("), "la carte monte la ligne commune")
        XCTAssertNotNil(card.range(of: "SocialTranslationMark(content: translatable, translation: translation",
                                   range: foot.upperBound..<card.endIndex), "la marque est montée par le pied du texte")
        XCTAssertFalse(try source("Meeshy/Features/Main/Views/FeedRepostQuoteCard.swift").contains("SocialTranslationMark("),
                       "la citation du fil ouvre l'original : elle ne porte pas de seconde marque")
    }

    func test_feedCard_theFootFollowsTheText_inBothFoldStates() throws {
        let card = try source(Self.card)
        let expanded = try XCTUnwrap(card.range(of: "MessageTextRenderer.render(effectiveContent"))
        let collapsed = try XCTUnwrap(card.range(of: "MessageTextRenderer.render(truncation.text", range: expanded.upperBound..<card.endIndex))
        let foot = try XCTUnwrap(
            card.range(of: "textFoot(isFoldable: PostTextFoot.foldsOnCard(isTruncated: truncation.isTruncated, isExpanded: isTextExpanded))",
                       range: collapsed.upperBound..<card.endIndex),
            "le pied suit le texte, replié comme déplié, et garde « voir moins » tant que le texte est déplié")
        let references = try XCTUnwrap(card.range(of: "ReferenceNoteRow("))
        XCTAssertLessThan(foot.lowerBound, references.lowerBound, "la marque est sous le texte, avant ce qui le suit")
    }

    func test_feedCard_aTextPaintedOnThePlaceCard_getsItsMarkUnderThatCard() throws {
        let card = try source(Self.card)
        let place = try XCTUnwrap(card.range(of: "FeedPostLocationMapCard("))
        let mark = try XCTUnwrap(card.range(of: "if isLocationOnlyPost { textFoot(isFoldable: false) }", range: place.upperBound..<card.endIndex),
                                 "le texte d'un post « position seule » est peint sur la carte du lieu : sa marque est dessous")
        let actions = try XCTUnwrap(card.range(of: "FeedPostActionsBar("))
        XCTAssertLessThan(mark.lowerBound, actions.lowerBound)
    }

    func test_detail_mountsTheMarkAtTheFootOfItsText_beforeTheEmbed() throws {
        let zone = try source("Meeshy/Features/Main/Views/PostDetailView+TextZone.swift")
        let text = try XCTUnwrap(zone.range(of: "MessageTextRenderer.render("))
        let foot = try XCTUnwrap(zone.range(of: "PostTextFootLine(", range: text.upperBound..<zone.endIndex),
                                 "le détail monte la même ligne que la carte")
        let mark = try XCTUnwrap(zone.range(of: "SocialTranslationMark(", range: foot.upperBound..<zone.endIndex))
        let embed = try XCTUnwrap(zone.range(of: "FeedPostEmbedRow("))
        XCTAssertLessThan(mark.lowerBound, embed.lowerBound, "la marque est sous le texte, avant la carte du lien")
    }

    func test_detail_keepsOneMarkPerText_thePostAndTheOneItCites() throws {
        let unit = AppSourceGuard.stripComments(try AppSourceGuard.unit(Self.detail))
        XCTAssertEqual(AppSourceGuard.occurrences(ofIdentifier: "SocialTranslationMark", in: unit), 2)
        XCTAssertTrue(unit.contains("SocialTranslationMark(content: TranslatableContent(repost: repost), translation: repostTranslation"),
                      "le post cité garde sa marque, sous son propre texte")
    }
}
