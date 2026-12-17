import XCTest
@testable import Meeshy

/// **Ce qui sert à éditer ne se construit pas au lancement** (#24180).
///
/// Mesuré sur iPhone 18 Pro Max, build Release, trois démarrages à froid : `ComposerLookPainterAdapter.install()`,
/// appelé dans `main`, construisait ses effets de visage — un `CIContext` et une sonde Vision — sur le fil
/// principal, dans la première seconde, pour un outil que l'utilisateur n'a pas encore ouvert.
final class LaunchDefersHeavyInitTests: XCTestCase {

    private func source(_ path: String) throws -> String {
        try String(
            contentsOf: URL(fileURLWithPath: #filePath)
                .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
                .appendingPathComponent(path),
            encoding: .utf8
        )
    }

    func test_theLookPainter_buildsItsFaceEffectsAtTheFirstLook_notAtInstall() throws {
        let adapter = try source("Meeshy/Features/Composer/ComposerLookPainterAdapter.swift")

        XCTAssertFalse(adapter.contains("private let stillFaces = ComposerFaceEffects.export()"),
                       "une propriété stockée se construit avec l'adaptateur, donc au lancement")
        XCTAssertTrue(adapter.contains("private static let stillFaceEffects = ComposerFaceEffects.export()"))
    }

    func test_theLookPainter_stillInstallsAtLaunch() throws {
        let launch = try source("Meeshy/MeeshyLaunch.swift")

        XCTAssertTrue(launch.contains("ComposerLookPainterAdapter.install()"),
                      "avant lui, un look se lit neutre : il reste posé au lancement, seuls ses effets attendent")
    }

    func test_theTalkiePlayer_buildsItsAudioEngineAtTheFirstVoice_notAtInit() throws {
        let player = try source("Meeshy/Features/Talkie/TalkieVoicePlayer.swift")
        let initializer = try XCTUnwrap(player.range(of: "        stage: any TalkieVoiceStageProviding = TalkieVoiceStage.shared\n    ) {"))

        XCTAssertFalse(player.contains("private let engine = AVAudioEngine()"),
                       "TalkieCenter.shared naît dans le body d'OverlayHost : un moteur stocké se monte au lancement")
        XCTAssertTrue(player.contains("private lazy var engine: AVAudioEngine = {"))
        XCTAssertFalse(player[initializer.upperBound...].prefix(400).contains("engine.attach"))
    }

    /// `FriendSuggestionBanner` résout le cadre de sa bannière dès la première image de la liste : un argument
    /// par défaut `= .shared` s'évalue AVANT le corps, donc même sans cadre équipé, et décodait le catalogue JSON
    /// des cadres sur le fil principal (~7 ms par démarrage à froid, iPhone, Release).
    func test_theDecorResolver_readsTheEmbeddedCatalogsOnlyWhenADecorIsEquipped() throws {
        let resolver = try source("../../packages/MeeshySDK/Sources/MeeshySDK/Appearance/ProfileDecor.swift")

        XCTAssertFalse(resolver.contains("bannerFrame(_ item: ServedProfileDecorItem?, catalog: BannerFrameCatalog = .shared"))
        XCTAssertFalse(resolver.contains("bannerPaint(photo: String?, decor: ServedProfileDecorItem?, catalog: AppearanceCatalog = .shared"))
        XCTAssertTrue(resolver.contains("bannerFrame(_ item: ServedProfileDecorItem?, catalog: BannerFrameCatalog? = nil"))
        XCTAssertTrue(resolver.contains("bannerPaint(photo: String?, decor: ServedProfileDecorItem?, catalog: AppearanceCatalog? = nil"))
    }
}
