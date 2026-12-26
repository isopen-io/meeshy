import CryptoKit
import MeeshySDK
import SwiftUI
import XCTest
@testable import Meeshy

/// #26552 — l'accueil du Kernel relance sa lecture dès qu'un compte change : aucun dossier ne reste en attente pour autant.
@MainActor
final class KernelListingTests: XCTestCase {

    func test_aCountChangesDuringTheFirstReading_everyFolderEndsUpRead_andUpToDate() async throws {
        let exportKey = Data((0..<64).map { UInt8($0) }), categoryKey = KernelCrypto.randomKey()
        let first = try KernelVaultModelTests.sealedRow(id: "un", categoryKey: categoryKey)
        let service = MockKernelService(status: try Self.status(images: 1), grant: try KernelVaultModelTests.grant(
            exportKey: exportKey, masterKey: KernelCrypto.randomKey(), categoryKey: categoryKey))
        await service.serve(rows: [first])
        let model = KernelVaultModel(service: service, opaque: MockKernelOpaque(exportKey: exportKey.base64URLEncodedKernel()),
                                     thumbnails: KernelThumbnailCache(), backgroundTasks: RecordingBackgroundTasks())
        _ = await model.unlock(code: "code-du-kernel-1")
        await service.hold(.items)
        let folders = KernelCategory.allCases.count
        let screen = RenderedScreen(KernelHomeView(model: model, onExit: {}).environment(\.scenePhase, .active))
        defer { screen.dismount() }
        await until("chaque dossier se lit") { await service.waiting(at: .items) == folders }

        await service.serveStatus(try Self.status(images: 2))
        await model.refresh()
        // Le temps que l'accueil relance sa lecture ; les pages demandées avant le changement répondent ensuite.
        try await Task.sleep(for: .milliseconds(300))
        for _ in 0..<folders { await service.releaseOne(.items) }
        await until("chaque dossier a répondu") { model.entries.count == folders }
        XCTAssertEqual(Set(model.entries.keys), Set(KernelCategory.allCases), "un dossier est resté en attente")

        await until("les photos se relisent, leur compte a changé") { await service.waiting(at: .items) == 1 }
        await service.serve(rows: [first, try KernelVaultModelTests.sealedRow(id: "deux", categoryKey: categoryKey)])
        await service.release(.items)
        await until("la photo ajoutée paraît") { model.entries[.image]?.count == 2 }

        XCTAssertEqual(Set(model.entries[.image]?.map(\.id) ?? []), ["un", "deux"])
        XCTAssertTrue(model.listing.isEmpty)
        XCTAssertNil(model.lastError)
    }

    private static func status(images: Int) throws -> KernelStatus {
        let folders = KernelCategory.allCases.map {
            #"{"category":"\#($0.rawValue)","mode":"INHERITED","itemCount":\#($0 == .image ? images : 0)}"#
        }
        return try MeeshyCoders.decoder(.api).decode(KernelStatus.self, from: Data("""
        {"state":"ACTIVE","ready":true,"consecutiveFailures":0,"nextFailureDestroys":false,"categories":[\(folders.joined(separator: ","))]}
        """.utf8))
    }

    private func until(_ what: String, _ condition: @MainActor () async -> Bool, file: StaticString = #filePath, line: UInt = #line) async {
        for _ in 0..<250 {
            if await condition() { return }
            try? await Task.sleep(for: .milliseconds(20))
        }
        XCTFail("n'est jamais arrivé : \(what)", file: file, line: line)
    }
}
