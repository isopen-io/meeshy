import XCTest
@testable import Meeshy
import MeeshyUI

/// The controls of `FriendRequestListView` reach the 44 × 44 pt HIG floor, and stay labelled.
///
/// A `Button`'s tappable region is exactly its label's layout region. Iteration 223i gave the back chevron — the
/// screen's only exit — a 44 pt frame, and wrapped the 36 pt Decline / Accept glyph pills in 44 pt targets. Two of the
/// three controls are socially irreversible — a missed tap on Accept lands on Decline, so the failure mode is not
/// "nothing happened" but **the opposite action**.
///
/// Vue Amis v3 (O2, #22739) replaced the two glyph pills by the LABELLED kit buttons of the Friends view: « Refuser »
/// (soft) and « Accepter » (primary), read in full instead of guessed from a cross and a check. The screen no longer
/// hand-rolls its row: it mounts the shared request row (`RequestsTab` → `FriendRequestRow` →
/// `FriendRequestAnswerButtons`). The intent of this guard is unchanged — every control reaches the 44 pt floor and
/// keeps its VoiceOver label — but the witnesses moved with the code: the back control is still checked here, the two
/// answers where they now live, and the floor of a 36 pt kit button is read from the kit's own recipe rather than
/// from a `.frame` literal.
@MainActor
final class FriendRequestListTouchTargetTests: XCTestCase {

    private static let appRoot = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent()   // Views
        .deletingLastPathComponent()   // Unit
        .deletingLastPathComponent()   // MeeshyTests
        .deletingLastPathComponent()   // apps/ios

    private static let view = "Meeshy/Features/Main/Views/FriendRequestListView.swift"

    private func readSource() throws -> String {
        try String(contentsOf: Self.appRoot.appendingPathComponent(Self.view), encoding: .utf8)
    }

    /// Production source with comments dropped, so asserting the *absence* of
    /// a value is not defeated by a comment that documents it. Shared stripper:
    /// the old prefix-only filter let a TRAILING comment defeat the assertion.
    private func code() throws -> String {
        AppSourceGuard.stripComments(try readSource())
    }

    private func occurrences(of needle: String, in haystack: String) -> Int {
        guard !needle.isEmpty else { return 0 }
        var count = 0
        var index = haystack.startIndex
        while let found = haystack.range(of: needle, range: index..<haystack.endIndex) {
            count += 1
            index = found.upperBound
        }
        return count
    }

    /// Text within `window` characters after `anchor`. Anchoring matters here:
    /// after this iteration the file contains three 44 pt frames and three
    /// `contentShape` calls, so a global `contains` would pass even if the back
    /// button — the worst offender — had been left untouched.
    private func slice(after anchor: String, window: Int, in source: String) throws -> String {
        let range = try XCTUnwrap(source.range(of: anchor), "anchor '\(anchor)' not found")
        let end = source.index(range.upperBound, offsetBy: window, limitedBy: source.endIndex)
            ?? source.endIndex
        return String(source[range.upperBound..<end])
    }

    // MARK: - Back control — the sole exit, and the smallest target

    /// `alignment: .leading` is load-bearing: a bare `.frame(width: 44, height: 44)`
    /// would centre the chevron in its box and shift it ~13 pt right. Leading
    /// alignment keeps the glyph exactly where it was and grows the hit region
    /// right and down instead.
    ///
    /// The slice is taken from **comment-stripped** source: a comment naming
    /// `frame(width: 44…)` must not be able to satisfy the assertion. The
    /// region is then WHITESPACE-NORMALISED before matching — the shared
    /// stripper keeps line structure (a stripped comment leaves its
    /// indentation), so raw char distances depend on how much prose sat
    /// between the glyph and its frame; that is exactly the fixed-window rot
    /// this guard once fell to (window 260, real offsets 216/287 under the
    /// shared stripper). Normalising makes the assertion depend on the CODE,
    /// not the commentary volume; 400 chars bounds the search region without
    /// reaching the next control.
    func test_backControl_reachesTheTouchTargetFloorWithoutMovingTheGlyph() throws {
        let source = try code()
        let region = try slice(after: "Image(systemName: \"chevron.backward\")", window: 400, in: source)
        let normalized = region.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")

        XCTAssertTrue(
            normalized.contains("frame(width: 44, height: 44, alignment: .leading)"),
            "The back control is the screen's only exit and had no frame at all (~17 pt). It must " +
            "reach 44x44, leading-aligned so the chevron does not move."
        )
        XCTAssertTrue(
            normalized.contains("contentShape"),
            "Without contentShape the transparent area between the glyph and the 44 pt edge does " +
            "not reliably participate in hit-testing, so the enlarged frame buys nothing."
        )
    }

    /// The header is a symmetric `HStack`: `[back] Spacer() [title] Spacer() [Color.clear]`.
    /// The trailing counterweight must mirror the back control, otherwise the
    /// title is no longer centred.
    func test_headerCounterweight_mirrorsTheBackControl() throws {
        let source = try code()

        XCTAssertTrue(
            source.contains("Color.clear.frame(width: 44)"),
            "The header counterweight must match the back control's new width so the title stays centred."
        )
        XCTAssertFalse(
            source.contains("Color.clear.frame(width: 24)"),
            "The old 24 pt counterweight must be replaced, not left alongside the new one."
        )
    }

    // MARK: - Decline / Accept — labelled kit buttons, socially irreversible

    private func answers() throws -> String {
        AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Contacts/FriendRequestAnswer.swift"))
    }

    /// The screen mounts the shared request row instead of hand-rolling two glyph pills.
    func test_requestRows_areTheSharedRequestRowOfTheFriendsView() throws {
        let source = try code()

        XCTAssertTrue(source.contains("RequestsTab("), "The request rows are the Friends view's rows.")
        XCTAssertTrue(source.contains("section: .received"), "This screen lists the requests RECEIVED.")
        XCTAssertFalse(
            source.contains("frame(width: 36, height: 36)"),
            "The 36 pt glyph pills are gone: Decline and Accept are labelled kit buttons now."
        )
        XCTAssertFalse(
            source.contains("viewModel.reject(requestId:"),
            "Answering a request goes through the shared row, not a second hand-rolled path."
        )
    }

    /// « Refuser » then « Accepter », as kit buttons: the soft one first, the primary one last.
    func test_requestAnswers_areLabelledKitButtons_declineSoft_acceptPrimary() throws {
        let source = try answers()

        XCTAssertEqual(occurrences(of: "MeeshyButton(", in: source), 2, "Exactly two answers: decline and accept.")
        let decline = try XCTUnwrap(source.range(of: "MeeshyButton(FriendRequestAnswerCopy.decline, kind: .tinted, size: .s36"))
        let accept = try XCTUnwrap(source.range(of: "MeeshyButton(FriendRequestAnswerCopy.accept, kind: .primary, size: .s36"))
        XCTAssertLessThan(decline.lowerBound, accept.lowerBound, "Decline comes first, Accept last.")
        XCTAssertEqual(FriendRequestAnswerCopy.accept.isEmpty, false)
        XCTAssertEqual(FriendRequestAnswerCopy.decline.isEmpty, false)
    }

    /// A 36 pt kit button keeps a 44 pt touch target: the kit's recipe says so, for both kinds used here.
    func test_requestAnswers_reachTheTouchTargetFloor() {
        for kind in [MeeshyButtonKind.tinted, .primary] {
            let recipe = MeeshyButtonRecipe.resolve(kind: kind, size: .s36, shape: .capsule, isPressed: false,
                                                    isEnabled: true, isPending: false, isDeferred: false,
                                                    isDestructive: false, reduceMotion: false)
            XCTAssertEqual(recipe.height, 36, "The visible capsule stays at 36 pt.")
            XCTAssertGreaterThanOrEqual(recipe.tapHeight, 44, "… inside a 44 pt touch target.")
        }
    }

    // MARK: - Coverage lock

    /// If this screen gains a second control of its own, these counts fail rather than letting it ship below the
    /// floor unnoticed. The two answers are counted where they live.
    func test_everyControlOnTheScreenIsCoveredAndLabelled() throws {
        let source = try code()

        XCTAssertEqual(
            occurrences(of: "frame(width: 44, height: 44", in: source)
                + occurrences(of: ".meeshyTapTarget()", in: source), 1,
            "Exactly one control declared on this screen (back) — it needs a 44 pt target."
        )
        XCTAssertEqual(
            occurrences(of: ".accessibilityLabel(", in: source), 1,
            "The back control keeps its localized VoiceOver label."
        )
        XCTAssertEqual(
            occurrences(of: ".accessibilityLabel(", in: try answers()), 2,
            "Decline and Accept each keep a VoiceOver label that names the person."
        )
    }
}
