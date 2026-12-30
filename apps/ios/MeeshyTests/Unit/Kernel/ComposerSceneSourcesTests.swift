import SwiftUI
import XCTest
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// **La feuille d'une scène sert Meeshy et le Kernel** (#23019, écran C2).
@MainActor
final class ComposerSceneSourcesTests: XCTestCase {
    nonisolated deinit {}

    private func served(add: (([URL]) -> Void)?, verdict: GatewayCapabilityVerdict = .served, client: Bool = true) -> ComposerAddPanelWiring {
        var selection = ComposerDrawerSelection()
        selection.kernelVerdict = verdict
        return ComposerAddPanelWiring.scene(pose: { _ in }, open: { _ in }, recent: { _ in }, add: add)
            .servingSceneSources(files: ComposerRecentFilesModel(read: { [] }), selection: .constant(selection),
                                 hasKernelClient: client) { _ in }
    }

    private func tabs(_ wiring: ComposerAddPanelWiring) -> [ComposerDrawerTab] {
        ComposerAddPanelView<EmptyView, EmptyView>.tabs(seed: .scene(opening: .gallery), wired: wiring.wired)
    }

    func test_scene_servesMeeshyAndMyKernelInline() throws {
        let wiring = served(add: { _ in })

        XCTAssertTrue(tabs(wiring).contains(.meeshy))
        XCTAssertTrue(tabs(wiring).contains(.kernel))
        XCTAssertNotNil(wiring.files, "les fichiers se montrent en ligne, plus par l'importateur")
        XCTAssertNotNil(wiring.inline?.page(.kernel))
        let space = try XCTUnwrap(wiring.meeshy).space
        XCTAssertTrue(space.contains(.media))
        XCTAssertFalse(space.contains(.links), "une scène ne tient aucune conversation")
    }

    func test_kernel_isAbsentUntilServed() {
        XCTAssertFalse(tabs(served(add: { _ in }, verdict: .unknown)).contains(.kernel))
        XCTAssertFalse(tabs(served(add: { _ in }, client: false)).contains(.kernel))
    }

    func test_hostWithoutAdd_keepsTheFileDoor() {
        let wiring = served(add: nil)
        XCTAssertNil(wiring.files)
        XCTAssertFalse(tabs(wiring).contains(.kernel))
    }

    func test_aFileChosen_reachesTheScene() {
        var added: [URL] = []
        let file = URL(fileURLWithPath: "/tmp/plage.jpg")
        served(add: { added = $0 }).files?.attach([.file(url: file, name: "plage.jpg", mime: "image/jpeg")])
        XCTAssertEqual(added, [file])
    }

    func test_kernelPick_isPosedOnce_inItsOrder_withoutTheUnreadable() {
        var arrivals = SceneKernelArrivals()
        for id in ["a", "b", "c"] { XCTAssertNil(arrivals.receive(.started(start(id)))) }
        XCTAssertNil(arrivals.receive(.delivered(id: "c", item("c"))))
        XCTAssertTrue(arrivals.isWaiting)
        XCTAssertNil(arrivals.receive(.failed(id: "b")))

        XCTAssertEqual(arrivals.receive(.delivered(id: "a", item("a")))?.map(\.name), ["a", "c"])
        XCTAssertFalse(arrivals.isWaiting)
    }

    /// #22931 — deux éléments choisis, l'un arrivé, l'autre encore en lecture : sortir du Kernel n'en laisse partir aucun
    /// autre, et la scène ne reçoit rien.
    func test_leavingTheKernel_whileTwoPiecesLeave_posesNothing() async throws {
        let exportKey = Data((0..<64).map { UInt8($0) })
        let ck = KernelCrypto.randomKey()
        let service = MockKernelService(
            status: try KernelVaultModelTests.status(failures: 0, before: 3),
            grant: try KernelVaultModelTests.grant(exportKey: exportKey, masterKey: KernelCrypto.randomKey(), categoryKey: ck))
        await service.serve(rows: [try KernelVaultModelTests.sealedRow(id: "a", categoryKey: ck),
                                   try KernelVaultModelTests.sealedRow(id: "b", categoryKey: ck)])
        let model = KernelVaultModel(service: service, opaque: MockKernelOpaque(exportKey: exportKey.base64URLEncodedKernel()),
                                     backgroundTasks: RecordingBackgroundTasks())
        _ = await model.unlock(code: "code-du-kernel-1")
        await model.loadEntries(.image)
        let picked = try XCTUnwrap(model.entries[.image])
        XCTAssertEqual(picked.count, 2)
        await service.hold(.downloadPart)
        let record = PickRecord()

        let sending = model.send(picked, decoded: [picked[0].id: Data("a".utf8)]) { record.events.append($0) }
        await service.untilWaiting(at: .downloadPart)
        await model.leave().value
        await service.release(.downloadPart)
        await sending.value

        let arrived = record.events.filter { if case .delivered = $0 { return true }; return false }
        let left = record.events.filter { if case .left = $0 { return true }; return false }
        XCTAssertEqual(arrived.count, 1)
        XCTAssertEqual(left.count, 1)
        XCTAssertNil(model.lastError)
        var scene = SceneKernelArrivals()
        XCTAssertTrue(record.events.allSatisfy { scene.receive($0) == nil }, "la scène ne pose rien d'un choix interrompu")
        XCTAssertFalse(scene.isWaiting)
    }

    /// Partis avant d'être lus : ni l'un ni l'autre n'arrive.
    func test_leavingTheKernel_beforeAnyPieceIsRead_deliversNone() async throws {
        let phone = KernelPhone(KernelGatewayDouble())
        let model = try await phone.openKernel()
        for name in ["a.jpg", "b.jpg", "c.jpg"] { _ = await model.add(.photo(name)) }
        let record = PickRecord()

        let sending = model.send(try XCTUnwrap(model.entries[.image])) { record.events.append($0) }
        await model.leave().value
        await sending.value

        XCTAssertEqual(record.events.filter { if case .started = $0 { return true }; return false }.count, 3)
        XCTAssertEqual(record.events.filter { if case .left = $0 { return true }; return false }.count, 3)
    }

    /// La session échue à l'horloge n'est pas une sortie voulue : rien n'arrive, et le Kernel redemande son code au lieu de tourner sans fin.
    func test_sending_afterTheSessionRanOut_asksForTheCodeAgain() async throws {
        let phone = KernelPhone(KernelGatewayDouble())
        let model = try await phone.openKernel()
        _ = await model.add(.photo("a.jpg"))
        let picked = try XCTUnwrap(model.entries[.image])
        let record = PickRecord()
        model.didTouchSession(until: .distantPast)

        await model.send(picked) { record.events.append($0) }.value
        for _ in 0..<100 where model.phase == .loading { try await Task.sleep(for: .milliseconds(20)) }

        XCTAssertFalse(record.events.contains { if case .delivered = $0 { return true }; return false })
        guard case .locked = model.phase else { return XCTFail("\(model.phase)") }
        XCTAssertEqual(model.closedBy, .sessionEnded)
    }

    private struct CapProbe: View {
        @Environment(\.composerPanelSelectionCap) private var cap
        var body: some View { Text(verbatim: "encore \(cap ?? -1)") }
    }

    /// Loi 4 — trois pièces déjà dans la zone : les pages du panneau ne prennent plus que ce qui reste.
    func test_thePanel_tellsItsPagesHowManyMoreFit() {
        let offer = ComposerAttachmentOffer(photoLibrary: false, recentMediaStrip: false, file: true, sources: true,
                                            contact: false, poll: false, location: false, emoji: false, sticker: false)
        var wiring = ComposerAddPanelWiring(wired: offer)
        wiring.inline = ComposerDrawerInlinePages { $0 == .meeshy ? AnyView(CapProbe()) : nil }
        for (attached, left) in [(3, "encore \(MAX_POST_MEDIA - 3)"), (MAX_POST_MEDIA + 2, "encore 0")] {
            let screen = RenderedScreen(
                ComposerAddPanelView(seed: .scene(), wiring: wiring, selection: .constant(.meeshy), attached: attached,
                                     onClosePanel: {}, header: { EmptyView() }, recents: { EmptyView() }),
                size: CGSize(width: 402, height: 700))
            XCTAssertTrue(screen.says(left), left)
            screen.dismount()
        }
    }

    private struct TintProbe: View {
        @Environment(\.composerPanelTint) private var tint
        var body: some View { Text(verbatim: tint == Color(hex: "E11D48") ? "couleur de l'hôte" : "autre couleur") }
    }

    /// #23088 — le pavé de My Kernel et celui qu'ouvre la grille des médias prennent la couleur que l'hôte donne au panneau.
    func test_thePanel_givesTheColourOfItsHost_toItsPagesAndItsGrid() {
        let offer = ComposerAttachmentOffer(photoLibrary: true, recentMediaStrip: true, file: true, sources: true,
                                            contact: false, poll: false, location: false, emoji: false, sticker: false)
        var wiring = ComposerAddPanelWiring(wired: offer)
        wiring.inline = ComposerDrawerInlinePages { $0 == .meeshy ? AnyView(TintProbe()) : nil }
        for tab in [ComposerDrawerTab.meeshy, .gallery] {
            let screen = RenderedScreen(
                ComposerAddPanelView(seed: .scene(), wiring: wiring, selection: .constant(tab), tint: Color(hex: "E11D48"),
                                     onClosePanel: {}, header: { EmptyView() }, recents: { TintProbe() }),
                size: CGSize(width: 402, height: 700))
            XCTAssertTrue(screen.says("couleur de l'hôte"), "\(tab)")
            XCTAssertFalse(screen.says("autre couleur"), "\(tab)")
            screen.dismount()
        }
    }

    func test_kernelExit_writesTheCopies_andNothingForAnotherAccount() async throws {
        let mine = await SceneKernelExit.files(of: [item("a.jpg")], owner: "compte-a", account: { "compte-a" }, refused: { _ in })
        let copy = try XCTUnwrap(mine.first)
        XCTAssertEqual(try Data(contentsOf: copy), Data("a.jpg".utf8))
        try FileManager.default.removeItem(at: copy)

        let other = await SceneKernelExit.files(of: [item("a.jpg")], owner: "compte-a", account: { "compte-b" }, refused: { _ in })
        XCTAssertEqual(other, [])
    }

    func test_theFilesEnterTheScene_thenTheirCopiesAreErased() async throws {
        let copy = FileManager.default.temporaryDirectory.appendingPathComponent("scene-\(UUID().uuidString).jpg")
        try Data("a".utf8).write(to: copy)
        var steps: [String] = []
        await SceneFilesIntake.enter([copy], preparing: { steps.append("feuille refermée") }) { files in
            steps.append(FileManager.default.fileExists(atPath: files[0].path) ? "posé" : "perdu")
        }.value
        XCTAssertEqual(steps, ["feuille refermée", "posé"])
        XCTAssertFalse(FileManager.default.fileExists(atPath: copy.path))
    }

    private func start(_ id: String) -> KernelPickStart {
        KernelPickStart(id: id, name: id, mimeType: "image/jpeg", thumbnail: nil)
    }

    private func item(_ name: String) -> KernelPickedItem {
        KernelPickedItem(data: Data(name.utf8), name: name, mimeType: "image/jpeg")
    }
}
