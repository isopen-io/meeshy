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

    func test_selection_settingsIsAnAction_neverTheSelectedChip() {
        XCTAssertEqual(KernelHomeChip.selected(opened: nil), .all)
        XCTAssertEqual(KernelHomeChip.selected(opened: .document), .category(.document))
        XCTAssertFalse(KernelHomeChip.ordered.contains { $0 == .settings && $0.isFilter })
    }

    func test_opened_tappingAFolderChipOpensIt_tappingAllComesBackHome() {
        XCTAssertEqual(KernelHomeChip.category(.video).opens, .video)
        XCTAssertNil(KernelHomeChip.all.opens)
    }

    // MARK: - K2 · les récents

    func test_recents_newestFirst_capToFour() throws {
        let entries: [KernelCategory: [KernelEntry]] = [
            .image: [try Self.entry("a", .image, "2026-12-01"), try Self.entry("b", .image, "2026-12-05")],
            .video: [try Self.entry("c", .video, "2026-12-03"), try Self.entry("d", .video, "2026-12-06")],
            .document: [try Self.entry("e", .document, "2026-12-04")]
        ]

        let recents = KernelRecents.latest(entries, readable: { _ in true })

        XCTAssertEqual(recents.map(\.id), ["d", "b", "e", "c"])
    }

    func test_recents_aFolderStillUnderItsOwnCode_showsNothing() throws {
        let entries: [KernelCategory: [KernelEntry]] = [
            .image: [try Self.entry("a", .image, "2026-12-01")],
            .document: [try Self.entry("secret", .document, "2026-12-07")]
        ]

        let recents = KernelRecents.latest(entries, readable: { $0 != .document })

        XCTAssertEqual(recents.map(\.id), ["a"])
    }

    func test_recents_emptyVault_noRow() {
        XCTAssertTrue(KernelRecents.latest([:], readable: { _ in true }).isEmpty)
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

    static func entry(_ id: String, _ category: KernelCategory, _ day: String) throws -> KernelEntry {
        let json = """
        {"id":"\(id)","clientItemId":"c-\(id)","category":"\(category.rawValue)","cipherSize":64,"partCount":1,
         "encryptedManifest":"x","wrappedDek":"y","createdAt":"\(day)T10:00:00.000Z"}
        """
        let row = try decoder.decode(KernelItemRow.self, from: Data(json.utf8))
        return KernelEntry(id: id, row: row, manifest: KernelManifest(name: "\(id)", mimeType: "image/jpeg", plainSize: 10))
    }
}
