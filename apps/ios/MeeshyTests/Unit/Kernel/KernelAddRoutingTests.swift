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
            ("fichier rapatrié", { await $0.keepInKernel(fetching: { local }, piece: "a1", discard: { _ in }) }),
            ("partage", { await $0.keepInKernel(shared: shared, for: KernelKeptVaultTests.account) }),
            ("message", { await $0.keepInKernel(messageId: parcel.messageId, keeper: KernelPhone(KernelGatewayDouble()).keeper) { _ in .ready(parcel) } }),
        ]
        for (way, goIn) in ways {
            for opens in [true, false] {
                let door = Door(opens: opens)
                let coordinator = MediaSaveCoordinator(exitGate: .open, resolver: OneFileResolver(url: picture), keepsWithoutCode: { door.takes($0) },
                                                       account: { KernelKeptVaultTests.account })

                await goIn(coordinator)

                XCTAssertEqual(door.batches.count, 1, way)
                XCTAssertEqual(coordinator.kernelBatch?.id, opens ? nil : door.batches.first?.id, way)
                XCTAssertFalse(coordinator.isProcessing, way)
            }
        }
    }

    // MARK: - Le compte du geste

    private struct ActingResolver: MediaSaveSourceResolving {
        let url: URL
        let act: @MainActor @Sendable () -> Void
        func resolveLocalFile(for request: MediaSaveRequest) async throws -> URL {
            await act()
            return url
        }
    }

    /// Un téléphone où deux comptes ont chacun leur Kernel ; le second a déjà sa clé, ou pas.
    private func phoneOfTwoAccounts(secondHasItsKey: Bool) async throws -> KernelPhone {
        let phone = KernelPhone(KernelGatewayDouble())
        if secondHasItsKey {
            phone.around.account = "compte-b"
            try await phone.openOnce()
        }
        phone.around.account = KernelKeptVaultTests.account
        try await phone.openOnce()
        return phone
    }

    /// Le compte change pendant que le média se lit : ce lot n'est à personne ici. Ni ajout, ni pavé, ni un mot.
    func test_theAccountChangesWhileTheMediaIsPrepared_nothingReachesTheOther() async throws {
        let picture = try file("plage.jpg", in: try directory())
        let local = KernelLocalFile(url: picture, name: "plage.jpg", mimeType: "image/jpeg")
        let request = MediaSaveRequest(kind: .image, origin: .transmitted, remoteURLString: "https://x/plage.jpg", mimeType: "image/jpeg")
        let parcel = try KernelKeptVaultTests.parcel()
        let ways: [(String, @MainActor (MediaSaveCoordinator, KernelPhone) async -> Void)] = [
            ("conversation", { coordinator, _ in await coordinator.keepInKernel(request, source: .conversation) }),
            ("fichier rapatrié", { coordinator, phone in
                await coordinator.keepInKernel(fetching: { phone.around.account = "compte-b"; return local }, piece: "a1", discard: { _ in })
            }),
            ("message", { coordinator, phone in
                await coordinator.keepInKernel(messageId: parcel.messageId, keeper: phone.keeper) { _ in
                    phone.around.account = "compte-b"
                    return .ready(parcel)
                }
            }),
        ]
        for (way, goIn) in ways {
            for secondHasItsKey in [true, false] {
                let phone = try await phoneOfTwoAccounts(secondHasItsKey: secondHasItsKey)
                let resolver = ActingResolver(url: picture) { phone.around.account = "compte-b" }
                let coordinator = MediaSaveCoordinator(exitGate: .open, resolver: resolver, keepsWithoutCode: { await phone.keeper.takes($0) },
                                                       account: { phone.around.account })

                await goIn(coordinator, phone)
                await phone.depositsAreOver()

                XCTAssertEqual(phone.gateway.depositCalls, [], way)
                XCTAssertNil(coordinator.kernelBatch, way)
                XCTAssertNil(coordinator.lastOutcome, way)
                XCTAssertEqual(phone.said.stops + phone.said.refusals + phone.said.kept.map(\.message), [], way)
            }
        }
    }

    /// PhotoKit a lu les médias du premier compte ; le second est déjà là quand ils arrivent.
    func test_mediaPickedByAnotherAccount_areNotAdded_andTheirCopiesAreErased() async throws {
        let phone = try await phoneOfTwoAccounts(secondHasItsKey: true)
        phone.around.account = "compte-b"
        let film = try file("film.mov", in: try directory())
        let coordinator = MediaSaveCoordinator(exitGate: .open, keepsWithoutCode: { await phone.keeper.takes($0) },
                                               account: { phone.around.account })

        await coordinator.keepInKernel(galleryAssets: [RecentMediaAsset(assetId: "A", payload: .video(film))], for: KernelKeptVaultTests.account)
        await phone.depositsAreOver()

        XCTAssertEqual(phone.gateway.depositCalls, [])
        XCTAssertNil(coordinator.kernelBatch)
        XCTAssertFalse(FileManager.default.fileExists(atPath: film.path))
    }

    // MARK: - Un second appui

    /// Le même média touché deux fois, d'écrans différents, pendant que le premier part : un seul ajout, et les deux gestes se disent.
    func test_theSamePieceTwice_whileItIsBeingAdded_leavesOnce() async throws {
        let folder = try directory()
        let picture = try file("plage.jpg", in: folder)
        let local = KernelLocalFile(url: picture, name: "plage.jpg", mimeType: "image/jpeg")
        let named = MediaSaveRequest(kind: .image, origin: .transmitted, remoteURLString: "https://x/plage.jpg?jeton=1", attachmentId: "a1", mimeType: "image/jpeg")
        let unnamed = MediaSaveRequest(kind: .image, origin: .transmitted, remoteURLString: "https://x/plage.jpg", mimeType: "image/jpeg")
        let ways: [(String, @MainActor (MediaSaveCoordinator) async -> Void)] = [
            ("pièce jointe", { await $0.keepInKernel(named, source: .conversation) }),
            ("publication", { await $0.keepInKernel([unnamed], source: .publication) }),
            ("Galerie", { await $0.keepInKernel(galleryAssets: [RecentMediaAsset(assetId: "A", payload: .imageData(Data([0xFF, 0xD8, 0xFF])))],
                                                for: KernelKeptVaultTests.account) }),
            ("fichiers", { await $0.keepInKernel(localFiles: [local]) }),
            ("fichier rapatrié", { await $0.keepInKernel(fetching: { local }, piece: "a1", discard: { _ in }) }),
        ]
        for (way, goIn) in ways {
            let phone = KernelPhone(KernelGatewayDouble())
            try await phone.openOnce()
            let answer = DispatchSemaphore(value: 0)
            phone.gateway.during("POST /me/kernel/deposits") { _ = answer.wait(timeout: .now() + 5) }
            let screen = { MediaSaveCoordinator(exitGate: .open, resolver: OneFileResolver(url: picture), keepsWithoutCode: { await phone.keeper.takes($0) },
                                                account: { phone.around.account }) }

            await goIn(screen())
            XCTAssertEqual(phone.said.adds, 1, way)
            let second = screen()
            await goIn(second)

            XCTAssertEqual(phone.said.adds, 2, way)
            XCTAssertNil(second.kernelBatch, way)
            answer.signal()
            answer.signal()
            await phone.depositsAreOver()
            XCTAssertEqual(phone.gateway.depositCalls.filter { $0 == "POST /me/kernel/deposits" }.count, 1, way)
            XCTAssertEqual(phone.said.kept.count, 1, way)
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
    private func relay(opened: Bool, on phone: KernelPhone = KernelPhone(KernelGatewayDouble()),
                       beforeTheDoor: @escaping @MainActor () -> Void = {}) async throws -> Relay {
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
                                          now: { Date(timeIntervalSince1970: 2_000) }, currentUserId: { phone.around.account },
                                          kernelKeep: MediaSaveCoordinator(exitGate: .open, keepsWithoutCode: {
                                              beforeTheDoor()
                                              return await phone.keeper.takes($0)
                                          }, account: { phone.around.account }))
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

    /// Le compte change entre la remise du partage et son ajout, ou pendant l'ajout : la fiche et ses copies attendent leur compte.
    func test_theAccountChanges_theShareWaitsForItsOwner_andReachesNobodyElse() async throws {
        for during in [false, true] {
            for secondHasItsKey in [true, false] {
                let phone = try await phoneOfTwoAccounts(secondHasItsKey: secondHasItsKey)
                var switches = during
                let relay = try await relay(opened: false, on: phone, beforeTheDoor: {
                    if switches { phone.around.account = "compte-b" }
                    switches = false
                })
                let pending = try XCTUnwrap(relay.consumer.presentable())
                relay.consumer.markPresented(pending.shareId)
                if !during { phone.around.account = "compte-b" }

                await relay.consumer.openInKernel(pending)
                await phone.depositsAreOver()

                XCTAssertEqual(phone.gateway.depositCalls, [])
                XCTAssertNil(relay.consumer.kernelKeep.kernelBatch)
                XCTAssertNil(relay.consumer.pending)
                XCTAssertNil(relay.consumer.presentedShareId)
                XCTAssertEqual(ShareRelayConsumer.liveShareIds(in: relay.sheets), ["cid_k"])
                XCTAssertTrue(FileManager.default.fileExists(atPath: relay.copies.path))

                phone.around.account = KernelKeptVaultTests.account
                relay.consumer.consumeNext()
                try await open(relay)
                await phone.depositsAreOver()
                XCTAssertEqual(phone.gateway.items.map(\.state), ["DEPOSITED"], "son compte revenu, il s'ajoute")
            }
        }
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
