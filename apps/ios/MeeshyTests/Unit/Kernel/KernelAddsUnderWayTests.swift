import MeeshyE2EE
import XCTest
@testable import Meeshy
@testable import MeeshySDK

/// #26945 — ce qu'on ajoute au Kernel s'y voit et s'y ouvre tout de suite, et sa tuile dit où il en est.
@MainActor
final class KernelAddsUnderWayTests: XCTestCase {
    private let adds = KernelAddsUnderWay.shared
    private let account = KernelKeptVaultTests.account

    override func tearDown() async throws {
        await MainActor.run {
            adds.keepOnly(nil)
            adds.screenLeft()
        }
    }

    private func reads(_ gateway: KernelGatewayDouble) -> [String] { gateway.tape.filter { $0.hasPrefix("GET ") && $0.contains("/parts/") } }

    // MARK: - Se voir, s'ouvrir

    func test_anAddOnItsWay_showsInItsFolder_andOpensFromHere() async throws {
        let phone = KernelPhone(KernelGatewayDouble()), model = try await phone.openKernel(), photo = KernelIncoming.photo("plage")
        await model.loadEntries(.image)
        adds.begin([photo], for: account)
        let entry = try XCTUnwrap(adds.entries(in: .image, of: model).first)
        XCTAssertTrue(entry.isUnderWay)
        phone.gateway.forgetTape()
        let data = try await model.content(of: entry)
        XCTAssertEqual(data, photo.data)
        XCTAssertEqual(reads(phone.gateway), [])
    }

    func test_aVideoOnItsWay_isReadPartByPart_fromMemory() async throws {
        let model = try await KernelPhone(KernelGatewayDouble()).openKernel()
        let bytes = Data((0..<(KernelCrypto.partPlainSize + 40)).map { UInt8(truncatingIfNeeded: $0) })
        let video = KernelIncoming(data: bytes, name: "v.mp4", mimeType: "video/mp4", category: .video, source: nil)
        adds.begin([video], for: account)
        let stream = try await model.stream(of: try XCTUnwrap(adds.entries(in: .video, of: model).first))
        let last = try await stream.part(1)
        XCTAssertEqual(last, bytes.suffix(40))
    }

    func test_nothingShows_ofAClosedKernel_orOfAnotherAccount() async throws {
        let phone = KernelPhone(KernelGatewayDouble()), model = try await phone.openKernel()
        adds.begin([.photo("autre")], for: "autre")
        XCTAssertEqual(adds.entries(in: .image, of: model), [])
        adds.begin([.photo("moi")], for: account)
        let entry = try XCTUnwrap(adds.entries(in: .image, of: model).first)
        await model.leave().value
        XCTAssertEqual(adds.entries(in: .image, of: model), [])
        do {
            _ = try await model.content(of: entry)
            XCTFail("les clés ne sont plus là")
        } catch {}
    }

    // MARK: - Le relais

    func test_onceKept_itsRowTakesOver_withoutAHoleNorADouble() async throws {
        let phone = KernelPhone(KernelGatewayDouble()), model = try await phone.openKernel(), photo = KernelIncoming.photo("plage")
        await model.loadEntries(.image)
        adds.screenCame()
        _ = try await phone.keep([photo])
        XCTAssertEqual(adds.entries(in: .image, of: model).count + (model.entries[.image]?.count ?? 0), 1)
        await adds.handOver(to: model)
        XCTAssertEqual(adds.adds.count, 0)
        XCTAssertEqual(model.entries[.image]?.map(\.row.clientItemId), [photo.clientItemId])
    }

    /// La première page fait partir l'ajout, donc change la clé de la tâche de l'écran, que SwiftUI annule : la liste se lit quand même
    /// jusqu'au bout.
    func test_theScreenCancelsItsTask_theFolderIsStillReadWhole() async throws {
        let phone = KernelPhone(KernelGatewayDouble()), model = try await phone.openKernel()
        for name in ["a", "b", "c"] { _ = await model.add(.photo(name)) }
        let fresh = KernelIncoming.photo("d")
        _ = await model.add(fresh, relists: false)
        model.gathering = KernelGathering(pace: .zero, meteredLimit: { 0 })
        phone.gateway.page(by: 1)
        model.setEntries([], for: .image)
        adds.screenCame()
        adds.begin([fresh], for: account)
        adds.settle(fresh.clientItemId)
        let screen = Task { await adds.handOver(to: model) }
        let watch = adds.$adds.dropFirst().sink { if $0.isEmpty { screen.cancel() } }
        await screen.value
        watch.cancel()
        XCTAssertEqual(model.entries[.image]?.count, 4)
    }

    /// Gardé alors que son dossier s'est refermé : son clair ne reste pas en mémoire.
    func test_keptInAClosedFolder_isLetGo() async throws {
        let model = try await KernelPhone(KernelGatewayDouble()).openKernel(), photo = KernelIncoming.photo("plage")
        adds.screenCame()
        adds.begin([photo], for: account)
        model.closeCategories([.image])
        adds.settle(photo.clientItemId)
        await adds.handOver(to: model)
        XCTAssertTrue(adds.adds.isEmpty)
    }

    /// Gardé pendant que le reste du lot part encore, puis supprimé : il ne revient pas sous la forme de son ajout.
    func test_aKeptAddThenDeleted_doesNotComeBack() async throws {
        let phone = KernelPhone(KernelGatewayDouble()), model = try await phone.openKernel()
        let kept = KernelIncoming.photo("a"), slow = KernelIncoming.photo("b")
        adds.screenCame()
        adds.begin([kept, slow], for: account)
        _ = await model.add(kept)
        await model.loadEntries(.image)
        adds.settle(kept.clientItemId)
        let gone = await model.deletes(try XCTUnwrap(model.entries[.image]?.first))
        XCTAssertTrue(gone)
        XCTAssertEqual(adds.entries(in: .image, of: model).map(\.id), [slow.clientItemId])
    }

    /// La copie locale s'efface pendant qu'on regarde : la lecture continue sous la ligne qui l'a remplacée.
    func test_whenTheLocalCopyGoes_theReadingGoesOn() async throws {
        let phone = KernelPhone(KernelGatewayDouble()), model = try await phone.openKernel()
        let video = KernelIncoming(data: Data(repeating: 5, count: 90), name: "v.mp4", mimeType: "video/mp4", category: .video, source: nil)
        _ = await model.add(video, relists: false)
        let manifest = KernelManifest(name: "v.mp4", mimeType: "video/mp4", plainSize: 90)
        let item = KernelQueuedItem(clientItemId: video.clientItemId, category: .video, encryptedManifest: "", wrappedDek: "",
                                    cipherSize: KernelCrypto.cipherSize(plainSize: 90), partCount: 1, queuedAt: Date())
        adds.begin(item, manifest: manifest, for: account, source: .parts(1) { _ in throw CocoaError(.fileReadNoSuchFile) })
        let entry = try XCTUnwrap(adds.add(video.clientItemId)?.entry)
        let part = try await model.stream(of: entry).part(0)
        XCTAssertEqual(part, video.data)
        let whole = try await model.content(of: entry)
        XCTAssertEqual(whole, video.data)
    }

    func test_withNoKernelOnScreen_nothingStaysInMemory() async throws {
        let phone = KernelPhone(KernelGatewayDouble())
        try await phone.openOnce()
        await phone.add([.photo("a"), .photo("b")])
        XCTAssertEqual(adds.adds.count, 0)
    }

    func test_anAddThatStops_leavesNoTile() async throws {
        let phone = KernelPhone(KernelGatewayDouble())
        adds.screenCame()
        phone.gateway.cut("PUT /me/kernel/items/:id/parts/:n", times: 20)
        _ = try await phone.keep([.photo("a")])
        XCTAssertEqual(adds.adds.count, 0)
    }

    // MARK: - L'étape

    func test_stages_neverGoBack() {
        adds.begin([.photo("a")], for: account)
        let add = adds.adds[0]
        add.move(to: .sealing(0.4))
        add.move(to: .sealing(0.2))
        XCTAssertEqual(add.stage, .sealing(0.4))
        add.move(to: .sending(0.5))
        add.move(to: .sealing(0.9))
        XCTAssertEqual(add.stage, .sending(0.5))
        add.move(to: .kept)
        add.move(to: .sending(0.9))
        XCTAssertEqual(add.stage, .kept)
    }

    func test_eachStage_hasItsOwnWordAndSymbol() throws {
        let sealing = try XCTUnwrap(KernelUnderWayStep(.sealing(0.42))), sending = try XCTUnwrap(KernelUnderWayStep(.sending(0.42)))
        XCTAssertNotEqual(sealing.title, sending.title)
        XCTAssertNotEqual(sealing.symbol, sending.symbol)
        XCTAssertTrue(sending.spoken.contains("42"))
        XCTAssertNil(KernelUnderWayStep(.kept))
    }

    func test_meter_countsEveryPartOnce_andAResentPartStartsAgain() {
        let told = OSAllocatedUnfairLockBox()
        let meter = KernelAddMeter(total: 200) { told.append($0) }
        meter.sent("0", 50)
        meter.sent("0", 10)
        meter.sent("1", 100)
        meter.sent("0", 100)
        XCTAssertEqual(told.values, [0.25, 0.55, 1])
    }
}

private final class OSAllocatedUnfairLockBox: @unchecked Sendable {
    private let lock = NSLock()
    private var held: [Double] = []
    var values: [Double] { lock.withLock { held } }
    func append(_ value: Double) { lock.withLock { held.append(value) } }
}
