import XCTest
import MeeshyUI
@testable import Meeshy

/// A `Button`'s tappable region is exactly its label's layout region. The three
/// chrome controls of the fullscreen audio player sized that region below the
/// 44 pt HIG floor — the close control, which is the only way out of the screen,
/// was a 36 pt pill.
///
/// The fix keeps each visible pill at its frozen size (doctrines 82i / 86i, which
/// froze the glyph against Dynamic Type) and wraps it in a 44 pt hit region. These
/// tests lock BOTH halves: a future "cleanup" that grows the pill instead of the
/// target, or drops the target instead of the pill, fails here.
@MainActor
final class AudioFullscreenTouchTargetTests: XCTestCase {

    private func source() throws -> String {
        // Four hops, not three: the first drops the test file itself, and only the
        // fourth lands on apps/ios. Three left the path at apps/ios/MeeshyTests, so
        // every read threw NSFileReadNoSuchFile and every test in here errored out.
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()   // …/Unit/Views
            .deletingLastPathComponent()   // …/Unit
            .deletingLastPathComponent()   // …/MeeshyTests
            .deletingLastPathComponent()   // …/apps/ios
            .appendingPathComponent("Meeshy/Features/Main/Views")
        // #10383 — la page a quitté `AudioFullscreenView.swift` (plafond de
        // taille) : ses contrôles vivent dans la page et son extension.
        return try ["AudioFullscreenPage.swift", "AudioFullscreenPage+Actions.swift",
                    "AudioFullscreenPage+Transcription.swift"]
            .map { try String(contentsOf: url.appendingPathComponent($0), encoding: .utf8) }
            .joined(separator: "\n")
    }

    /// Comments are stripped before matching: an explanatory comment naming
    /// `frame(width: 44…)` must never be what satisfies an assertion, and a comment
    /// sitting between two modifiers must not push them out of a search window.
    private func strippedSource() throws -> String {
        try source()
            .split(separator: "\n", omittingEmptySubsequences: false)
            .map { line -> String in
                guard let range = line.range(of: "//") else { return String(line) }
                return String(line[line.startIndex ..< range.lowerBound])
            }
            .joined(separator: "\n")
    }

    /// The window following an anchor, on comment-stripped source.
    ///
    /// Span measured, not guessed: on stripped source the `.contentShape` sits at
    /// 299 / 326 / 315 characters past its anchor for the close / save / translate
    /// controls. 380 clears the furthest with room for a modifier to be inserted,
    /// and still stops well short of the next control.
    private func window(after anchor: String, in source: String, span: Int = 380) throws -> String {
        guard let range = source.range(of: anchor) else {
            XCTFail("AudioFullscreenView must contain \(anchor)")
            return ""
        }
        let end = source.index(range.upperBound, offsetBy: span, limitedBy: source.endIndex) ?? source.endIndex
        return String(source[range.upperBound ..< end])
    }

    // MARK: - Each control reaches the floor

    func test_closeControl_reachesTheFortyFourPointFloor() throws {
        // The close control is the ONLY way out of the fullscreen player: a missed
        // tap traps the user on the screen. It is the shared chrome close (#8878):
        // the 36 pt disc, its 44 pt frame and its full-rectangle content shape live in
        // `FullscreenChromeDisc`, pinned by the SDK's `FullscreenChromeMetricsTests`.
        let source = try strippedSource()
        let near = try window(after: "FullscreenTopBar(", in: source, span: 60)
        XCTAssertTrue(
            near.contains("onDismiss()"),
            "The fullscreen player's close control is the shared chrome close wired to onDismiss — " +
            "it is the only exit from the screen."
        )
        XCTAssertGreaterThanOrEqual(
            FullscreenChromeMetrics.tapTarget, 44,
            "The shared chrome close exposes a 44 pt hit region."
        )
        XCTAssertGreaterThan(
            FullscreenChromeMetrics.tapTarget, FullscreenChromeMetrics.discDiameter,
            "The hit region overflows the visible disc — that overflow is what the content shape fills."
        )
    }

    func test_saveControl_reachesTheFortyFourPointFloor() throws {
        let source = try strippedSource()
        XCTAssertTrue(
            source.contains("FullscreenChromeDisc(systemImage: FullscreenChromeSymbol.save"),
            "The save control is the shared chrome disc (36 pt visible, 44 pt target)."
        )
        XCTAssertTrue(
            source.contains("height: FullscreenChromeMetrics.tapTarget"),
            "The save control's busy state must keep the 44 pt hit region too."
        )
    }

    /// #26315 — the translate disc and its language menu gave way to the kit's translation mark (K51), the
    /// one every content carries: its `.action` recipe holds the 44 pt target, overflowing its text line.
    func test_translateControl_reachesTheFortyFourPointFloor() throws {
        let source = try strippedSource()
        XCTAssertTrue(
            source.contains("SocialTranslationMark(content: voiceContent"),
            "The translate control is the shared translation mark of the voice."
        )
        XCTAssertFalse(
            source.contains("FullscreenChromeDisc(systemImage: \"translate\""),
            "No screen-specific translate control comes back next to the mark."
        )
        let recipe = MeeshyTranslationMarkRecipe.resolve(
            density: .action, mode: .original, hasToggle: true, isPressed: false, status: .ready, width: 390, reduceMotion: false
        )
        XCTAssertGreaterThanOrEqual(recipe.tapTarget, 44, "The mark exposes a 44 pt hit region.")
    }

    // MARK: - The visuals must not have grown instead

    func test_visiblePillsKeepTheirFrozenSize() throws {
        // This is the assertion that fails if someone "fixes" the floor by enlarging
        // the pills — which would be a design change smuggled in under an
        // accessibility fix, and would break the Dynamic Type freeze of 82i/86i.
        let source = try strippedSource()
        XCTAssertEqual(
            source.components(separatedBy: ".frame(width: 36, height: 36)").count - 1, 0,
            "The 36 pt chrome pills are the shared `FullscreenChromeDisc` now; none is hand-rolled here."
        )
        XCTAssertEqual(FullscreenChromeMetrics.discDiameter, 36,
                       "The shared disc keeps the 36 pt size the two pills had.")
        XCTAssertEqual(
            source.components(separatedBy: ".frame(width: 26, height: 26)").count - 1, 0,
            "The 26 pt translate pill is gone (#10568) — it was lost at the foot of the screen; the shared disc replaces it."
        )
    }

    // MARK: - La capsule d'un fichier son (#21694)

    func test_fileHeroCapsule_reachesTheFortyFourPointFloor() {
        XCTAssertLessThan(AudioFullscreenFileHero.capsuleHeight, 44, "la capsule est dessinée fine")
        XCTAssertGreaterThanOrEqual(
            AudioFullscreenFileHero.capsuleHeight + 2 * AudioFullscreenFileHero.touchOutset, 44,
            "sa marge de toucher invisible la porte à 44 pt sous le doigt"
        )
    }

    /// Le portrait d'un vocal portait « Média suivant » / « Média précédent » pour VoiceOver ; le héros d'un fichier
    /// son n'a pas de portrait, et ces chemins ne doivent pas partir avec lui.
    func test_everyHeroForm_keepsTheCarouselActions() throws {
        let views = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Main/Views")
        let page = try strippedSource()
        let forms = try String(contentsOf: views.appendingPathComponent("AudioFullscreenHeroForms.swift"), encoding: .utf8)
        XCTAssertEqual(
            page.components(separatedBy: "AudioFullscreenCarouselActions(onNext: onNext, onPrevious: onPrevious)").count - 1, 2,
            "le portrait et la capsule portent les mêmes actions de page"
        )
        XCTAssertTrue(forms.contains(".modifier(carousel)"), "la capsule du fichier son pose les actions qu'on lui passe")
        XCTAssertTrue(forms.contains("\"feed.carousel.next\"") && forms.contains("\"feed.carousel.previous\""))
    }

    func test_everyRaisedControlKeepsItsAccessibilityLabel() throws {
        // The motor pass must not cost the screen-reader pass: an icon-only control
        // needs a name. The translate control is no longer one (#26315): the mark
        // says its verb (« Voir en français »), which the kit also gives VoiceOver.
        let source = try strippedSource()
        for key in ["media.download", "audio.fullscreen.airplay"] {
            XCTAssertTrue(
                source.contains(key),
                "\(key) must still name its icon-only control after the touch-target change."
            )
        }
        XCTAssertFalse(
            source.contains("audio.fullscreen.language.choose"),
            "K58 is the only translation sheet: the screen's own language menu does not come back."
        )
    }

    // MARK: - Lecture / pause : l'atome du kit, pourcentage non interactif (#21831)

    func test_transportPlay_isTheKitControl_whosePercentIsNotAButton() throws {
        let source = try strippedSource()
        let control = try window(after: "private func playButton(", in: source, span: 1200)
        XCTAssertTrue(control.contains("AudioPlayerPlayControl("), "une seule façon de jouer un audio : l'atome du kit")
        XCTAssertTrue(control.contains("inFullscreen: true"), "en plein écran, le pourcentage n'est pas un bouton")
        XCTAssertTrue(control.contains("onOpenFullscreen: nil"), "le plein écran ne s'ouvre pas lui-même")
        XCTAssertTrue(source.contains("onChromeInteraction()\n        if player.attachmentId == attachment.id"),
                      "toucher lecture garde le chrome affiché, comme avant")
    }
}

