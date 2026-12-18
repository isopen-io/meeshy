import XCTest
import MeeshyUI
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

    /// La racine de l'app porte `meeshyHardwareKeyboardHost()` : l'initialiseur d'un `@State` s'évalue à CHAQUE
    /// construction du modificateur, et `GCKeyboard.coalesced` monte GameController au premier appel — sous la
    /// première image du démarrage à froid (iPhone, Release, #24180). En largeur compacte les raccourcis ne
    /// s'affichent jamais : la sonde n'y a rien à dire.
    func test_theHardwareKeyboardProbe_neverRunsInTheStateInitializer_norInCompactWidth() throws {
        let host = try source("../../packages/MeeshySDK/Sources/MeeshyUI/Kit/MeeshyKeyShortcut.swift")

        XCTAssertFalse(host.contains("@State private var isConnected = MeeshyHardwareKeyboard.isConnected"))
        XCTAssertTrue(host.contains("@State private var isConnected = false"))
        XCTAssertTrue(host.contains("guard MeeshyKeyShortcutLaw.probesKeyboard(isCompactWidth: sizeClass == .compact) else { return }"))
        XCTAssertFalse(MeeshyKeyShortcutLaw.probesKeyboard(isCompactWidth: true))
        XCTAssertTrue(MeeshyKeyShortcutLaw.probesKeyboard(isCompactWidth: false))
    }

    /// La première conversation ouverte construisait `StickerPackRevisionStore.shared` sur le fil principal,
    /// en énumérant les paquets de l'application et en lisant l'index du cache pré-rempli (#24171). Sans
    /// `@concurrent`, une fonction `nonisolated async` hérite ici de l'acteur appelant (SE-0461) : la tâche
    /// lancée depuis le MainActor y restait.
    func test_theStickerRevisionStore_isBuiltOffTheMainThreadAfterLaunch() throws {
        let launch = try source("Meeshy/MeeshyApp+LaunchSequence.swift")

        XCTAssertTrue(launch.contains("Task(priority: .utility) { await Self.buildStickerRevisionsOffMain() }"))
        XCTAssertTrue(launch.contains("@concurrent nonisolated static func buildStickerRevisionsOffMain() async { _ = StickerPackRevisionStore.shared }"))
    }

    /// Le premier post ou la première story ouverts créaient le contexte Core Image partagé (Metal, ≈ 20 ms)
    /// sur le fil principal, au milieu de leur première image (iPhone, Release, #24213).
    func test_theStoryRenderingContext_isBuiltOffTheMainThreadAfterLaunch() throws {
        let launch = try source("Meeshy/MeeshyApp+LaunchSequence.swift")

        XCTAssertTrue(launch.contains("Task(priority: .utility) { await Self.buildStoryRenderingOffMain() }"))
        XCTAssertTrue(launch.contains("@concurrent nonisolated static func buildStoryRenderingOffMain() async { _ = StoryRenderingContext.shared }"))
    }
}
