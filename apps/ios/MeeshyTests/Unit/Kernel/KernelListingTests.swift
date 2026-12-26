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

    /// Ce que fait l'accueil quand un compte change, sans écran ni délai : sa lecture s'annule, la suivante saute les dossiers déjà
    /// en lecture.
    func test_theReadingIsCancelled_andAskedAgain_noFolderStaysWaiting() async throws {
        let (model, service) = try await Self.kernelWithItsVideosOpen()
        let reading = await heldReading(of: model, from: service)

        reading.cancel()
        await model.decodeEverything()
        XCTAssertTrue(model.entries.isEmpty, "les dossiers déjà en lecture se sautent")
        await service.release(.items)
        await reading.value

        XCTAssertEqual(Set(model.entries.keys), Set(KernelCategory.allCases), "un dossier est resté en attente")
        XCTAssertEqual(model.entries[.video]?.map(\.id), ["film"])
        XCTAssertTrue(model.listing.isEmpty)
        XCTAssertNil(model.lastError)
    }

    /// Un dossier qui se referme vide aussi ses vignettes de la mémoire.
    func test_anOwnCodeFolderCloses_itsThumbnailsLeaveTheMemory() async throws {
        let closings: [@MainActor (KernelVaultModel) -> Void] = [{ $0.closeCategories([.video]) }, { $0.narrowKeys(to: [.image]) }]
        for close in closings {
            let (model, _) = try await Self.kernelWithItsVideosOpen()
            await model.decodeEverything()
            XCTAssertNotNil(model.thumbnails.image(for: "film"))

            close(model)

            XCTAssertNil(model.entries[.video])
            XCTAssertNil(model.thumbnails.image(for: "film"))
        }
    }

    /// Ce qu'un dossier refermé a oublié ne revient pas par une page demandée avant ; le reste du Kernel se lit quand même.
    func test_anOwnCodeFolderClosesWhileItIsRead_nothingOfItComesBack() async throws {
        let left = ContinuousClock.now
        let closings: [(String, @MainActor (KernelVaultModel) -> Void)] = [
            ("sa minute est passée", { model in
                model.categoryLeft(.video, now: left)
                model.expireCategoryGrace(now: left + .seconds(61))
            }),
            ("une garde ne tient plus que les photos", { model in model.narrowKeys(to: [.image]) }),
        ]
        for (why, close) in closings {
            let (model, service) = try await Self.kernelWithItsVideosOpen()
            let reading = await heldReading(of: model, from: service)

            close(model)
            XCTAssertFalse(model.isReadable(.video), why)
            await service.release(.items)
            await reading.value

            XCTAssertNil(model.entries[.video], why)
            XCTAssertNil(model.thumbnails.image(for: "film"), why)
            XCTAssertEqual(model.entries[.image]?.count, 0, why)
            XCTAssertTrue(model.listing.isEmpty, why)
            XCTAssertNil(model.lastError, why)
        }
    }

    /// Rouvert avant que sa page n'arrive, le dossier a retrouvé la même clé : la page est la sienne, et rien ne reste en attente.
    func test_anOwnCodeFolderReopensBeforeItsPageArrives_thePageIsShown() async throws {
        let (model, service) = try await Self.kernelWithItsVideosOpen()
        let reading = await heldReading(of: model, from: service)
        model.closeCategories([.video])
        XCTAssertFalse(model.isReadable(.video))

        let reopened = await model.unlock(code: "code-du-dossier-1", category: .video)
        XCTAssertEqual(reopened, .opened)
        await service.release(.items)
        await reading.value

        XCTAssertEqual(model.entries[.video]?.map(\.id), ["film"])
        XCTAssertNotNil(model.thumbnails.image(for: "film"))
        XCTAssertTrue(model.listing.isEmpty)
    }

    /// Un Kernel ouvert, et son dossier vidéo ouvert par son propre code : un film dedans, rien ailleurs, rien de lu.
    private static func kernelWithItsVideosOpen() async throws -> (model: KernelVaultModel, service: MockKernelService) {
        let exportKey = Data((0..<64).map { UInt8($0) }), masterKey = KernelCrypto.randomKey(), folderKey = KernelCrypto.randomKey()
        let service = MockKernelService(status: try KernelPanelLockTests.status(ownCode: [.video]), grant: try KernelPanelLockTests.grant(
            exportKey: exportKey, masterKey: masterKey, ownCode: [.video], target: "VAULT"))
        await service.serveCategoryGrant(try KernelPanelLockTests.grant(
            exportKey: exportKey, masterKey: masterKey, ownCode: [.video], target: "VIDEO", folderKey: folderKey))
        await service.serve(rows: [try KernelVaultModelTests.sealedRow(id: "film", categoryKey: folderKey, category: .video)])
        let model = KernelVaultModel(service: service, opaque: MockKernelOpaque(exportKey: exportKey.base64URLEncodedKernel()),
                                     thumbnails: KernelThumbnailCache(), backgroundTasks: RecordingBackgroundTasks())
        _ = await model.unlock(code: "code-du-kernel-1")
        _ = await model.unlock(code: "code-du-dossier-1", category: .video)
        XCTAssertTrue(model.isReadable(.video))
        return (model, service)
    }

    /// La lecture de tout ce qui est ouvert, chaque dossier attendant encore sa page.
    private func heldReading(of model: KernelVaultModel, from service: MockKernelService) async -> Task<Void, Never> {
        await service.hold(.items)
        let reading = Task { await model.decodeEverything() }
        await until("chaque dossier se lit") { await service.waiting(at: .items) == KernelCategory.allCases.count }
        return reading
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
