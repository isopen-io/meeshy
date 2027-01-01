import XCTest
import UIKit
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// **#25071 — toucher une carte produit le même effet partout** : dans le fil, le focal, les posts, les réels, les
/// commentaires de post et de scène, une carte répond comme la carte d'une publication — elle s'enfonce à l'appui
/// (`ElasticPress`) et n'ouvre qu'au toucher franc (`CardTapGate`), jamais après une pression tenue qui a ouvert le
/// menu du message.
@MainActor
final class CardTapEffectTests: XCTestCase {

    private static let now = Date(timeIntervalSince1970: 1_800_000_000)

    // MARK: - La porte du toucher franc, une pour toutes les cartes

    func test_gate_francTap_opens() {
        var gate = CardTapGate()

        XCTAssertTrue(gate.tapOpens(at: Self.now))
    }

    func test_gate_pressHeldToTheLongPressDelay_opensNothingAtRelease() {
        var gate = CardTapGate()
        gate.held(at: Self.now)

        XCTAssertFalse(gate.tapOpens(at: Self.now.addingTimeInterval(0.8)))
        XCTAssertTrue(gate.tapOpens(at: Self.now.addingTimeInterval(1.2)), "la pression tenue est consommée")
    }

    /// iOS n'envoie aucun toucher au lever d'une pression tenue : le toucher SUIVANT ouvre, celui du lever non.
    func test_gate_holdThenLift_theNextTapOpens_theReleaseItselfDoesNot() {
        for (delay, opens) in [(0.0, false), (0.02, false), (0.3, true), (1.0, true)] {
            var gate = CardTapGate()
            gate.held(at: Self.now)
            let lift = Self.now.addingTimeInterval(4)
            gate.lifted(at: lift)
            XCTAssertEqual(gate.tapOpens(at: lift.addingTimeInterval(delay)), opens, "\(delay)")
            XCTAssertTrue(gate.tapOpens(at: lift), "la pression est consommée")
        }
    }

    /// Un BOUTON agit au lever même après une longue pression, et parfois avant que le lever soit vu : là où le lever
    /// s'observe, une pression tenue ne périme jamais. Le document s'ouvrait par-dessus le menu du message.
    func test_gate_whereTheLiftIsSeen_aLongHoldNeverOpens_whateverItsLength() {
        for held in [0.1, 1.9, 2.1, 9] {
            var gate = CardTapGate()
            gate.held(at: Self.now)
            XCTAssertFalse(gate.tapOpens(at: Self.now.addingTimeInterval(held), seesLift: true), "\(held)")
            XCTAssertTrue(gate.tapOpens(at: Self.now.addingTimeInterval(held + 1), seesLift: true), "la pression est consommée")
        }
    }

    func test_gate_whereTheLiftIsSeen_theNextTapStillOpens() {
        var gate = CardTapGate()
        gate.held(at: Self.now)
        gate.lifted(at: Self.now.addingTimeInterval(1))
        XCTAssertTrue(gate.tapOpens(at: Self.now.addingTimeInterval(1.5), seesLift: true))
    }

    func test_gate_aNewHold_forgetsTheLiftOfTheLast() {
        var gate = CardTapGate()
        gate.held(at: Self.now)
        gate.lifted(at: Self.now.addingTimeInterval(1))
        gate.held(at: Self.now.addingTimeInterval(3))
        XCTAssertFalse(gate.tapOpens(at: Self.now.addingTimeInterval(4)))
    }

    /// Le lever s'OBSERVE ; `onChanged` et `updating` sur l'appui long retirent le toucher franc à la carte (mesuré sur iOS 27).
    func test_theFrancTap_watchesTheLift_andNeverTheChangesOfItsLongPress() throws {
        let effect = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/CardTapEffect.swift"))
        let tap = try XCTUnwrap(effect.components(separatedBy: "struct CardFrankTap").last?.components(separatedBy: "struct OpensCard").first)
        XCTAssertTrue(tap.contains("ElasticPressObservation(isEnabled: isEnabled)"))
        XCTAssertTrue(tap.contains("gate.lifted(at: Date())"))
        XCTAssertFalse(tap.contains(".onChanged"))
        XCTAssertFalse(tap.contains(".updating"))
    }

    func test_gate_holdsNoLongerThanTheShortestLongPressOfTheThread() {
        XCTAssertEqual(CardTapGate.holdDuration, MessagePressClaim.pieceMinimumDuration)
        XCTAssertLessThan(CardTapGate.holdDuration, MessagePressClaim.rowMinimumDuration)
    }

    // MARK: - La carte d'un lieu : sa face ouvre, « Ouvrir dans Plans » et le pied restent à eux

    func test_locationFace_coversTheMapAndTheInfoBar_butNotTheOpenInMapsSquare() {
        let rects = CardTapEffect.locationFaceRects(width: 260)

        XCTAssertEqual(rects, [
            CGRect(x: 0, y: 0, width: 260, height: LocationCardMetrics.mapHeight),
            CGRect(x: 0, y: LocationCardMetrics.mapHeight,
                   width: 260 - LocationCardMetrics.infoBarHeight, height: LocationCardMetrics.infoBarHeight),
        ])
    }

    func test_locationFace_neverReachesTheFooterRow() {
        let bottom = CardTapEffect.locationFaceRects(width: 260).map(\.maxY).max()

        XCTAssertEqual(bottom, LocationCardMetrics.height(hasFooter: false))
        XCTAssertLessThan(bottom ?? .infinity, LocationCardMetrics.height(hasFooter: true))
    }

    func test_locationFace_aCardNarrowerThanTheSquare_neverYieldsANegativeWidth() {
        let rects = CardTapEffect.locationFaceRects(width: 30)

        XCTAssertEqual(rects.last?.width, 0)
    }

    // MARK: - La carte d'une conversation ouvre quand « Ouvrir » existe, jamais ailleurs

    func test_conversationCard_member_opensOnTouch() {
        XCTAssertTrue(CardTapEffect.opensConversationCard(.leaveOrOpen(conversationId: "c")))
    }

    func test_conversationCard_nonMemberOrNoAction_staysInert() {
        XCTAssertFalse(CardTapEffect.opensConversationCard(.join(identifier: "c", allowsAnonymous: true)))
        XCTAssertFalse(CardTapEffect.opensConversationCard(.none))
    }

    // MARK: - Le site unique : chaque carte du fil, des posts et des commentaires passe par lui

    func test_theEffect_isThePressOfAPublicationCard_plusTheFrancTap() throws {
        let effect = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Components/CardTapEffect.swift"))

        XCTAssertTrue(effect.contains("ElasticPress(isEnabled: isEnabled)"))
        XCTAssertTrue(effect.contains("CardFrankTap("))
        XCTAssertTrue(effect.contains(".simultaneousGesture("))
        XCTAssertFalse(effect.contains(".highPriorityGesture("), "la carte ne retient ni le balayage ni l'appui long")
    }

    func test_thePublicationCardOfTheThread_goesThroughTheSameGate() throws {
        let actions = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Components/ContentCard/ContentLinkCardActions.swift"))

        XCTAssertTrue(actions.contains("CardFrankTap(onOpen: onOpen)"))
        XCTAssertFalse(actions.contains("struct ContentLinkCardTapGate"), "une seule porte, celle de toutes les cartes")
    }

    func test_everyLocationCard_opensThroughTheSharedEffect() throws {
        let thread = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Views/Bubble/BubbleLiveLocationCard.swift"))
        let focal = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Focal/Row/FocalNonMediaBlock.swift"))
        let publication = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Views/FeedPostLocationView.swift"))

        XCTAssertEqual(thread.components(separatedBy: "OpensLocationCard {").count - 1, 2, "carte fixe et carte en direct")
        XCTAssertTrue(focal.contains("OpensLocationCard {"), "le repli du focal sans expéditeur")
        XCTAssertEqual(publication.components(separatedBy: "OpensCard(").count - 1, 2, "pastille et carte pleine")
        XCTAssertFalse(publication.contains(".buttonStyle(.plain)"), "la pastille ne répond plus par un simple fondu")
        XCTAssertFalse(publication.contains(".onTapGesture"))
    }

    func test_theLinkCardsOfTheThread_opensThroughTheSharedEffect() throws {
        let preview = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Components/LinkPreviewCard.swift"))
        let conversation = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Components/ConversationCard/ConversationLinkCard.swift"))
        let profile = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Views/Bubble/BubbleProfileLinkCard.swift"))

        XCTAssertTrue(preview.contains("OpensCard {"))
        XCTAssertFalse(preview.contains(".buttonStyle(.plain)"))
        XCTAssertTrue(conversation.contains("CardTapEffect.opensConversationCard(model.actions)"))
        XCTAssertTrue(profile.contains("OpensCard {"))
    }

    // MARK: - Rebondir, puis ouvrir (#25176)

    /// Le toucher vit DANS la carte qui s'enfonce : posé par-dessus elle (la face d'une carte de lieu), il prenait le
    /// doigt sans que la carte le voie, et la carte ne rebondissait pas.
    func test_theTapLivesInsideThePress_soTheCardSeesIt() throws {
        let effect = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Components/CardTapEffect.swift"))
        let opensCard = try XCTUnwrap(effect.range(of: "struct OpensCard"))
        let card = String(effect[opensCard.upperBound...])
        let tap = try XCTUnwrap(card.range(of: "CardFrankTap(onOpen: onOpen, isEnabled: isEnabled, onHold: onHold, yieldsHold: yieldsHold)"))
        let press = try XCTUnwrap(card.range(of: "ElasticPress(isEnabled: isEnabled)"))
        XCTAssertLessThan(tap.lowerBound, press.lowerBound, "le toucher est posé avant la pression qui l'enveloppe")

        let opensLocation = try XCTUnwrap(effect.range(of: "struct OpensLocationCard"))
        let location = String(effect[opensLocation.upperBound...])
        let face = try XCTUnwrap(location.range(of: "LocationCardFaceTarget(onOpen: onOpen)"))
        let locationPress = try XCTUnwrap(location.range(of: "ElasticPress()"))
        XCTAssertLessThan(face.lowerBound, locationPress.lowerBound, "la face de la carte de lieu vit dans sa pression")
    }

    /// La porte du toucher franc prend l'appui tenu : un `onLongPressGesture` posé derrière elle n'arrive jamais. Le
    /// Kernel y a perdu sa sélection multiple (#23821) ; une carte qui fait quelque chose de l'appui passe par `onHold`.
    func test_noLongPressIsLaidBehindACard() throws {
        let behind = try NSRegularExpression(pattern: #"\.modifier\((OpensCard|CardFrankTap)\b[^\n]*\n\s*\.onLongPressGesture"#)
        XCTAssertEqual(try sources(matching: behind), [])
    }

    /// L'appui tenu de la carte, plus court que celui du système, empêchait le menu d'un élément du Kernel de s'ouvrir (#26895).
    func test_aCardWithAMenu_yieldsItsHold() throws {
        let behind = try NSRegularExpression(pattern: #"\.modifier\((OpensCard|CardFrankTap)\b(?![^\n]*yieldsHold)[^\n]*\n\s*\.contextMenu"#)
        XCTAssertEqual(try sources(matching: behind), [])
        let effect = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/CardTapEffect.swift"))
        XCTAssertTrue(effect.contains("including: isEnabled && !yieldsHold ? .all : .subviews"))
    }

    private func sources(matching pattern: NSRegularExpression) throws -> [String] {
        let app = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy")
        let files = try XCTUnwrap(FileManager.default.enumerator(at: app, includingPropertiesForKeys: nil))
            .compactMap { $0 as? URL }.filter { $0.pathExtension == "swift" }
        XCTAssertGreaterThan(files.count, 500)
        return try files.filter { file in
            let code = AppSourceGuard.stripComments(try String(contentsOf: file, encoding: .utf8))
            return pattern.firstMatch(in: code, range: NSRange(code.startIndex..., in: code)) != nil
        }.map(\.lastPathComponent)
    }

    /// Le toucher franc confie son ouverture au rebond de la carte qui l'enveloppe.
    func test_theFrancTap_opensThroughTheBounceOfItsCard() throws {
        let effect = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Components/CardTapEffect.swift"))
        XCTAssertTrue(effect.contains("@Environment(\\.cardBounce)"))
        XCTAssertTrue(effect.contains("bounce.run(onOpen)"))
    }
}

/// **#25231 — toute vignette de la conversation qu'on touche pour OUVRIR ou SÉLECTIONNER rebondit avant d'agir** :
/// bulle (image, grille, affiche vidéo, GIF, document, citation), galerie (+) et Récents du composeur, Infos → Médias,
/// rangée de miniatures du plein écran ; et le social et le Kernel : médias d'un post (fil et détail), carrousel,
/// scène, cartes de repost, miniatures des commentaires, rangée des stories, vignettes « Mes stories », carte d'un
/// réel, tuiles du Kernel et de ses sources. Une seule loi, celle de la carte (#25176) : `ElasticPress` pose le
/// rebond, le toucher franc ou le bouton de la vignette lui confie son action.
@MainActor
final class ThumbnailBounceTests: XCTestCase {

    // MARK: - La loi : agir à travers le rebond, ou aussitôt

    func test_perform_withoutBounce_actsAtOnce() {
        var acted = 0

        CardBounceAction.perform({ acted += 1 }, through: nil)

        XCTAssertEqual(acted, 1)
    }

    func test_perform_throughBounce_handsTheActionToTheBounce() {
        var handed: (() -> Void)?
        var acted = 0
        let bounce = CardBounceAction { handed = $0 }

        CardBounceAction.perform({ acted += 1 }, through: bounce)

        XCTAssertEqual(acted, 0, "l'action attend le sommet du rebond")
        handed?()
        XCTAssertEqual(acted, 1)
    }

    /// Le bouton d'une vignette lit le rebond qui l'enveloppe ; il ne dessine ni n'anime rien lui-même.
    func test_theTileButton_readsTheBounceOfItsTile() throws {
        let effect = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Components/CardTapEffect.swift"))
        let button = try XCTUnwrap(effect.range(of: "struct CardBounceButton"))
        let body = String(effect[button.upperBound...])
        XCTAssertTrue(body.contains("@Environment(\\.cardBounce)"))
        XCTAssertTrue(body.contains("CardBounceAction.perform(action, through: bounce)"))
        XCTAssertFalse(body.prefix(600).contains(".animation("))
    }

    // MARK: - Chaque surface de la conversation passe par la loi

    func test_everyConversationThumbnail_bouncesThroughTheLaw() throws {
        let surfaces: [(path: String, law: [String])] = [
            ("Meeshy/Features/Main/Views/Bubble/BubbleStandardLayout+Media.swift",
             ["CardFrankTap(onOpen: handleTap)", "CardFrankTap(onOpen: onReveal)", "CardBounceReader {",
              ".modifier(ElasticPress())", "OpensCard(isEnabled: reply.reference.opensQuotedTarget)"]),
            ("Meeshy/Features/Main/Views/Bubble/BubbleCarouselView.swift",
             ["CardFrankTap(onOpen: { fullscreenAttachment = attachment }, isEnabled: presentation.opensFullscreen)",
              "ElasticPress(isEnabled: presentation.opensFullscreen)"]),
            ("Meeshy/Features/Main/Views/Bubble/BubbleStandardLayout+TextBubble.swift",
             ["OpensCard(isEnabled: reply.reference.opensQuotedTarget)"]),
            ("Meeshy/Features/Main/Views/Bubble/BubbleStandardLayout+EmojiReply.swift",
             ["OpensCard(isEnabled: reply.reference.opensQuotedTarget)"]),
            ("Meeshy/Features/Main/Views/ConversationMediaViews.swift",
             ["OpensCard(isEnabled: ref.opensQuotedTarget)"]),
            ("Meeshy/Features/Main/Views/Bubble/BubbleQuotedReply.swift",
             ["CardFrankTap(onOpen: mediaGateTap)"]),
            ("Meeshy/Features/Main/Views/Bubble/BubbleStoryCitationCard.swift",
             ["OpensCard(onOpen: action)"]),
            ("Meeshy/Features/Main/Views/Bubble/BubbleAttachmentView.swift",
             ["CardButtonGateReader { openGate in", "openGate: openGate", ".modifier(ElasticPress())"]),
            ("Meeshy/Features/Main/Components/ContactCardView.swift",
             ["CardButtonGateReader { openGate in"]),
            ("Meeshy/Features/Main/Components/MediaHub/ConversationMediaHubView.swift",
             ["CardBounceButton(action: { open(item) })", "openGate: { CardBounceAction.perform($0, through: bounce) }",
              ".modifier(ElasticPress())"]),
            ("Meeshy/Features/Main/Views/ConversationMediaFilmstrip.swift",
             ["CardBounceButton(action: onTap)", ".modifier(ElasticPress())"]),
            ("Meeshy/Features/Main/Components/RecentMediaCell.swift",
             ["CardBounceButton(action: onTap)", "CardBounceButton(action: onCircle)", ".modifier(ElasticPress())"]),
            ("Meeshy/Features/Main/Components/ComposerRecentsPage.swift",
             ["CardBounceButton(action: onTap)", ".modifier(ElasticPress())"]),
            ("Meeshy/Features/Focal/Row/FocalAttachmentBlock.swift",
             ["CardFrankTap(onOpen: handleTap)", "CardBounceReader {", ".modifier(ElasticPress())"]),
            ("Meeshy/Features/Focal/Row/FocalQuotedReplyView.swift",
             ["OpensCard(onOpen: jumpToOriginal)", "CardFrankTap(onOpen: activateQuotedMedia)"]),
            ("Meeshy/Features/River/View/RiverBubbleView.swift",
             ["OpensCard(onOpen: followQuote)", "CardFrankTap(onOpen: { openQuotedMedia(media.reference) })"]),
        ]
        try Self.assertLaw(surfaces)
    }

    // MARK: - Chaque surface du social et du Kernel passe par la loi

    func test_everySocialAndKernelThumbnail_bouncesThroughTheLaw() throws {
        let surfaces: [(path: String, law: [String])] = [
            ("Meeshy/Features/Main/Views/FeedPostCard+Media.swift",
             ["OpensCard { openFullscreen(media) }", "CardBounceAction.perform(onExpand, through: bounce)",
              ".modifier(ElasticPress())"]),
            ("Meeshy/Features/Main/Views/FeedPostCardCarousel.swift", ["OpensCard { onOpen(item) }"]),
            ("Meeshy/Features/Main/Views/FeedSceneAutoplay.swift",
             ["OpensCard { (onTapScene ?? { onTapPost?(post) })() }", "OpensCard(isEnabled: onTap != nil) { onTap?() }"]),
            ("Meeshy/Features/Main/Views/FeedRepostQuoteCard.swift", ["CardBounceButton(action:", ".modifier(ElasticPress())"]),
            ("Meeshy/Features/Main/Views/ReelRepostEmbedCell.swift", ["CardBounceButton(action:", ".modifier(ElasticPress())"]),
            ("Meeshy/Features/Main/Views/PostDetailView+RepostEmbed.swift",
             ["CardBounceButton(action:", ".modifier(ElasticPress())"]),
            ("Meeshy/Features/Main/Views/ReelFeedCard.swift", ["OpensCard { onTapMedia() }"]),
            ("Meeshy/Features/Main/Views/PostDetailView+Canvas.swift", ["OpensCard(onOpen: onOpen)"]),
            ("Meeshy/Features/Main/Views/PostDetailView+Media.swift",
             ["OpensCard { openMediaFullscreen(media) }",
              "DetailVideoMediaCell(", "CardBounceAction.perform(onExpand, through: bounce)", ".modifier(ElasticPress())"]),
            ("Meeshy/Features/Main/Views/PostSceneMosaic.swift",
             ["OpensCard(isEnabled: onTapScene != nil) { onTapScene?(tuile.sceneIndex) }"]),
            ("Meeshy/Features/Main/Views/CommentMediaView.swift",
             ["OpensCard { showFullscreen = true }", "CardBounceAction.perform({ showFullscreen = true }, through: bounce)",
              ".modifier(ElasticPress())"]),
            ("Meeshy/Features/Stories/Views/StoryTrayView+RingCell.swift", ["OpensCard(onOpen: openStory)"]),
            ("Meeshy/Features/Stories/Views/StoryTrayView.swift",
             ["CardBounceAction.perform({ openMyStories(hasMyStory: hasMyStory, hasAnyStory: hasAnyStory) }, through: bounce)",
              ".modifier(ElasticPress())"]),
            ("Meeshy/Features/Stories/Views/MyStoryCard.swift", ["OpensCard(onOpen: onOpen)"]),
            // Tuile et ligne passent par le toucher commun d'un élément, qui porte la loi (#26895).
            ("Meeshy/Features/Kernel/KernelBrowseViews.swift", [".modifier(KernelItemTouch(entry: entry"]),
            ("Meeshy/Features/Kernel/KernelItemMenu.swift",
             ["OpensCard(onHold: opensMenu ? nil : onHold, yieldsHold: opensMenu, onOpen: onTouch)"]),
            ("Meeshy/Features/Kernel/SourcesScenes.swift",
             ["CardBounceButton(action: { Task { await touch(media, key: key) } })", ".modifier(ElasticPress("]),
            ("Meeshy/Features/Kernel/SourcesConversations.swift",
             ["CardBounceButton(action: { Task { await touch(item, key: key) } })", ".modifier(ElasticPress("]),
        ]
        try Self.assertLaw(surfaces)
    }

    /// La carte d'une story repartagée ne s'enfonce qu'une fois : par la surface qui l'ouvre, jamais aussi par
    /// la cellule qu'elle enveloppe.
    func test_theStoryRepostCell_leavesItsBounceToTheSurfaceThatOpensIt() throws {
        let cell = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Stories/Views/StoryRepostEmbedCell.swift"))
        XCTAssertFalse(cell.contains("ElasticPress"))
    }

    private static func assertLaw(_ surfaces: [(path: String, law: [String])]) throws {
        for surface in surfaces {
            let source = AppSourceGuard.stripComments(try AppSourceGuard.unit(surface.path))
            for law in surface.law {
                XCTAssertTrue(source.contains(law), "\(surface.path) : \(law)")
            }
        }
    }

    // MARK: - Aucun toucher nu n'ouvre une vignette

    /// Ce qu'un toucher d'ouverture APPELLE : le plein écran d'une pièce, la cible d'une citation, le média cité, la
    /// révélation d'une pièce cachée, l'ouverture ou le choix d'une tuile. Un `.onTapGesture` qui appelle l'un d'eux
    /// ouvre une vignette sans la loi.
    private static let openingSinks = [
        "fullscreenAttachment", "openFullscreen", "openQuotedTarget", "onReplyTap", "onStoryReplyTap",
        "mediaGateTap", "onQuotedMediaTap", "handleTap", "onReveal", "action()", "onOpen", "open(", "pick(",
        "onSelect", "onTap(", "onTap?(", "jumpToOriginal", "activateQuotedMedia", "followQuote", "openQuotedMedia",
        "openMediaFullscreen", "openSceneFullscreen", "onTapScene", "onTapMedia", "showFullscreen", "openStory",
        "onViewStory", "onTouch(",
    ]

    /// Une exemption dit pourquoi le toucher nu reste : `fichier → raison`.
    private static let exemptions: [String: String] = [:]

    /// Les surfaces, par famille : la bulle et les deux autres peaux du fil (Focal, Rivière), Infos → Médias, la
    /// galerie plein écran et sa rangée, la galerie (+) et les Récents du composeur ; puis le social — le fil, le
    /// détail d'un post, ses scènes, les réels, les commentaires, la rangée des stories, « Mes stories », la story
    /// repartagée — et le Kernel entier.
    private static func perimeter() -> [URL] {
        let features = AppSourceGuard.appRoot.appendingPathComponent("Meeshy/Features")
        let main = features.appendingPathComponent("Main")
        let folders = ["Main/Views/Bubble", "Main/Components/MediaHub", "Focal/Row", "River/View", "Kernel"]
            .map { features.appendingPathComponent($0) }
        let families = ["ConversationMedia", "RecentMedia", "ComposerRecents",
                        "FeedPost", "FeedRepost", "FeedScene", "FeedComments", "FeedView", "PostDetail", "PostScene",
                        "Reel", "Comment"]
        let storyFamilies = ["StoryTray", "MyStor", "StoryRepost"]
        let inFolders = folders.flatMap(swiftFiles(in:))
        let byFamily = ["Views", "Components"].flatMap { swiftFiles(in: main.appendingPathComponent($0)) }
            .filter { url in families.contains { url.lastPathComponent.hasPrefix($0) } }
        let stories = swiftFiles(in: features.appendingPathComponent("Stories/Views"))
            .filter { url in storyFamilies.contains { url.lastPathComponent.hasPrefix($0) } }
        return inFolders + byFamily + stories
    }

    private static func swiftFiles(in folder: URL) -> [URL] {
        let names = (try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? []
        return names.filter { $0.hasSuffix(".swift") }.sorted().map { folder.appendingPathComponent($0) }
    }

    private static func bareOpeningTaps(in source: String) -> [String] {
        let lines = AppSourceGuard.stripComments(source).components(separatedBy: "\n")
        return lines.indices.compactMap { index in
            let line = lines[index]
            guard line.contains(".onTapGesture"), !line.contains("count:") else { return nil }
            let span = lines[index..<min(index + 4, lines.count)].joined(separator: " ")
            return openingSinks.contains { span.contains($0) } ? line.trimmingCharacters(in: .whitespaces) : nil
        }
    }

    func test_thePerimeter_isNotEmpty() {
        let files = Self.perimeter().map(\.lastPathComponent)
        XCTAssertGreaterThan(files.count, 40)
        XCTAssertTrue(files.contains("BubbleStandardLayout+Media.swift"))
        XCTAssertTrue(files.contains("ConversationMediaHubView.swift"))
        XCTAssertTrue(files.contains("RecentMediaCell.swift"))
        XCTAssertTrue(files.contains("FeedPostCard+Media.swift"))
        XCTAssertTrue(files.contains("PostDetailView+Media.swift"))
        XCTAssertTrue(files.contains("StoryTrayView+RingCell.swift"))
        XCTAssertTrue(files.contains("KernelBrowseViews.swift"))
    }

    func test_theDetector_seesABareOpeningTap_andIgnoresADoubleTap() {
        XCTAssertEqual(Self.bareOpeningTaps(in: ".onTapGesture(perform: handleTap)").count, 1)
        XCTAssertEqual(Self.bareOpeningTaps(in: ".onTapGesture {\n    fullscreenAttachment = a\n}").count, 1)
        XCTAssertTrue(Self.bareOpeningTaps(in: ".onTapGesture(count: 2) { openQuotedTarget(r) }").isEmpty)
        XCTAssertTrue(Self.bareOpeningTaps(in: ".onTapGesture { close() }").isEmpty)
    }

    func test_noThumbnail_opensThroughABareTap() throws {
        let offenders = try Self.perimeter().flatMap { url -> [String] in
            guard Self.exemptions[url.lastPathComponent] == nil else { return [] }
            return Self.bareOpeningTaps(in: try String(contentsOf: url, encoding: .utf8))
                .map { "\(url.lastPathComponent) : \($0)" }
        }
        XCTAssertEqual(offenders, [], "une vignette ouvre par la loi (`OpensCard`, `CardFrankTap`, `CardBounceButton`)")
    }

    /// Un bouton au style élastique agit au relâché, PENDANT que la carte remonte : son action passe avant le
    /// rebond. Une vignette du périmètre agit par `CardBounceButton` sous `ElasticPress`.
    func test_noThumbnailButton_actsBeforeItsBounce() throws {
        let offenders = try Self.perimeter().filter { url in
            AppSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))
                .contains("ElasticPressButtonStyle(")
        }.map(\.lastPathComponent)
        XCTAssertEqual(offenders, [])
    }

    func test_everyExemption_stillGuardsABareTap() throws {
        for (file, reason) in Self.exemptions {
            XCTAssertFalse(reason.isEmpty, file)
            let url = try XCTUnwrap(Self.perimeter().first { $0.lastPathComponent == file }, file)
            XCTAssertFalse(Self.bareOpeningTaps(in: try String(contentsOf: url, encoding: .utf8)).isEmpty,
                           "\(file) : l'exemption est morte")
        }
    }
}
