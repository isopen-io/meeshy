import XCTest
import SwiftUI
@testable import Meeshy

/// **#22421 — le toucher élastique des cartes de contenu repartagé** : la carte s'enfonce à 0,96 et rebondit au
/// relâché ; sous « Réduire les animations », elle s'estompe sans bouger.
@MainActor
final class ElasticPressTests: XCTestCase {

    func test_scale_pressed_sinksTo96Percent() {
        XCTAssertEqual(ElasticPressLaw.scale(pressed: true, reduceMotion: false), 0.96, accuracy: 0.0001)
        XCTAssertEqual(ElasticPressLaw.scale(pressed: false, reduceMotion: false), 1)
    }

    func test_scale_underReduceMotion_neverMoves() {
        XCTAssertEqual(ElasticPressLaw.scale(pressed: true, reduceMotion: true), 1)
        XCTAssertEqual(ElasticPressLaw.scale(pressed: false, reduceMotion: true), 1)
    }

    func test_scale_honoursTheScaleOfItsHost() {
        XCTAssertEqual(ElasticPressLaw.scale(pressed: true, reduceMotion: false, pressedScale: 0.9), 0.9, accuracy: 0.0001)
    }

    func test_opacity_fadesOnlyUnderReduceMotion() {
        XCTAssertEqual(ElasticPressLaw.opacity(pressed: true, reduceMotion: true), 0.85, accuracy: 0.0001)
        XCTAssertEqual(ElasticPressLaw.opacity(pressed: true, reduceMotion: false), 1)
        XCTAssertEqual(ElasticPressLaw.opacity(pressed: false, reduceMotion: true), 1)
    }

    func test_springs_sinkFast_andBounceBack() {
        XCTAssertEqual(ElasticPressLaw.pressResponse, 0.18)
        XCTAssertEqual(ElasticPressLaw.pressDamping, 0.8)
        XCTAssertEqual(ElasticPressLaw.releaseResponse, 0.34)
        XCTAssertEqual(ElasticPressLaw.releaseDamping, 0.5)
        XCTAssertEqual(ElasticPressLaw.settle(pressed: true), .spring(response: 0.18, dampingFraction: 0.8))
        XCTAssertEqual(ElasticPressLaw.settle(pressed: false), .spring(response: 0.34, dampingFraction: 0.5))
    }

    func test_holds_aStillFinger_andLetsGoOnceItTravels() {
        XCTAssertTrue(ElasticPressLaw.holds(translation: .zero))
        XCTAssertTrue(ElasticPressLaw.holds(translation: CGSize(width: 4, height: -6)))
        XCTAssertFalse(ElasticPressLaw.holds(translation: CGSize(width: 0, height: 24)), "un défilement relâche l'appui")
        XCTAssertFalse(ElasticPressLaw.holds(translation: CGSize(width: -30, height: 0)), "un balayage relâche l'appui")
    }

    func test_theCard_andEveryRepostCardOfTheFeed_answerThePress() throws {
        let body = try AppSourceGuard.unit("Meeshy/Features/Main/Components/ContentCard/ContentLinkCardBody.swift")
        let story = try AppSourceGuard.unit("Meeshy/Features/Main/Views/FeedSceneAutoplay.swift")
        XCTAssertTrue(body.contains(".modifier(ElasticPress())"))
        XCTAssertTrue(story.contains("OpensCard(isEnabled: onTap != nil) { onTap?() }"), "la story repartagée")

        // Le bouton de la carte agit APRÈS son rebond (#25231) : `CardBounceButton` sous `ElasticPress`.
        for path in ["Meeshy/Features/Main/Views/FeedRepostQuoteCard.swift",
                     "Meeshy/Features/Main/Views/ReelRepostEmbedCell.swift",
                     "Meeshy/Features/Main/Views/PostDetailView+RepostEmbed.swift"] {
            let source = try AppSourceGuard.unit(path)
            XCTAssertTrue(source.contains("CardBounceButton(action:"), path)
            XCTAssertTrue(source.contains(".modifier(ElasticPress())"), path)
        }
    }

    /// L'appui est observé par un reconnaisseur UIKit que le système arbitre (#25345) : il ne consomme ni le toucher,
    /// ni l'appui long, ni le défilement, et n'est plus un `DragGesture` à distance nulle qui retient la liste.
    func test_thePress_isObservedByASystemArbitratedRecognizer_neverAConsumingGesture() throws {
        let source = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Components/ElasticPress.swift"))

        XCTAssertTrue(source.contains("UIGestureRecognizerRepresentable"))
        XCTAssertTrue(source.contains("ElasticPressRecognizer"))
        XCTAssertFalse(source.contains("DragGesture"))
        XCTAssertFalse(source.contains(".highPriorityGesture("))
        XCTAssertFalse(source.contains(".onTapGesture"))
    }

    // MARK: - Rebondir, puis ouvrir (#25176)

    /// L'ouverture part au sommet du dépassement, après l'instant où la carte reste enfoncée, et sous le seuil de
    /// 300 ms d'une action.
    func test_openDelay_waitsForTheBounce_underTheActionBudget() {
        let delay = ElasticPressLaw.openDelay(reduceMotion: false)
        XCTAssertGreaterThan(delay, ElasticPressLaw.tapHold)
        XCTAssertGreaterThanOrEqual(delay - ElasticPressLaw.tapHold, ElasticPressLaw.releaseResponse / 2)
        XCTAssertLessThan(delay, 0.3)
    }

    func test_openDelay_underReduceMotion_opensAtOnce() {
        XCTAssertEqual(ElasticPressLaw.openDelay(reduceMotion: true), 0)
    }

    /// La carte qui s'enfonce pose le rebond pour ce qu'elle contient ; éteinte, elle n'en pose aucun.
    func test_thePress_offersItsBounceToWhatItWraps() throws {
        let press = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Main/Components/ElasticPress.swift"))
        XCTAssertTrue(press.contains(".environment(\\.cardBounce, isEnabled ? CardBounceAction(run: bounceThenOpen) : nil)"))
        XCTAssertTrue(press.contains("isPressed || isBouncing"))
    }

    // MARK: - Le défilement n'est jamais retenu (#25345)

    func test_pressArmDelay_isShorterThanTheTapHold_andNotImmediate() {
        XCTAssertGreaterThan(ElasticPressLaw.pressArmDelay, 0, "un défilement qui part d'une carte ne l'enfonce pas")
        XCTAssertLessThanOrEqual(ElasticPressLaw.pressArmDelay, 0.15, "un appui tenu se voit vite")
    }

    func test_recognizer_aStillFinger_pressesAfterTheArmDelay() {
        let recognizer = ElasticPressRecognizer()
        var reported: [Bool] = []
        let pressed = expectation(description: "la carte s'enfonce")
        recognizer.onPressChange = { value in
            reported.append(value)
            if value { pressed.fulfill() }
        }

        recognizer.press(at: CGPoint(x: 20, y: 20))
        XCTAssertEqual(reported, [], "rien avant le délai d'armement")
        wait(for: [pressed], timeout: 5)

        XCTAssertEqual(reported, [true])
        recognizer.lift()
        XCTAssertEqual(reported, [true, false])
    }

    func test_recognizer_aFingerThatTravels_releasesAndGivesUp() {
        let recognizer = ElasticPressRecognizer()
        var reported: [Bool] = []
        recognizer.onPressChange = { reported.append($0) }

        recognizer.press(at: CGPoint(x: 20, y: 20))
        recognizer.armPress()
        recognizer.move(to: CGPoint(x: 22, y: 24))
        XCTAssertEqual(reported, [true], "un doigt qui tremble garde l'appui")
        recognizer.move(to: CGPoint(x: 20, y: 60))
        XCTAssertEqual(reported, [true, false], "le défilement relâche l'appui")

        recognizer.move(to: CGPoint(x: 20, y: 20))
        recognizer.armPress()
        XCTAssertEqual(reported, [true, false], "désisté, il ne réarme pas sous la liste qui défile")
    }

    func test_recognizer_aScrollThatStartsBeforeTheArmDelay_neverPresses() {
        let recognizer = ElasticPressRecognizer()
        var reported: [Bool] = []
        recognizer.onPressChange = { reported.append($0) }

        recognizer.press(at: CGPoint(x: 20, y: 20))
        recognizer.move(to: CGPoint(x: 20, y: 80))
        recognizer.armPress()

        XCTAssertEqual(reported, [], "la carte ne s'enfonce pas sous une liste qui part")
    }

    func test_recognizer_neverHoldsTheTouches_ofTheViewItObserves() {
        let recognizer = ElasticPressRecognizer()
        XCTAssertFalse(recognizer.cancelsTouchesInView)
        XCTAssertFalse(recognizer.delaysTouchesBegan)
        XCTAssertFalse(recognizer.delaysTouchesEnded)
    }

    // MARK: - Aucune surface de la loi ne pose de glissé à distance nulle simultané (#25345)

    /// Ce qui fait d'un fichier une surface de la loi du rebond.
    private static let lawTokens = [
        "ElasticPress(", "OpensCard(", "CardFrankTap(", "OpensLocationCard(", "CardBounceButton(", "CardBounceReader",
        "\\.cardBounce",
    ]

    private static func lawSurfaces() -> [URL] {
        let root = AppSourceGuard.appRoot.appendingPathComponent("Meeshy")
        let walker = FileManager.default.enumerator(at: root, includingPropertiesForKeys: nil)
        let files = (walker?.allObjects as? [URL] ?? []).filter { $0.pathExtension == "swift" }
        return files.filter { url in
            guard let source = try? String(contentsOf: url, encoding: .utf8) else { return false }
            let code = AppSourceGuard.stripComments(source)
            return lawTokens.contains { code.contains($0) }
        }
    }

    /// Un `DragGesture(minimumDistance: 0)` posé en `.simultaneousGesture` dans les quatre lignes qui suivent.
    private static func zeroDistanceSimultaneousDrags(in source: String) -> [String] {
        let lines = AppSourceGuard.stripComments(source).components(separatedBy: "\n")
        return lines.indices.compactMap { index in
            guard lines[index].contains(".simultaneousGesture(") else { return nil }
            let span = lines[index..<min(index + 4, lines.count)].joined(separator: " ")
            return span.contains("DragGesture(minimumDistance: 0") ? lines[index].trimmingCharacters(in: .whitespaces) : nil
        }
    }

    func test_theLawPerimeter_isDerived_andNotEmpty() {
        let names = Self.lawSurfaces().map(\.lastPathComponent)
        XCTAssertGreaterThan(names.count, 20)
        XCTAssertTrue(names.contains("ElasticPress.swift"))
        XCTAssertTrue(names.contains("CardTapEffect.swift"))
        XCTAssertTrue(names.contains("BubbleStandardLayout+Media.swift"))
    }

    func test_theDetector_seesTheOldPress_andIgnoresADistantDrag() {
        let old = ".simultaneousGesture(\n    DragGesture(minimumDistance: 0)\n        .updating($isPressed) { _, _, _ in }"
        XCTAssertEqual(Self.zeroDistanceSimultaneousDrags(in: old).count, 1)
        XCTAssertTrue(Self.zeroDistanceSimultaneousDrags(in: ".simultaneousGesture(DragGesture(minimumDistance: 20))").isEmpty)
        XCTAssertTrue(Self.zeroDistanceSimultaneousDrags(in: ".gesture(DragGesture(minimumDistance: 0))").isEmpty)
    }

    func test_noLawSurface_posesAZeroDistanceSimultaneousDrag() throws {
        let offenders = try Self.lawSurfaces().flatMap { url -> [String] in
            Self.zeroDistanceSimultaneousDrags(in: try String(contentsOf: url, encoding: .utf8))
                .map { "\(url.lastPathComponent) : \($0)" }
        }
        XCTAssertEqual(offenders, [], "un glissé à distance nulle simultané retient le défilement de la liste")
    }
}
