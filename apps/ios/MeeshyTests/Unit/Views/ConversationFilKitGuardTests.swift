import XCTest
@testable import Meeshy

/// #21691 — le fil de conversation porte le verre et le mouvement du KIT : aucun
/// fichier passé par la passe ne redessine un fond flou (`.ultraThinMaterial`,
/// `adaptiveGlass`, `adaptiveLiquidGlass`) ni ne redéclare un ressort ou une
/// courbe (`.spring(`, `.easeInOut`, `.easeOut(`) — ils passent par
/// `meeshyGlass` / `MeeshyGlassButton` et par les jetons de `MeeshyMotion`, qui
/// respectent « Réduire les animations » par les mêmes API.
final class ConversationFilKitGuardTests: XCTestCase {

    private static let views = "Meeshy/Features/Main/Views/"
    private static let components = "Meeshy/Features/Main/Components/"

    private static let handDrawnGlass = [".ultraThinMaterial", ".adaptiveGlass(", ".adaptiveLiquidGlass("]
    private static let localCurves = [".spring(", ".easeInOut", ".easeOut("]

    /// Les fichiers dont le verre ET le mouvement sont ceux du kit.
    private static let fullyConverted = [
        views + "ConversationLayers/ConversationHeaderGlassGlyph.swift",
        views + "ConversationLayers/ConversationHeaderTalkieButton.swift",
        views + "ConversationLayers/ConversationHeaderBringButton.swift",
        views + "ConversationLayers/ConversationHeaderCallButton.swift",
        views + "ConversationHelperViews.swift",
    ]

    /// Verre du kit, et aucun ressort local ; une courbe nommée par un jeton de
    /// l'app (`FocalMetrics`) peut y rester.
    private static let kitGlassNoSpring = [
        views + "ConversationExpandedHeaderBand.swift",
    ]

    private func source(_ relativeToApp: String) throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent(relativeToApp)
        return AppSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))
    }

    func test_convertedFiles_drawNoGlassOutsideTheKit() throws {
        for file in Self.fullyConverted {
            let text = try source(file)
            for token in Self.handDrawnGlass {
                XCTAssertFalse(text.contains(token), "\(file) redessine un verre hors du kit (\(token))")
            }
        }
    }

    func test_convertedFiles_declareNoLocalCurve() throws {
        for file in Self.fullyConverted {
            let text = try source(file)
            for token in Self.localCurves {
                XCTAssertFalse(text.contains(token), "\(file) redéclare une courbe locale (\(token)) au lieu d'un jeton de MeeshyMotion")
            }
        }
    }

    func test_partlyConvertedFiles_drawNoGlassOutsideTheKit_andDeclareNoSpring() throws {
        for file in Self.kitGlassNoSpring {
            let text = try source(file)
            for token in Self.handDrawnGlass + [".spring("] {
                XCTAssertFalse(text.contains(token), "\(file) : \(token) hors du kit")
            }
        }
    }

    func test_headerGlassButtons_answerThePressThroughTheKitStyle() throws {
        for file in [Self.views + "ConversationLayers/ConversationHeaderBringButton.swift",
                     Self.views + "ConversationLayers/ConversationHeaderCallButton.swift"] {
            let text = try source(file)
            XCTAssertFalse(text.contains(".buttonStyle(.plain)"),
                           "\(file) : `.plain` empêche le verre dessiné de répondre à l'appui")
            XCTAssertTrue(text.contains(".buttonStyle(MeeshyGlassPressStyle())"), file)
        }
    }

    func test_callPills_keepTheSemanticGreen_notTheAccent() throws {
        let call = try source(Self.views + "ConversationLayers/ConversationHeaderCallButton.swift")
        XCTAssertTrue(call.contains(".meeshyGlass(in: Capsule(), tint: MeeshyColors.success"),
                      "la pastille d'un appel en cours est du verre du kit teinté du vert sémantique")
        XCTAssertTrue(call.contains("CallHeaderDurationLabel()"), "la puce « revenir à l'appel » garde sa durée (§104)")
    }
}
