import XCTest
@testable import Meeshy
import MeeshySDK

/// #22601 — l'entrée « My Kernel » des réglages n'existe que sur un serveur qui
/// sert le Kernel : jamais grisée, jamais « bientôt », simplement absente.
@MainActor
final class KernelEntryAvailabilityTests: XCTestCase {

    private static let origin = "https://gate.meeshy.me"

    private func memory() -> GatewayCapabilityMemory {
        let suite = "KernelEntryAvailabilityTests.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suite)!
        defaults.removePersistentDomain(forName: suite)
        return GatewayCapabilityMemory(defaults: defaults)
    }

    private static let routeNotFound = Data(#"{"message":"Route GET:/api/v1/me/kernel not found","error":"Not Found","statusCode":404}"#.utf8)

    func test_isShown_onlyWhenTheServerServesTheKernel() {
        XCTAssertTrue(KernelEntryAvailability.isShown(.served, hasClient: true))
        XCTAssertFalse(KernelEntryAvailability.isShown(.absent, hasClient: true))
        XCTAssertFalse(KernelEntryAvailability.isShown(.unknown, hasClient: true))
    }

    func test_resolve_unknownServer_readsTheStatusOnce_andShowsWhatItLearned() async {
        let memory = memory()
        var reads = 0
        let verdict = await KernelEntryAvailability.resolve(hasClient: true, memory: memory, origin: Self.origin) {
            reads += 1
            memory.observe(.kernel, origin: Self.origin, status: 200, body: Data())
        }
        XCTAssertEqual(reads, 1)
        XCTAssertEqual(verdict, .served)
    }

    func test_resolve_serverWithoutTheRoute_hidesTheEntry() async {
        let memory = memory()
        let verdict = await KernelEntryAvailability.resolve(hasClient: true, memory: memory, origin: Self.origin) {
            memory.observe(.kernel, origin: Self.origin, status: 404, body: Self.routeNotFound)
        }
        XCTAssertEqual(verdict, .absent)
        XCTAssertFalse(KernelEntryAvailability.isShown(verdict, hasClient: true))
    }

    func test_resolve_knownVerdict_costsNoRequest() async {
        let memory = memory()
        memory.observe(.kernel, origin: Self.origin, status: 404, body: Self.routeNotFound)
        var reads = 0
        let verdict = await KernelEntryAvailability.resolve(hasClient: true, memory: memory, origin: Self.origin) { reads += 1 }
        XCTAssertEqual(reads, 0)
        XCTAssertEqual(verdict, .absent)
    }
}

/// #22695, puis #23117 — l'espace Meeshy n'a plus d'origine Kernel : le Kernel
/// est l'onglet « My Kernel », et My Kernel n'a AUCUNE porte vers la Galerie ni
/// l'app Fichiers. On y ajoute par l'appui long « Ajouter au Kernel » des autres
/// navigations.
@MainActor
final class SourcesKernelTabAvailabilityTests: XCTestCase {

    func test_theSpaceOrigins_areScenesAndConversations_neverTheKernel() {
        XCTAssertEqual(SourcesSheet.Source.allCases.map(\.rawValue), ["scenes", "conversations"])
    }

    func test_theSpaceSheet_holdsOnlyTheVaultOfTheMyKernelPage() throws {
        let sheet = try Self.kernelSource("SourcesSheet.swift")
        XCTAssertEqual(sheet.components(separatedBy: "KernelVaultModel()").count - 1, 1,
                       "seul MyKernelPage tient un coffre : la source .kernel de l'espace est morte")
    }

    /// Aucune porte Galerie ni Fichiers dans My Kernel : ni `PhotosPicker`, ni `fileImporter` dans les vues du
    /// Kernel. Seule la feuille de l'espace Meeshy garde « Parcourir les fichiers » (porte de l'onglet Meeshy).
    func test_myKernel_hasNoGalleryNorFilesDoor() throws {
        let folder = Self.kernelFolder
        let files = try FileManager.default.contentsOfDirectory(atPath: folder.path).filter { $0.hasSuffix(".swift") }
        XCTAssertFalse(files.isEmpty)
        for file in files where file != "SourcesSheet.swift" {
            let source = try String(contentsOf: folder.appendingPathComponent(file), encoding: .utf8)
            XCTAssertFalse(source.contains("PhotosPicker("), "\(file) ouvre la pellicule depuis le Kernel")
            XCTAssertFalse(source.contains(".fileImporter("), "\(file) ouvre l'app Fichiers depuis le Kernel")
            XCTAssertFalse(source.contains("struct KernelAddView"), "\(file) garde l'ajout « Depuis la pellicule / Fichiers »")
            XCTAssertFalse(source.contains("KernelAddView("), "\(file) ouvre l'ancien ajout du Kernel")
        }
    }

    func test_myKernelPage_carriesNoGalleryNorFilesDoor() throws {
        let sheet = try Self.kernelSource("SourcesSheet.swift")
        let page = try XCTUnwrap(sheet.range(of: "struct MyKernelPage")).lowerBound
        let body = String(sheet[page...])
        XCTAssertFalse(body.contains("fileImporter"))
        XCTAssertFalse(body.contains("PhotosPicker"))
    }

    /// La phrase qui dit comment ajouter remplace les portes : localisée, elle nomme le geste et l'action.
    func test_theAddHint_namesTheLongPressAndTheAction() {
        let french = Bundle.main.path(forResource: "fr", ofType: "lproj").flatMap(Bundle.init(path:))
        let hint = french?.localizedString(forKey: "kernel.home.addHint", value: nil, table: nil) ?? KernelHomeCopy.addHint
        XCTAssertTrue(hint.localizedCaseInsensitiveContains("appui long"), hint)
        XCTAssertTrue(hint.contains("Ajouter au Kernel"), hint)
    }

    private static var kernelFolder: URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Kernel")
    }

    private static func kernelSource(_ name: String) throws -> String {
        try String(contentsOf: kernelFolder.appendingPathComponent(name), encoding: .utf8)
    }

    func test_aBuildWithoutTheClient_neverReadsTheKernelStatus() async {
        let suite = "SourcesKernelTabAvailabilityTests.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suite)!
        defaults.removePersistentDomain(forName: suite)
        var reads = 0
        let verdict = await KernelEntryAvailability.resolve(
            hasClient: false, memory: GatewayCapabilityMemory(defaults: defaults), origin: "https://gate.meeshy.me") { reads += 1 }
        XCTAssertEqual(reads, 0)
        XCTAssertFalse(KernelEntryAvailability.isShown(verdict, hasClient: false))
    }
}
