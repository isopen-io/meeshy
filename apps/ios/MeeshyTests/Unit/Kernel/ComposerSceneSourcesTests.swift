import SwiftUI
import XCTest
import MeeshySDK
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
