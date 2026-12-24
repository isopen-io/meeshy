import CryptoKit
import MeeshySDK
import MeeshyUI
import SwiftUI
import XCTest
@testable import Meeshy

/// **Chercher dans le Kernel** (#26246) : par le nom de ce qui est déjà déchiffré, dans la puce choisie. Le champ
/// n'existe qu'une fois le Kernel ouvert et rempli, et le texte s'efface dès qu'il se referme.
@MainActor
final class KernelSearchTests: XCTestCase {

    private final class Panel: ObservableObject {
        @Published var selection = ComposerDrawerSelection()
        nonisolated deinit {}
    }

    private struct Harness: View {
        @ObservedObject var panel: Panel
        let model: KernelVaultModel

        var body: some View {
            KernelRootView(model: model, onLeave: {})
                .environment(\.composerPanelQuery, ComposerDrawerSelection.query(.kernel, in: $panel.selection))
        }
    }

    func test_openKernel_searchesNames_inTheChip_thenEverywhere_andForgetsTheTextWhenItLocks() async throws {
        let model = try await openedModel()
        let panel = Panel()
        let screen = RenderedScreen(Harness(panel: panel, model: model), size: CGSize(width: 402, height: 874))
        defer { screen.dismount() }

        await waitUntil { panel.selection.isSearchable(.kernel) }
        XCTAssertTrue(panel.selection.isSearchable(.kernel), "ouvert et rempli : le champ paraît")

        panel.selection.searches[.kernel] = "DOC"
        await waitUntil { screen.says("Chercher partout") || screen.says("Search everywhere") }
        XCTAssertFalse(screen.says("secret-doc"), "Récents ne montre que photos et vidéos : la recherche y reste")

        ComposerDrawerSelection.query(.kernel, in: Binding(get: { panel.selection }, set: { panel.selection = $0 }))?.onEverywhere(true)
        await waitUntil { screen.says("secret-doc") }
        XCTAssertTrue(screen.says("secret-doc"))
        XCTAssertFalse(screen.says("secret-photo"))

        await model.lock()
        await waitUntil { panel.selection.searches[.kernel] == nil }
        XCTAssertNil(panel.selection.searches[.kernel], "refermé : le texte cherché est oublié")
        XCTAssertFalse(panel.selection.searchesEverywhere.contains(.kernel))
        XCTAssertFalse(panel.selection.isSearchable(.kernel), "refermé : plus de champ")
        XCTAssertFalse(screen.says("secret-"), "refermé : plus aucun nom à l'écran")
    }

    private func openedModel() async throws -> KernelVaultModel {
        let exportKey = Data((0..<64).map { UInt8($0) })
        let categoryKey = KernelCrypto.randomKey()
        let grant = try KernelVaultModelTests.grant(exportKey: exportKey, masterKey: KernelCrypto.randomKey(), categoryKey: categoryKey)
        let service = MockKernelService(status: try KernelVaultModelTests.status(failures: 0, before: 3), grant: grant)
        await service.serve(rows: [try KernelVaultModelTests.sealedRow(id: "photo", categoryKey: categoryKey),
                                   try KernelVaultModelTests.sealedRow(id: "doc", categoryKey: categoryKey, category: .document)])
        let model = KernelVaultModel(service: service, opaque: MockKernelOpaque(exportKey: exportKey.base64URLEncodedKernel()),
                                     backgroundTasks: RecordingBackgroundTasks())
        _ = await model.unlock(code: "code-du-kernel-1")
        XCTAssertTrue(model.isOpen)
        return model
    }

    private func waitUntil(_ condition: () -> Bool) async {
        for _ in 0..<100 where !condition() { try? await Task.sleep(nanoseconds: 50_000_000) }
    }
}
