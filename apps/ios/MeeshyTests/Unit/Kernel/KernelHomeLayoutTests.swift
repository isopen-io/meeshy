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

    func test_chips_planche_allThenTheFourFoldersThenSettings() {
        XCTAssertEqual(KernelHomeChip.ordered, [.all, .category(.image), .category(.video),
                                               .category(.document), .category(.audio), .settings])
    }

    func test_selection_homeIsAll_anOpenedFolderIsItsChip() {
        XCTAssertEqual(KernelHomeChip.selected(opened: nil), .all)
        XCTAssertEqual(KernelHomeChip.selected(opened: .document), .category(.document))
    }

    func test_settings_pinnedOutOfTheScroll_theOnlyAction() {
        XCTAssertEqual(KernelHomeChip.pinned, [.settings])
        XCTAssertFalse(KernelHomeChip.scrolling.contains(.settings))
        XCTAssertEqual(KernelHomeChip.ordered.filter(\.isAction), [.settings])
    }

    func test_opened_tappingAFolderChipOpensIt_tappingAllComesBackHome() {
        XCTAssertEqual(KernelHomeChip.category(.video).opens, .video)
        XCTAssertNil(KernelHomeChip.all.opens)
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
