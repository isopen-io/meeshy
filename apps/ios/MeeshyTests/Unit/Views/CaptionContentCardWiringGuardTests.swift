import XCTest

/// #19363 — la légende d'une STORY et celle d'un RÉEL montent la mini-carte du
/// contenu qu'elles citent, par le même chemin que la bulle (modèle, cache,
/// porte d'ouverture), et la carte ne vole aucun geste au lecteur hors de son
/// cadre.
///
/// Le lecteur pose sa couche de gestes (glisser, toucher pour avancer, appui
/// long pour la pause, double toucher) SOUS la légende. Tout ce que la légende
/// déclare touchable lui est donc retiré : la garde tient que la seule surface
/// qui prend le doigt est le bouton de la carte, borné à son cadre.
final class CaptionContentCardWiringGuardTests: XCTestCase {

    private static let storyCaptionPath = "Meeshy/Features/Stories/Views/StoryViewerView+CanvasCaption.swift"
    private static let reelInfoPath = "Meeshy/Features/Main/Views/ReelPageView+Info.swift"
    private static let captionHostPath = "Meeshy/Features/Main/Components/ContentCard/CaptionWithContentCard.swift"
    private static let miniCardPath = "Meeshy/Features/Main/Components/ContentCard/ContentLinkMiniCard.swift"
    private static let fullCardPath = "Meeshy/Features/Main/Components/ContentCard/ContentLinkCard.swift"

    // MARK: - Les deux légendes montent la carte

    func test_storyCaption_mountsTheCardExcludingTheStoryItself() throws {
        let source = try Self.code(at: Self.storyCaptionPath)

        XCTAssertTrue(source.contains("CaptionWithContentCard("),
                      "la légende de la story doit monter la carte du contenu qu'elle cite")
        XCTAssertTrue(source.contains("excludedPostId: currentStory?.id"),
                      "le lien d'une story vers elle-même ne devient jamais sa carte")
        XCTAssertTrue(source.contains("MediaCaptionOverlay("),
                      "la légende reste rendue par la couche partagée (#4474)")
    }

    func test_reelCaption_mountsTheCardExcludingTheReelItself() throws {
        let source = try Self.code(at: Self.reelInfoPath)

        XCTAssertTrue(source.contains("CaptionWithContentCard("),
                      "la légende du réel doit monter la carte du contenu qu'elle cite")
        XCTAssertTrue(source.contains("excludedPostId: reel.id"),
                      "le lien d'un réel vers lui-même ne devient jamais sa carte")
    }

    // MARK: - Le même chemin que la bulle

    func test_captionHost_readsTheSharedCardModelAndCache() throws {
        let source = try Self.code(at: Self.captionHostPath)

        XCTAssertTrue(source.contains("ContentLinkCardViewModel("), "le modèle de la carte de bulle, pas une jumelle")
        XCTAssertTrue(source.contains("ContentCardStore.shared"), "le cache des cartes, cache d'abord")
        XCTAssertTrue(source.contains("CaptionContentLink.displayedCaption("),
                      "l'adresse quitte le texte lu selon l'état de la carte")
    }

    func test_miniCardAndFullCard_openThroughTheSameDoor() throws {
        let mini = try Self.code(at: Self.captionHostPath) + (try Self.code(at: Self.miniCardPath))
        let full = try Self.code(at: Self.fullCardPath)

        XCTAssertTrue(mini.contains("openFlow(using: router)"),
                      "toucher la mini-carte ouvre le flux par la porte de la carte de bulle")
        XCTAssertTrue(full.contains("openFlow(using: router)"),
                      "la carte de bulle et la mini-carte partagent une seule porte d'ouverture")
    }

    // MARK: - Le geste du lecteur n'est pas volé

    func test_captionHost_claimsNoGestureOutsideTheCard() throws {
        let source = try Self.code(at: Self.captionHostPath)

        for claim in ["contentShape(", "onTapGesture", ".gesture(", "highPriorityGesture", "simultaneousGesture",
                      "onLongPressGesture"] {
            XCTAssertFalse(source.contains(claim),
                           "l'hôte de la légende ne prend aucun geste (\(claim)) : hors de la carte, tout reste au lecteur")
        }
    }

    func test_miniCard_takesOnlyATapInsideItsOwnFrame() throws {
        let source = try Self.code(at: Self.miniCardPath)

        XCTAssertTrue(source.contains("Button("), "un toucher, et lui seul, ouvre la carte")
        for claim in ["onTapGesture(count: 2", ".gesture(", "highPriorityGesture", "simultaneousGesture",
                      "onLongPressGesture", "DragGesture"] {
            XCTAssertFalse(source.contains(claim),
                           "la mini-carte ne prend ni glisser, ni appui long, ni double toucher (\(claim))")
        }
        let button = try XCTUnwrap(Self.section(of: source, from: "case .card(let card):", to: "case .unavailable"))
        XCTAssertFalse(button.contains("allowsHitTesting(false)"),
                       "la carte reste touchable au-dessus de la couche de gestes du lecteur")
    }

    /// Le squelette et la ligne « indisponible » n'ouvrent rien : ils laissent passer le
    /// doigt au lecteur, sinon toucher pour avancer serait perdu sur leur cadre.
    func test_inertMiniCardStates_letTheReaderGesturesThrough() throws {
        let source = try Self.code(at: Self.miniCardPath)

        for inert in ["struct ContentLinkMiniCardSkeleton", "struct ContentLinkMiniCardUnavailable"] {
            let body = try XCTUnwrap(source.components(separatedBy: inert).last, inert)
            let own = body.components(separatedBy: "\nprivate struct ").first ?? body
            XCTAssertTrue(own.contains(".allowsHitTesting(false)"),
                          "\(inert) n'ouvre rien et ne doit prendre aucun geste au lecteur")
        }
    }

    /// Deux stories qui portent le même lien suivi ne partagent pas le modèle de carte :
    /// celui de l'une exclurait le mauvais contenu chez l'autre.
    func test_captionHost_resetsTheCardWhenTheCaptionedContentChanges() throws {
        let source = try Self.code(at: Self.captionHostPath)

        XCTAssertTrue(source.contains(".id(CaptionCardIdentity(match: match, excludedPostId: excludedPostId))"),
                      "l'identité de la carte tient le lien ET le contenu légendé")
    }

    func test_miniCard_isOneVoiceOverButton() throws {
        let source = try Self.code(at: Self.miniCardPath)

        XCTAssertTrue(source.contains("accessibilityElement(children: .ignore)"))
        XCTAssertTrue(source.contains("ContentLinkMiniCardCopy.accessibilityLabel(for: card)"))
        XCTAssertTrue(source.contains("accessibilityAddTraits(.isButton)"))
    }

    // MARK: - Lecture

    private static func section(of source: String, from start: String, to end: String) -> String? {
        guard let tail = source.components(separatedBy: start).dropFirst().first else { return nil }
        return tail.components(separatedBy: end).first
    }

    private static func code(at relativePath: String) throws -> String {
        AppSourceGuard.stripComments(try AppSourceGuard.unit(relativePath))
    }
}
