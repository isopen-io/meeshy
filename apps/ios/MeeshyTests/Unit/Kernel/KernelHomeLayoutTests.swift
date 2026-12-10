import SwiftUI
import XCTest
@testable import Meeshy
import MeeshySDK

/// K2 / K3 (#22450) — le Kernel ouvert dans l'onglet Meeshy : ses puces, sa
/// rangée de récents, et la carte « Quand le Kernel se referme » d'un dossier à
/// code propre, telles que la planche `Meeshy-Kernel.dc.html` les dessine.
@MainActor
final class KernelHomeLayoutTests: XCTestCase {

    // MARK: - K1 · le pavé dans le panneau

    func test_raised_thePadNeedsTheLargePanel_neverLowersIt() {
        XCTAssertEqual(ComposerPanelDetent.compact.raised(to: .large), .large)
        XCTAssertEqual(ComposerPanelDetent.medium.raised(to: .large), .large)
        XCTAssertEqual(ComposerPanelDetent.large.raised(to: .medium), .large)
    }

    /// Le câblage entier : le pavé apparaît DANS une page du panneau, la page le demande, le panneau monte.
    func test_unlockPad_mountedUnderThePanelRequests_raisesThePanelToLarge() throws {
        let model = KernelVaultModel(service: MockKernelService(status: try KernelVaultModelTests.status(failures: 0, before: 3)),
                                     opaque: MockKernelOpaque(), backgroundTasks: RecordingBackgroundTasks())
        let recorder = DetentRecorder()
        render(PanelHarness(model: model, recorder: recorder))

        XCTAssertEqual(recorder.detents.last, .large)
    }

    /// Le câblage de l'assistant : une étape numérotée DANS une page du panneau le fait monter à sa grande hauteur.
    func test_setupView_numberedStepUnderThePanel_raisesThePanelToLarge() throws {
        let model = try Self.setupModel()
        model.beginSetup()
        model.setupFlow.continueFromKind()
        XCTAssertNotNil(model.setupFlow.stepNumber)
        let recorder = DetentRecorder()

        render(SetupPanelHarness(model: model, recorder: recorder))

        XCTAssertEqual(recorder.detents.last, .large)
    }

    /// La bienvenue N0 (l'état d'un assistant neuf, avant « Commencer ») laisse le panneau où il est.
    func test_setupView_welcomeUnderThePanel_leavesThePanelWhereItIs() throws {
        let model = try Self.setupModel()
        XCTAssertEqual(model.setupFlow.step, .welcome)
        XCTAssertNil(model.setupFlow.stepNumber)
        let recorder = DetentRecorder()

        render(SetupPanelHarness(model: model, recorder: recorder))

        XCTAssertEqual(recorder.detents, [])
    }

    private static func setupModel() throws -> KernelVaultModel {
        KernelVaultModel(service: MockKernelService(status: try KernelVaultModelTests.status(failures: 0, before: 3)),
                         opaque: MockKernelOpaque(), backgroundTasks: RecordingBackgroundTasks())
    }

    private struct SetupPanelHarness: View {
        let model: KernelVaultModel
        let recorder: DetentRecorder
        @State private var detent = ComposerPanelDetent.compact
        @State private var fieldFocused = false

        var body: some View {
            KernelSetupView(model: model, onClose: {})
                .modifier(ComposerPanelPageRequests(fieldFocused: $fieldFocused, detent: $detent, reduceMotion: true))
                .adaptiveOnChange(of: detent) { _, value in recorder.detents.append(value) }
        }
    }

    private final class DetentRecorder {
        var detents: [ComposerPanelDetent] = []
    }

    private struct PanelHarness: View {
        let model: KernelVaultModel
        let recorder: DetentRecorder
        @State private var detent = ComposerPanelDetent.compact
        @State private var fieldFocused = false

        var body: some View {
            KernelUnlockView(model: model, info: model.lockInfo, onCancel: {})
                .modifier(ComposerPanelPageRequests(fieldFocused: $fieldFocused, detent: $detent, reduceMotion: true))
                .adaptiveOnChange(of: detent) { _, value in recorder.detents.append(value) }
        }
    }

    private var window: UIWindow?

    private func render(_ view: some View) {
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 402, height: 874))
        window.rootViewController = UIHostingController(rootView: view)
        window.makeKeyAndVisible()
        self.window = window
        for _ in 0..<8 {
            window.layoutIfNeeded()
            RunLoop.main.run(until: Date().addingTimeInterval(0.05))
        }
    }

    override func tearDown() async throws {
        window?.rootViewController = nil
        window?.isHidden = true
        window = nil
        try await super.tearDown()
    }

    func test_unlockTitle_planche_tonKernel_whateverTheDeviceLanguage() throws {
        let french = try XCTUnwrap(Bundle.main.path(forResource: "fr", ofType: "lproj").flatMap(Bundle.init(path:)))
        XCTAssertEqual(french.localizedString(forKey: "kernel.unlock.title", value: nil, table: nil), "Ton Kernel")
        XCTAssertEqual(KernelUnlockView.title(category: nil), String(localized: "kernel.unlock.title"))
    }

    // MARK: - K2 · les puces

    /// #23117 — les dossiers restent, la puce « Tout » liste tout : plus aucune puce qui redouble une carte de dossier.
    func test_chips_foldersThenAllThenSettings_noFolderChipRepeatsAFolderCard() {
        XCTAssertEqual(KernelHomeChip.scrolling + KernelHomeChip.pinned, [.folders, .all, .settings])
    }

    func test_home_opensOnTheFolders() {
        XCTAssertEqual(KernelHomeChip.home, .folders)
    }

    /// « Tout » : chaque élément des dossiers lisibles, du plus récent au plus ancien, sans perte ni doublon.
    func test_all_mergesEveryReadableFolder_newestFirst() {
        let day = { (d: Double) in Date(timeIntervalSince1970: d * 86_400) }
        let merged = KernelAllItems.merged([[("photo", day(3)), ("photo-2", day(1))], [("pdf", day(2))], []]) { $0.1 }
        XCTAssertEqual(merged.map(\.0), ["photo", "pdf", "photo-2"])
    }

    func test_all_listsOnlyReadableFoldersThatInheritTheKernelCode() {
        let folders = KernelAllItems.folders(readable: { $0 != .audio }, mode: { $0 == .document ? .ownCode : .inherited })
        XCTAssertEqual(folders, [.image, .video], "un dossier à code propre s'ouvre depuis sa carte, où sa minute se compte")
    }

    /// Choisir montre l'élément AVANT « Envoyer une copie » ; gérer ouvre la visionneuse.
    func test_touch_picking_previewsBeforeSendingACopy_browsing_views() {
        XCTAssertEqual(KernelEntryTouch.resolve(picking: true), .previewToSend)
        XCTAssertEqual(KernelEntryTouch.resolve(picking: false), .view)
    }

    func test_homeView_declaresItsSheetsOnce_andNoInertNavigationTitle() throws {
        let home = try String(contentsOf: Self.kernelFolder.appendingPathComponent("KernelHomeView.swift"), encoding: .utf8)
        XCTAssertFalse(home.contains(".navigationTitle("), "aucune pile de navigation : le titre est inerte")
        XCTAssertEqual(home.components(separatedBy: "KernelViewerView(").count - 1, 1, "une seule visionneuse")
        XCTAssertEqual(home.components(separatedBy: ".modifier(KernelPickExit(").count - 1, 1, "un seul avertissement S7")
    }

    private static var kernelFolder: URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Kernel")
    }

    /// Le RENDU, pas la constante : sur un écran étroit et à une taille d'accessibilité, les puces qui filtrent
    /// débordent et défilent, « Réglages » reste entière à l'écran.
    func test_settingsChip_narrowScreenAtAccessibilitySize_staysEntirelyOnScreen() throws {
        let width: CGFloat = 320
        let screen = RenderedScreen(
            KernelHomeChipsBar(selected: .folders, onShow: { _ in }, onSettings: {}).dynamicTypeSize(.accessibility3),
            size: CGSize(width: width, height: 400))

        let settings = try XCTUnwrap(screen.frame(of: KernelHomeChipsBar.settingsIdentifier))

        XCTAssertGreaterThan(settings.minX, 0)
        XCTAssertLessThanOrEqual(settings.maxX, width)
        screen.dismount()
    }

    /// Le Kernel ouvert entier, à la plus grande taille, à la largeur d'un iPhone : rien ne déborde du panneau —
    /// ni « Réglages », ni « Sortir », sous la phrase qui dit comment ajouter.
    func test_home_largestAccessibilitySize_nothingSpillsOutOfThePanel() async throws {
        let width: CGFloat = 402
        let model = try await Self.openedModel()
        let screen = RenderedScreen(KernelHomeView(model: model, onExit: {}).dynamicTypeSize(.accessibility5),
                                    size: CGSize(width: width, height: 874))

        let settings = try XCTUnwrap(screen.frame(of: KernelHomeChipsBar.settingsIdentifier))
        let exit = try XCTUnwrap(screen.frame(labeledPrefix: KernelHomeCopy.exit))

        XCTAssertGreaterThanOrEqual(settings.minX, 0)
        XCTAssertLessThanOrEqual(settings.maxX, width, "Réglages déborde : \(settings)")
        XCTAssertGreaterThanOrEqual(exit.minX, 0, "Sortir déborde : \(exit)")
        XCTAssertLessThanOrEqual(exit.maxX, width, "Sortir déborde : \(exit)")
        try Self.keepCapture(of: screen, named: "kernel-k2-ax5")
        screen.dismount()
    }

    /// La recette visuelle d'un témoin de disposition : la capture rendue, dans le dossier temporaire de l'hôte.
    private static func keepCapture(of screen: RenderedScreen, named name: String) throws {
        guard let data = screen.snapshotPNG() else { return }
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("\(name).png")
        try data.write(to: url)
        print("RECETTE-22450 capture : \(url.path)")
    }

    private static func openedModel() async throws -> KernelVaultModel {
        let exportKey = Data((0..<64).map { UInt8($0) })
        let grant = try KernelVaultModelTests.grant(exportKey: exportKey, masterKey: KernelCrypto.randomKey())
        let model = KernelVaultModel(service: MockKernelService(status: try KernelVaultModelTests.status(failures: 0, before: 3), grant: grant),
                                     opaque: MockKernelOpaque(exportKey: exportKey.base64URLEncodedKernel()),
                                     backgroundTasks: RecordingBackgroundTasks())
        _ = await model.unlock(code: "code-du-kernel-1")
        XCTAssertTrue(model.isOpen)
        return model
    }

    // MARK: - K3 · l'en-tête d'un dossier

    func test_folderHeader_shortTitle_centeredOnTheScreen() throws {
        let width: CGFloat = 402
        let screen = RenderedScreen(KernelFolderHeader(title: "Documents", onBack: {}).dynamicTypeSize(.large),
                                    size: CGSize(width: width, height: 200))

        let title = try XCTUnwrap(screen.frame(of: KernelFolderHeader.titleIdentifier))

        XCTAssertEqual(title.midX, width / 2, accuracy: 1)
        screen.dismount()
    }

    func test_folderHeader_longTitleAtAccessibilitySize_neverCoversTheBackButton() throws {
        let screen = RenderedScreen(
            KernelFolderHeader(title: "Documentos e arquivos importantes da família", onBack: {})
                .dynamicTypeSize(.accessibility5),
            size: CGSize(width: 320, height: 300))

        let back = try XCTUnwrap(screen.frame(of: KernelFolderHeader.backIdentifier))
        let title = try XCTUnwrap(screen.frame(of: KernelFolderHeader.titleIdentifier))

        XCTAssertFalse(back.intersects(title), "le titre \(title) recouvre le retour \(back)")
        XCTAssertLessThanOrEqual(title.maxX, 320)
        XCTAssertGreaterThanOrEqual(back.height, MeeshyControlSize.tapTarget)
        screen.dismount()
    }

    /// K3 dans un panneau bas, à la plus grande taille : la carte défile, l'en-tête reste à l'écran.
    func test_folderWithRules_lowPanelAtAccessibilitySize_headerStaysOnScreen() throws {
        let screen = RenderedScreen(
            VStack(spacing: 8) {
                KernelFolderHeader(title: "Musique", onBack: {})
                Color.clear.frame(maxHeight: .infinity)
                KernelLockRulesFooter()
            }
            .dynamicTypeSize(.accessibility5),
            size: CGSize(width: 402, height: 420), hostSafeArea: false)

        let back = try XCTUnwrap(screen.frame(of: KernelFolderHeader.backIdentifier))

        XCTAssertGreaterThanOrEqual(back.minY, 0, "l'en-tête est poussé hors du panneau : \(back)")
        try Self.keepCapture(of: screen, named: "kernel-k3-ax5")
        screen.dismount()
    }

    // MARK: - Le champ alphanumérique rend la place au clavier

    func test_fieldFocusReport_focusThenLeave_thePanelShrinksThenGetsItsHeightBack() {
        let driver = FocusDriver()
        let recorder = FocusRecorder()
        render(FocusHarness(driver: driver, recorder: recorder))

        driver.focused = true
        pump()
        driver.mounted = false
        pump()

        XCTAssertEqual(recorder.values, [true, false])
    }

    func test_fieldFocusReport_pageDisappearsWithoutFocus_saysNothing() {
        let driver = FocusDriver()
        let recorder = FocusRecorder()
        render(FocusHarness(driver: driver, recorder: recorder))

        driver.mounted = false
        pump()

        XCTAssertEqual(recorder.values, [])
    }

    private final class FocusDriver: ObservableObject {
        @Published var focused = false
        @Published var mounted = true
    }

    private final class FocusRecorder {
        var values: [Bool] = []
    }

    /// Le panneau tel que la barre le monte (`ComposerPanelPageRequests`) : on lit ce qu'il RÉPOND, pas l'appel.
    private struct FocusHarness: View {
        @ObservedObject var driver: FocusDriver
        let recorder: FocusRecorder
        @State private var detent = ComposerPanelDetent.medium
        @State private var fieldFocused = false

        var body: some View {
            ZStack {
                Color.clear
                if driver.mounted { Color.clear.modifier(ComposerPanelFieldFocusReport(focused: driver.focused)) }
            }
            .modifier(ComposerPanelPageRequests(fieldFocused: $fieldFocused, detent: $detent, reduceMotion: true))
            .adaptiveOnChange(of: fieldFocused) { _, value in recorder.values.append(value) }
        }
    }

    private func pump() {
        for _ in 0..<6 {
            window?.layoutIfNeeded()
            RunLoop.main.run(until: Date().addingTimeInterval(0.05))
        }
    }

    func test_chips_onlyFoldersAndAllFilter_settingsIsAnAction() {
        XCTAssertTrue(KernelHomeChip.folders.filters)
        XCTAssertTrue(KernelHomeChip.all.filters)
        XCTAssertFalse(KernelHomeChip.settings.filters)
    }

    // MARK: - K2 · les récents

    func test_recents_newestFirst_capToFour() throws {
        let rows = try [Self.row("a", .image, "2026-12-01"), Self.row("b", .image, "2026-12-05"),
                        Self.row("c", .video, "2026-12-03"), Self.row("d", .video, "2026-12-06"),
                        Self.row("e", .document, "2026-12-04")]

        XCTAssertEqual(KernelRecents.latest(rows).map(\.id), ["d", "b", "e", "c"])
    }

    func test_recents_aFolderWithItsOwnCode_neverFeedsThem_evenDuringItsMinute() {
        let folders = KernelRecents.folders(readable: { _ in true }, mode: { $0 == .document ? .ownCode : .inherited })

        XCTAssertEqual(folders, [.image, .video, .audio])
    }

    func test_recents_aFolderNotReadable_neverFeedsThem() {
        let folders = KernelRecents.folders(readable: { $0 == .image }, mode: { _ in .inherited })

        XCTAssertEqual(folders, [.image])
    }

    func test_recents_emptyVault_noRow() {
        XCTAssertTrue(KernelRecents.latest([]).isEmpty)
    }

    // MARK: - K3 · la règle de verrouillage

    func test_lockRules_shownOnlyInAFolderWithItsOwnCode() {
        XCTAssertTrue(KernelLockRules.isShown(for: .ownCode))
        XCTAssertFalse(KernelLockRules.isShown(for: .inherited))
    }

    func test_lockRules_fourLines_leaveLocksFirst_noPadlockLast() {
        XCTAssertEqual(KernelLockRules.all, [.leavingLocks, .folderMinute, .backInTime, .noPadlock])
        XCTAssertTrue(KernelLockRules.all.allSatisfy { !$0.text.isEmpty })
    }

    // MARK: - L'assistant tient dans le panneau (N1a–N2c)

    func test_setupPanelNeed_welcome_leavesThePanelWhereItIs() {
        XCTAssertNil(KernelSetupView.panelNeed(stepNumber: nil))
    }

    func test_setupPanelNeed_numberedStep_raisesThePanelToItsLargeHeight() {
        for step in 1...5 {
            XCTAssertEqual(KernelSetupView.panelNeed(stepNumber: step), .large, "étape \(step)")
        }
    }

    // MARK: - N3 : un code faux ne répète pas deux fois la même ligne

    func test_warning_afterAWrongCode_saysWrongWithoutRepeatingTheRemainingLine() throws {
        let next = Self.lockInfo(failures: 1)
        let line = try XCTUnwrap(KernelUnlockView.remaining(next))

        let warning = try XCTUnwrap(KernelUnlockView.warning(for: .wrong(next)))

        XCTAssertNotEqual(warning, line, "l'alerte répète le sous-titre")
        XCTAssertFalse(warning.contains("\(next.attemptsBeforeNextConsequence)"), "l'alerte compte encore les essais : \(warning)")
    }

    func test_warning_afterAnError_showsTheServerMessage_andPauseLeavesItAlone() {
        XCTAssertEqual(KernelUnlockView.warning(for: .error("Réseau indisponible")), "Réseau indisponible")
        XCTAssertNil(KernelUnlockView.warning(for: .paused(Date())))
        XCTAssertNil(KernelUnlockView.warning(for: .opened))
    }

    /// N3 : un échec, puis une relecture de l'état qui échoue — le sous-titre
    /// dit toujours les essais restants rendus par l'échec.
    func test_lockLine_afterAWrongCodeWhenTheHostDidNotReread_isTheFailureAnswer() throws {
        let next = Self.lockInfo(failures: 1)
        let staleHost = Self.lockInfo(failures: 0)

        let line = KernelUnlockView.lockLine(host: staleHost, lastFailure: KernelUnlockView.failure(after: .wrong(next)))

        XCTAssertEqual(line, next)
        XCTAssertNotNil(KernelUnlockView.remaining(line))
    }

    func test_lockLine_withoutAFailureAnswer_isTheHost() {
        let host = Self.lockInfo(failures: 2)
        XCTAssertEqual(KernelUnlockView.lockLine(host: host, lastFailure: nil), host)
    }

    // MARK: - N3 / N5 rendus : ce que l'écran dit après un code faux

    /// Un code faux, puis une relecture de l'état qui échoue (réseau) : l'alerte
    /// dit le code faux, le sous-titre garde les essais rendus par l'échec.
    func test_unlockView_wrongCodeThenStatusReadFails_showsWrongAndTheRemainingAttempts() async throws {
        let (model, service) = try await Self.lockedModel()
        await service.rejectNextUnlock(with: try Self.unlockFailure(failures: 1, before: 2, nextFailureDestroys: false))
        await service.failStatusReads()
        let screen = RenderedScreen(UnlockHarness(model: model), hostSafeArea: false)
        defer { screen.dismount() }

        try await Self.typeCode(on: screen)

        let wrong = try XCTUnwrap(KernelUnlockView.warning(for: .wrong(Self.lockInfo(failures: 1))))
        let remaining = try XCTUnwrap(KernelUnlockView.remaining(Self.served(failures: 1, before: 2)))
        let shown = await Self.waitUntil { screen.says(wrong) && screen.says(remaining) }
        XCTAssertTrue(shown, "après un code faux, l'écran dit : \(screen.labels)")
    }

    /// N5 : l'échec annonce que le prochain détruit, la relecture échoue —
    /// le dernier avertissement paraît quand même, avant tout nouvel essai.
    func test_unlockView_failureSaysNextDestroysButHostIsStale_showsTheFinalWarning() async throws {
        let (model, service) = try await Self.lockedModel()
        XCTAssertFalse(model.lockInfo.nextFailureDestroys)
        await service.rejectNextUnlock(with: try Self.unlockFailure(failures: 9, before: 1, nextFailureDestroys: true))
        await service.failStatusReads()
        let screen = RenderedScreen(UnlockHarness(model: model), hostSafeArea: false)
        defer { screen.dismount() }

        try await Self.typeCode(on: screen)

        let warned = await Self.waitUntil { screen.node(KernelFinalWarningView.identifier) != nil }
        XCTAssertTrue(warned, "le dernier avertissement manque : \(screen.identifiers)")
    }

    /// Une relecture qui aboutit fait foi, même revenue au même état que l'hôte
    /// (compteur remis à zéro ailleurs) : l'ancien échec ne s'affiche plus.
    func test_unlockView_afterAFailure_aSuccessfulReread_dropsTheStaleRemainingLine() async throws {
        let (model, service) = try await Self.lockedModel()
        await service.rejectNextUnlock(with: try Self.unlockFailure(failures: 1, before: 2, nextFailureDestroys: false))
        await service.failStatusReads()
        let screen = RenderedScreen(UnlockHarness(model: model), hostSafeArea: false)
        defer { screen.dismount() }
        try await Self.typeCode(on: screen)
        let remaining = try XCTUnwrap(KernelUnlockView.remaining(Self.served(failures: 1, before: 2)))
        let failed = await Self.waitUntil { screen.says(remaining) }
        XCTAssertTrue(failed)

        await service.failStatusReads(false)
        await model.refresh()

        let dropped = await Self.waitUntil { !screen.says(remaining) }
        XCTAssertTrue(dropped, "l'échec périmé reste affiché : \(screen.labels)")
    }

    private struct UnlockHarness: View {
        @ObservedObject var model: KernelVaultModel

        var body: some View {
            KernelUnlockView(model: model, info: model.lockInfo, onCancel: {})
        }
    }

    private static func lockedModel() async throws -> (KernelVaultModel, MockKernelService) {
        let service = MockKernelService(status: try KernelVaultModelTests.status(failures: 0, before: 3))
        let model = KernelVaultModel(service: service, opaque: MockKernelOpaque(), backgroundTasks: RecordingBackgroundTasks())
        await model.refresh()
        return (model, service)
    }

    private static func typeCode(on screen: RenderedScreen) async throws {
        for digit in ["1", "2", "3", "4", "5", "6"] {
            XCTAssertTrue(screen.activate(labeled: digit), "touche \(digit) introuvable : \(screen.labels)")
            try await Task.sleep(for: .milliseconds(60))
        }
    }

    private static func waitUntil(_ timeout: TimeInterval = 5, _ condition: () -> Bool) async -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if condition() { return true }
            try? await Task.sleep(for: .milliseconds(50))
        }
        return condition()
    }

    /// La ligne que le modèle sert pour un échec rendu par le serveur.
    private static func served(failures: Int, before: Int) -> KernelLockInfo {
        let plan = KernelAttemptPolicy.attemptsBeforeNextConsequence(failures: failures)
        return KernelLockInfo(failures: failures, attemptsBeforeNextConsequence: before,
                              nextConsequenceIsDestroy: plan.consequence == .destroy, nextPause: plan.lockFor,
                              nextFailureDestroys: false)
    }

    private static func unlockFailure(failures: Int, before: Int, nextFailureDestroys: Bool) throws -> KernelUnlockFailure {
        let json = """
        {"consecutiveFailures":\(failures),"destroyed":false,"attemptsBeforeNextConsequence":\(before),"nextFailureDestroys":\(nextFailureDestroys)}
        """
        return try decoder.decode(KernelUnlockFailure.self, from: Data(json.utf8))
    }

    private static func lockInfo(failures: Int) -> KernelLockInfo {
        KernelLockInfo(failures: failures, attemptsBeforeNextConsequence: 3 - failures, nextConsequenceIsDestroy: false,
                       nextPause: 3600, nextFailureDestroys: false)
    }

    // MARK: - Fabriques

    private static let decoder = MeeshyCoders.decoder(.api)

    static func row(_ id: String, _ category: KernelCategory, _ day: String) throws -> KernelItemRow {
        let json = """
        {"id":"\(id)","clientItemId":"c-\(id)","category":"\(category.rawValue)","cipherSize":64,"partCount":1,
         "encryptedManifest":"x","wrappedDek":"y","createdAt":"\(day)T10:00:00.000Z"}
        """
        return try decoder.decode(KernelItemRow.self, from: Data(json.utf8))
    }
}
