import Foundation
import XCTest
@testable import Meeshy
@testable import MeeshySDK

/// #25158 — quel que soit l'écran d'où part « Ajouter au Kernel », le lot passe par la porte : parti sans code, aucune feuille ne
/// s'ouvre ; sinon c'est la feuille d'avant. Et ce qu'une autre app partage finit depuis la mémoire, sa copie effacée aussitôt.
@MainActor
final class KernelAddRoutingTests: XCTestCase {

    private func directory() throws -> URL {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("kernel-routing-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        addTeardownBlock { try? FileManager.default.removeItem(at: url) }
        return url
    }

    private func file(_ name: String, in directory: URL) throws -> URL {
        let url = directory.appendingPathComponent(name)
        try Data(name.utf8).write(to: url)
        return url
    }

    // MARK: - Une seule porte

    @MainActor
    private final class Door {
        nonisolated deinit {}
        let opens: Bool
        private(set) var batches: [KernelKeepBatch] = []
        init(opens: Bool) { self.opens = opens }
        func takes(_ batch: KernelKeepBatch) -> Bool {
            batches.append(batch)
            return opens
        }
    }

    private struct OneFileResolver: MediaSaveSourceResolving {
        let url: URL
        func resolveLocalFile(for request: MediaSaveRequest) async throws -> URL { url }
    }

    func test_everyWayIn_goesThroughTheDoor_andShowsTheSheetOnlyWhenItIsClosed() async throws {
        let files = try directory()
        let picture = try file("plage.jpg", in: files)
        let local = KernelLocalFile(url: picture, name: "plage.jpg", mimeType: "image/jpeg")
        let request = MediaSaveRequest(kind: .image, origin: .transmitted, remoteURLString: "https://x/plage.jpg", mimeType: "image/jpeg")
        let shared = ShareIncoming(media: [], text: "une note")
        let parcel = try KernelKeptVaultTests.parcel()
        let ways: [(String, @MainActor (MediaSaveCoordinator) async -> Void)] = [
            ("conversation", { await $0.keepInKernel(request, source: .conversation) }),
            ("publication", { await $0.keepInKernel([request], source: .publication) }),
            ("fichiers", { await $0.keepInKernel(localFiles: [local]) }),
            ("fichier rapatrié", { await $0.keepInKernel(fetching: { local }, discard: { _ in }) }),
            ("partage", { await $0.keepInKernel(shared: shared) }),
            ("message", { await $0.keepInKernel(messageId: parcel.messageId, keeper: KernelPhone(KernelGatewayDouble()).keeper) { _ in .ready(parcel) } }),
        ]
        for (way, goIn) in ways {
            for opens in [true, false] {
                let door = Door(opens: opens)
                let coordinator = MediaSaveCoordinator(exitGate: .open, resolver: OneFileResolver(url: picture), keepsWithoutCode: { door.takes($0) })

                await goIn(coordinator)

                XCTAssertEqual(door.batches.count, 1, way)
                XCTAssertEqual(coordinator.kernelBatch?.id, opens ? nil : door.batches.first?.id, way)
                XCTAssertFalse(coordinator.isProcessing, way)
            }
        }
    }

    // MARK: - Le partage

    private struct Relay {
        let consumer: ShareRelayConsumer
        let phone: KernelPhone
        let sheets: URL
        let copies: URL
        let content: Data
    }

    /// Un fichier partagé depuis une autre app vers le Kernel, sur un téléphone qui l'a déjà ouvert ou non.
    private func relay(opened: Bool) async throws -> Relay {
        let phone = KernelPhone(KernelGatewayDouble())
        if opened { try await phone.openOnce() }
        let sheets = try directory(), media = try directory()
        let copies = media.appendingPathComponent("cid_k", isDirectory: true)
        try FileManager.default.createDirectory(at: copies, withIntermediateDirectories: true)
        let picture = try file("plage.jpg", in: copies)
        let fiche = ShareRelayHandoff(shareId: "cid_k", createdAt: Date(timeIntervalSince1970: 1_000), text: nil,
                                      media: [.init(relPath: "cid_k/plage.jpg", mime: "image/jpeg", bytes: 9, originalName: "plage.jpg")],
                                      conversationIds: [], ownerUserId: KernelKeptVaultTests.account, destination: .kernel)
        try fiche.write(in: sheets)
        let consumer = ShareRelayConsumer(directory: { sheets }, mediaRoot: { media }, pendingSends: { nil },
                                          now: { Date(timeIntervalSince1970: 2_000) }, currentUserId: { KernelKeptVaultTests.account },
                                          kernelKeep: MediaSaveCoordinator(exitGate: .open, keepsWithoutCode: { await phone.keeper.takes($0) }))
        consumer.consumeNext()
        return Relay(consumer: consumer, phone: phone, sheets: sheets, copies: copies, content: try Data(contentsOf: picture))
    }

    private func open(_ relay: Relay) async throws {
        let pending = try XCTUnwrap(relay.consumer.presentable())
        relay.consumer.markPresented(pending.shareId)
        await relay.consumer.openInKernel(pending)
    }

    func test_aShareAddedWithoutTheCode_isSettledAtOnce_andFinishesFromMemory() async throws {
        let relay = try await relay(opened: true)

        try await open(relay)

        XCTAssertNil(relay.consumer.kernelKeep.kernelBatch)
        XCTAssertNil(relay.consumer.pending)
        XCTAssertEqual(ShareRelayConsumer.liveShareIds(in: relay.sheets), [])
        XCTAssertFalse(FileManager.default.fileExists(atPath: relay.copies.path))
        await relay.phone.depositsAreOver()
        XCTAssertEqual(relay.phone.gateway.items.map(\.state), ["DEPOSITED"])
        let read = try await KernelPhone(relay.phone.gateway).contents()
        XCTAssertEqual(read, ["plage.jpg": relay.content])
    }

    func test_aShareThatNeedsTheCode_waitsForItsSheetToClose() async throws {
        let relay = try await relay(opened: false)

        try await open(relay)

        XCTAssertEqual(relay.consumer.kernelKeep.kernelBatch?.items.map(\.name), ["plage.jpg"])
        XCTAssertEqual(ShareRelayConsumer.liveShareIds(in: relay.sheets), ["cid_k"])
        XCTAssertTrue(FileManager.default.fileExists(atPath: relay.copies.path))

        relay.consumer.kernelKeep.kernelBatch = nil
        relay.consumer.kernelClosed()

        XCTAssertEqual(ShareRelayConsumer.liveShareIds(in: relay.sheets), [])
        XCTAssertFalse(FileManager.default.fileExists(atPath: relay.copies.path))
    }

    func test_aShareRefusedLate_goesToTheCodePad_fromMemory() async throws {
        let relay = try await relay(opened: true)
        relay.phone.gateway.refuse("POST /me/kernel/deposits/:id/commit", 500, "INTERNAL_ERROR")

        try await open(relay)
        await relay.phone.depositsAreOver()

        XCTAssertFalse(FileManager.default.fileExists(atPath: relay.copies.path))
        XCTAssertEqual(relay.phone.asked.last?.items.map(\.name), ["plage.jpg"])
        try await relay.phone.answerWithTheCode()
        let read = try await KernelPhone(relay.phone.gateway).contents()
        XCTAssertEqual(read, ["plage.jpg": relay.content])
    }
}
