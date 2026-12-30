import XCTest

/// #25399 — les primitives touchées par la passe s'animent par les jetons de
/// MeeshyMotion (K26) : aucun ressort ni easeIn/easeInOut redéclaré, et
/// « Réduire les animations » passe par les mêmes API.
final class PrimitivesMotionKitSourceGuardTests: XCTestCase {

    private static let files = [
        "Primitives/EmojiReactionPicker.swift",
        "Primitives/EmojiFullPickerSheet.swift",
        "Primitives/MeeshyAvatar.swift",
        "Primitives/CachedAsyncImage.swift",
        "Primitives/ProgressiveCachedImage.swift",
        "Notifications/NotificationListScreen.swift",
        "Conversation/ConversationSettingsView.swift",
    ]

    private func source(_ relative: String) throws -> String {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        return try String(contentsOf: root.appendingPathComponent("Sources/MeeshyUI/\(relative)"), encoding: .utf8)
    }

    func test_fichiersTouches_neRedeclarentAucunRessort() throws {
        for file in Self.files {
            let code = try source(file)
            XCTAssertFalse(code.contains(".spring(response:"), "\(file) redéclare un ressort")
        }
    }

    func test_arriveeDesPixels_passeParLaRecetteReveal() throws {
        let code = try source("Primitives/CachedAsyncImage.swift") + source("Primitives/ProgressiveCachedImage.swift")
        XCTAssertFalse(code.contains(".easeIn(duration:"))
        XCTAssertFalse(code.contains(".easeInOut(duration:"))
        XCTAssertTrue(code.contains("MeeshyMotion.animation(named: .reveal"))
    }

    func test_barreDeReactions_portLeVerreDuKit() throws {
        let code = try source("Primitives/EmojiReactionPicker.swift")
        XCTAssertFalse(code.contains("Capsule().fill(.ultraThinMaterial)"))
        XCTAssertFalse(code.contains("Capsule().fill(.regularMaterial)"))
        XCTAssertTrue(code.contains(".meeshyGlass(in: Capsule()"))
    }

    func test_pastilleDePresence_garderLAsymetrieDe9047() throws {
        let code = try source("Primitives/MeeshyAvatar.swift")
        XCTAssertTrue(code.contains(".asymmetric("), "le sortant rétrécit, l'entrant rebondit")
        XCTAssertTrue(code.contains("MeeshyMotion.animation(.morph, reduce: false)?.delay(0.12)"))
    }
}
