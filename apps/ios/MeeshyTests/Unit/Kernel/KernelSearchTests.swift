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

    // MARK: - Ce qui est gardé : messages, publications, communautés

    /// Un Kernel qui ne tient que des messages se cherche aussi, au-delà de la première page lue.
    func test_keptMessages_areSearched_fromRecents_thenInTheirChip_pastTheFirstPage() async throws {
        let model = try await openedWithMessages(["Rendez-vous à la gare", "Bonjour toi", "Deuxième bonjour"], pageSize: 1)
        let panel = Panel()
        let screen = RenderedScreen(Harness(panel: panel, model: model), size: CGSize(width: 402, height: 874))
        defer { screen.dismount() }

        await waitUntil { panel.selection.isSearchable(.kernel) }
        XCTAssertTrue(panel.selection.isSearchable(.kernel), "des messages gardés suffisent : le champ paraît")

        panel.selection.searches[.kernel] = "GARE"
        await waitUntil { screen.says("Chercher partout") || screen.says("Search everywhere") }
        XCTAssertFalse(screen.says("Rendez-vous"), "Récents ne montre que photos et vidéos : la recherche y reste")

        ComposerDrawerSelection.query(.kernel, in: Binding(get: { panel.selection }, set: { panel.selection = $0 }))?.onEverywhere(true)
        await waitUntil { screen.says("Rendez-vous à la gare") }
        XCTAssertTrue(screen.says("Rendez-vous à la gare"))
        XCTAssertFalse(screen.says("Bonjour toi"))

        XCTAssertTrue(screen.activate(labeled: KernelKeptCopy.folder), "la puce « Conversations » est dans la rangée")
        await waitUntil { !panel.selection.searchesEverywhere.contains(.kernel) && screen.says("Rendez-vous à la gare") }
        XCTAssertTrue(panel.selection.isSearchable(.kernel), "le champ reste sur ce qui est gardé")
        XCTAssertTrue(screen.says("Rendez-vous à la gare"))
        XCTAssertFalse(screen.says("Bonjour toi"), "la recherche s'ajoute à la puce")

        panel.selection.searches[.kernel] = "introuvable"
        await waitUntil { screen.says("Aucun résultat") || screen.says("No results") }
        XCTAssertTrue(screen.says("Aucun résultat") || screen.says("No results"))
    }

    /// Une lecture coupée ne se dit jamais « Aucun résultat ».
    func test_keptMessages_thatCannotBeRead_areSaidSo_neverNothingFound() async throws {
        let gateway = FakeKeptGateway()
        let model = try await openedWithMessages(["Bonjour toi"], gateway: gateway)
        await gateway.failLists()
        let panel = Panel()
        panel.selection.searches[.kernel] = "bonjour"
        panel.selection.searchesEverywhere.insert(.kernel)
        let screen = RenderedScreen(Harness(panel: panel, model: model), size: CGSize(width: 402, height: 874))
        defer { screen.dismount() }

        await waitUntil { screen.says(KernelKeptCopy.listFailed) }
        XCTAssertTrue(screen.says(KernelKeptCopy.listFailed))
        XCTAssertFalse(screen.says("Aucun résultat") || screen.says("No results"))

        await gateway.failLists(false)
        XCTAssertTrue(screen.activate(labeled: KernelKeepCopy.retry))
        await waitUntil { screen.says("Bonjour toi") }
        XCTAssertTrue(screen.says("Bonjour toi"))
    }

    /// Clavier ouvert, « Sortir » rognait « Chercher partout » : le doigt tombait dessus et le Kernel se fermait.
    func test_searching_leavesTheRoomToResults_andGivesExitBackOnceCleared() async throws {
        let model = try await openedModel()
        let panel = Panel()
        let screen = RenderedScreen(Harness(panel: panel, model: model), size: CGSize(width: 402, height: 874))
        defer { screen.dismount() }
        await waitUntil { screen.says(KernelHomeCopy.exit) }

        panel.selection.searches[.kernel] = "doc"
        await waitUntil { !screen.says(KernelHomeCopy.exit) }

        panel.selection.searches[.kernel] = ""
        await waitUntil { screen.says(KernelHomeCopy.exit) }
    }

    // MARK: - Hors du panneau

    /// La feuille ouverte depuis Sécurité ou depuis le toast n'a pas de panneau : elle porte son champ.
    func test_sheet_hasItsOwnField_andItFilters() async throws {
        let model = try await openedModel()
        let screen = RenderedScreen(KernelRootView(model: model, onLeave: {}, hostOwnsExit: true), size: CGSize(width: 402, height: 874))
        defer { screen.dismount() }

        await waitUntil { !KernelEraseTests.fields(in: screen.root).isEmpty }
        let field = try XCTUnwrap(KernelEraseTests.fields(in: screen.root).first, "le champ est au-dessus des puces")
        XCTAssertEqual(field.autocorrectionType, .no, "le clavier n'apprend rien de ce qu'on cherche ici")
        XCTAssertTrue(field.becomeFirstResponder())
        field.insertText("doc")
        await waitUntil { screen.says("Chercher partout") || screen.says("Search everywhere") }
        XCTAssertTrue(screen.activate(labeled: "Chercher partout") || screen.activate(labeled: "Search everywhere"))
        await waitUntil { screen.says("secret-doc") }
        XCTAssertTrue(screen.says("secret-doc"))
        XCTAssertFalse(screen.says("secret-photo"))
    }

    func test_sheet_ofAnEmptyKernel_hasNoField() async throws {
        let model = try await openedWithMessages([])
        let screen = RenderedScreen(KernelRootView(model: model, onLeave: {}, hostOwnsExit: true), size: CGSize(width: 402, height: 874))
        defer { screen.dismount() }

        await waitUntil { screen.says(KernelHomeCopy.empty) }
        XCTAssertTrue(KernelEraseTests.fields(in: screen.root).isEmpty)
    }

    /// Une recherche en cours tient la feuille : tirer les résultats vers le bas fermait le Kernel, code à retaper.
    /// Le clavier, lui, se range dès qu'on défile.
    func test_sheet_searching_cannotBePulledAway_andScrollingPutsTheKeyboardAway() async throws {
        let model = try await openedModel()
        let screen = RenderedScreen(KernelRootView(model: model, onLeave: {}, hostOwnsExit: true), size: CGSize(width: 402, height: 874))
        defer { screen.dismount() }
        await waitUntil { !KernelEraseTests.fields(in: screen.root).isEmpty }
        let host = try XCTUnwrap(screen.root.window?.rootViewController)
        XCTAssertFalse(host.isModalInPresentation, "sans recherche, la feuille se tire comme les autres")

        let field = try XCTUnwrap(KernelEraseTests.fields(in: screen.root).first)
        XCTAssertTrue(field.becomeFirstResponder())
        field.insertText("photo")
        await waitUntil { host.isModalInPresentation && screen.says("secret-photo") }
        let atOnce: [UIScrollView.KeyboardDismissMode] = [.onDrag, .onDragWithAccessory]
        let modes = Self.scrollers(in: screen.root).map(\.keyboardDismissMode)
        XCTAssertEqual(modes.filter(atOnce.contains).count, 1, "les résultats, et eux seuls, rangent le clavier : \(modes.map(\.rawValue))")
    }

    // MARK: - La place que laisse le clavier

    /// En sombre, le halo allongeait le bloc : le bouton finissait sous les onglets du panneau, et le doigt fermait le Kernel.
    func test_blocks_keepTheirButtonWhole_inTheRoomTheKeyboardLeaves_lightAndDark() throws {
        let nothing = ComposerPanelNothingFound(outcome: .elsewhere, filterName: KernelKeptCopy.folder, tint: .blue, onEverywhere: {}, onClear: {})
        let failure = KernelSearchFailureBlock(title: KernelKeptCopy.listFailed, retry: {})
        for scheme in [ColorScheme.light, .dark] {
            for height in [220.0, 140.0] {
                try assertWhole(nothing, button: nothing.action.title, height: height, scheme)
                try assertWhole(failure, button: KernelKeepCopy.retry, height: height, scheme)
            }
        }
    }

    private func assertWhole(_ block: some View, button: String, height: CGFloat, _ scheme: ColorScheme, line: UInt = #line) throws {
        let screen = RenderedScreen(block.environment(\.colorScheme, scheme), size: CGSize(width: 402, height: height), hostSafeArea: false)
        defer { screen.dismount() }
        let frame = try XCTUnwrap(screen.frame(labeled: button), "\(button) absent, \(scheme), \(height)", line: line)
        XCTAssertGreaterThanOrEqual(frame.minY, 0, "\(button), \(scheme), \(height)", line: line)
        XCTAssertLessThanOrEqual(frame.maxY, height, "\(button), \(scheme), \(height)", line: line)
    }

    /// Une ligne dont on demande d'abord si elle se supprime reste là : le rôle destructif la retire dès le toucher, et
    /// « Annuler » ne la ramenait pas.
    func test_swipeToDelete_asksFirst_soItNeverTakesTheRowAway() throws {
        let folder = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Kernel")
        let swipes = try FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)
            .filter { $0.pathExtension == "swift" }
            .flatMap { try String(contentsOf: $0, encoding: .utf8).components(separatedBy: ".swipeActions(").dropFirst() }
        XCTAssertFalse(swipes.isEmpty)
        for swipe in swipes { XCTAssertFalse(swipe.prefix(300).contains("role: .destructive"), String(swipe.prefix(300))) }
    }

    private static func scrollers(in view: UIView) -> [UIScrollView] {
        [view as? UIScrollView].compactMap(\.self) + view.subviews.flatMap(scrollers)
    }

    private func openedWithMessages(_ texts: [String], pageSize: Int = 60, gateway: FakeKeptGateway? = nil) async throws -> KernelVaultModel {
        let (model, gateway) = try await KernelKeptVaultTests().openedModel(gateway: gateway ?? FakeKeptGateway(pageSize: pageSize))
        guard !texts.isEmpty else { return model }
        let master = try XCTUnwrap(model.masterKeyIfOpen)
        let key = try await KernelKeptFolder.ensureKey(masterKey: master, session: "s", service: gateway, isInside: { true })
        let folder = KernelKeptFolder(account: KernelKeptVaultTests.account, key: key, session: "s", service: gateway, isInside: { true })
        for text in texts {
            _ = try await folder.keep(try KernelKeptVaultTests.parcel(KernelKeptVaultTests.message(text)).draft, recheck: { nil })
        }
        await (model.service as? MockKernelService)?.serveStatus(try KernelKeptVaultTests.status(count: texts.count))
        await model.refresh()
        return model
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

    /// Une attente qui expire est un échec : rien ne passe pour n'avoir pas eu lieu.
    private func waitUntil(line: UInt = #line, _ condition: () -> Bool) async {
        for _ in 0..<100 where !condition() { try? await Task.sleep(nanoseconds: 50_000_000) }
        XCTAssertTrue(condition(), "attente expirée", line: line)
    }
}
