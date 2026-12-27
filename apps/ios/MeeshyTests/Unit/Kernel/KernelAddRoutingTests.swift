import Foundation
import XCTest
@testable import Meeshy
@testable import MeeshySDK

/// #25158 — quel que soit l'écran d'où part « Ajouter au Kernel », le lot passe par la porte : parti sans code, aucune feuille ne
/// s'ouvre ; sinon c'est la feuille d'avant. Et ce qu'une autre app partage reste sur le disque jusqu'à être gardé, pas au-delà (#26230).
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
        let mark = KernelPublicationMark(postId: "6aa868a7d5f0ce06898b8301", type: "POST", author: "awa", excerpt: nil)
        let ways: [(String, @MainActor (MediaSaveCoordinator) async -> Void)] = [
            ("conversation", { await $0.keepInKernel(request, source: .conversation) }),
            ("médias d'une publication", { await $0.keepInKernel([request], source: .publication) }),
            ("lien d'une publication", { await $0.keepInKernel(mark, keeper: KernelPhone(KernelGatewayDouble()).keeper) }),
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

    /// Le compte change pendant que le contenu se télécharge ou se lit : ni dépôt, ni feuille chez le suivant.
    func test_theAccountChangesWhileTheContentArrives_nothingReachesTheNextOne() async throws {
        let picture = try file("plage.jpg", in: try directory())
        let parcel = try KernelKeptVaultTests.parcel()
        let local = KernelLocalFile(url: picture, name: "plage.jpg", mimeType: "image/jpeg")
        let ways: [(String, @MainActor (MediaSaveCoordinator, KernelPhone) async -> Void)] = [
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
            let phone = KernelPhone(KernelGatewayDouble())
            try await phone.openOnce()
            let before = phone.gateway.depositCalls.count
            let coordinator = MediaSaveCoordinator(exitGate: .open, keepsWithoutCode: { await phone.keeper.takes($0) },
                                                   account: { phone.around.account })

            await goIn(coordinator, phone)
            await phone.depositsAreOver()

            XCTAssertNil(coordinator.kernelBatch, way)
            XCTAssertEqual(phone.gateway.depositCalls.count, before, way)
            XCTAssertEqual(phone.gateway.items.count, 0, way)
        }
    }

    /// Une publication, son lien, la Galerie et un partage entrant : le compte lu au geste n'est plus celui de l'arrivée.
    /// Le ruban lit le compte avant PhotoKit, un partage porte celui de sa fiche : tous deux le donnent au coordinateur.
    func test_theAccountOfTheGesture_isTheOnlyOneServed_andAnUnknownOneGetsNothing() async throws {
        let picture = try file("plage.jpg", in: try directory())
        let request = MediaSaveRequest(kind: .image, origin: .transmitted, remoteURLString: "https://x/plage.jpg", mimeType: "image/jpeg")
        let mark = KernelPublicationMark(postId: "6aa868a7d5f0ce06898b8301", type: "POST", author: "awa", excerpt: nil)
        let photo = RecentMediaAsset(assetId: "A1", payload: .imageData(Data([0xFF, 0xD8, 0xFF, 0xE0])))
        let ways: [(String, @MainActor (MediaSaveCoordinator, Session) async -> Void)] = [
            ("médias d'une publication", { coordinator, _ in await coordinator.keepInKernel([request], source: .publication) }),
            ("lien d'une publication", { coordinator, _ in await coordinator.keepInKernel(mark, keeper: KernelPhone(KernelGatewayDouble()).keeper) }),
            ("galerie", { coordinator, session in await coordinator.keepInKernel(galleryAssets: [photo], for: session.next()) }),
            ("partage", { coordinator, session in
                await coordinator.keepInKernel(shared: ShareIncoming(media: [], text: "une note"), for: session.next())
            }),
        ]
        for (way, goIn) in ways {
            for accounts in [["compte-a", "compte-b"], [nil, nil]] as [[String?]] {
                let session = Session(accounts), door = Door(opens: true)
                let coordinator = MediaSaveCoordinator(exitGate: .open, resolver: OneFileResolver(url: picture),
                                                       keepsWithoutCode: { door.takes($0) }, account: { session.next() })
                await goIn(coordinator, session)
                XCTAssertNil(coordinator.kernelBatch, way)
                XCTAssertTrue(door.batches.isEmpty, way)
            }
        }
    }

    @MainActor
    private final class Session {
        nonisolated deinit {}
        private var accounts: [String?]
        init(_ accounts: [String?]) { self.accounts = accounts }
        func next() -> String? { accounts.count > 1 ? accounts.removeFirst() : accounts[0] }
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

        XCTAssertEqual(phone.gateway.items.count, 0)
        XCTAssertNil(coordinator.kernelBatch)
        XCTAssertFalse(FileManager.default.fileExists(atPath: film.path))
    }

    /// Le ruban de la Galerie lit le compte AVANT la première lecture de PhotoKit, et le remet avec les médias.
    func test_theStrip_readsTheAccountAtTheGesture() throws {
        let strip = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/RecentMediaStrip.swift"))
        let gesture = try XCTUnwrap(strip.range(of: "private func keepInKernel(_ assets: [PHAsset]"))
        let body = strip[gesture.upperBound...]
        let account = try XCTUnwrap(body.range(of: "let owner = AuthManager.shared.activeAccountId"))
        let reading = try XCTUnwrap(body.range(of: "await model.resolveForAttachment(asset)"))
        XCTAssertLessThan(account.lowerBound, reading.lowerBound)
        XCTAssertTrue(body.contains("RecentMediaKernelPick(owner: owner, assets: resolved)"))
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

    /// Un nouvel essai ne revient qu'au compte du lot, que la feuille le rende ou que son toast soit touché plus tard.
    func test_aRetry_goesBackOnlyToTheAccountOfItsBatch() async throws {
        let phone = KernelPhone(KernelGatewayDouble())
        var item = KernelIncoming.photo("plage.jpg")
        item.mayBeKept = true
        phone.keeper.giveBack([item], to: "compte-b")
        phone.keeper.giveBack([item], to: nil)
        XCTAssertEqual(phone.said.stops, [])

        phone.keeper.giveBack([item], to: phone.around.account)
        XCTAssertEqual(phone.said.stops.count, 1)
        phone.around.account = "compte-b"
        phone.said.retry?()
        XCTAssertFalse(phone.hasRetried)
    }

    /// La garde elle-même refuse le lot d'un autre compte : elle le prend pour l'oublier, sans pavé.
    func test_aBatchOfAnotherAccount_isRefusedByTheKeeper() async throws {
        let phone = KernelPhone(KernelGatewayDouble())
        try await phone.openOnce()

        let isTaken = await phone.keeper.takes(KernelKeepBatch(items: [.photo("plage.jpg")], owner: "compte-b"))
        await phone.depositsAreOver()

        XCTAssertTrue(isTaken)
        XCTAssertEqual(phone.gateway.items.count, 0)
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
        let media: URL
        let copies: URL
        let releases: Releases
        let content: Data
    }

    /// Ce que la garde rend au partage, et si sa copie était encore là à cet instant.
    @MainActor
    private final class Releases {
        nonisolated deinit {}
        weak var consumer: ShareRelayConsumer?
        var copy: URL?
        private(set) var hadCopy: [Bool] = []
        func released(_ item: KernelIncoming) {
            hadCopy.append(copy.map { FileManager.default.fileExists(atPath: $0.path) } ?? false)
            consumer?.released(item)
        }
    }

    private func consumer(sheets: URL, media: URL, phone: KernelPhone,
                          beforeTheDoor: @escaping @MainActor () -> Void = {}) -> ShareRelayConsumer {
        ShareRelayConsumer(directory: { sheets }, mediaRoot: { media }, pendingSends: { nil },
                           now: { Date(timeIntervalSince1970: 2_000) }, currentUserId: { phone.around.account },
                           kernelKeep: MediaSaveCoordinator(exitGate: .open, keepsWithoutCode: {
                               beforeTheDoor()
                               return await phone.keeper.takes($0)
                           }, account: { phone.around.account }),
                           isHeld: { phone.keeper.holds(share: $0) })
    }

    /// Un fichier partagé depuis une autre app vers le Kernel, sur un téléphone qui l'a déjà ouvert ou non.
    private func relay(opened: Bool, on given: KernelPhone? = nil,
                       beforeTheDoor: @escaping @MainActor () -> Void = {}) async throws -> Relay {
        let releases = Releases()
        let phone = given ?? KernelPhone(KernelGatewayDouble(), released: { releases.released($0) })
        if opened { try await phone.openOnce() }
        let sheets = try directory(), media = try directory()
        let copies = media.appendingPathComponent("cid_k", isDirectory: true)
        try FileManager.default.createDirectory(at: copies, withIntermediateDirectories: true)
        let picture = try file("plage.jpg", in: copies)
        let fiche = ShareRelayHandoff(shareId: "cid_k", createdAt: Date(timeIntervalSince1970: 1_000), text: nil,
                                      media: [.init(relPath: "cid_k/plage.jpg", mime: "image/jpeg", bytes: 9, originalName: "plage.jpg")],
                                      conversationIds: [], ownerUserId: KernelKeptVaultTests.account, destination: .kernel)
        try fiche.write(in: sheets)
        let consumer = consumer(sheets: sheets, media: media, phone: phone, beforeTheDoor: beforeTheDoor)
        releases.consumer = consumer
        releases.copy = picture
        consumer.consumeNext()
        return Relay(consumer: consumer, phone: phone, sheets: sheets, media: media, copies: copies, releases: releases,
                     content: try Data(contentsOf: picture))
    }

    private func open(_ relay: Relay) async throws {
        let pending = try XCTUnwrap(relay.consumer.presentable())
        relay.consumer.markPresented(pending.shareId)
        await relay.consumer.openInKernel(pending)
    }

    func test_aShareAddedWithoutTheCode_leavesTheScreenAtOnce_andTheDiskOnceKept() async throws {
        let relay = try await relay(opened: true)

        try await open(relay)

        XCTAssertNil(relay.consumer.kernelKeep.kernelBatch)
        XCTAssertNil(relay.consumer.pending)
        await relay.phone.depositsAreOver()
        XCTAssertEqual(relay.releases.hadCopy, [true], "la copie reste jusqu'à ce que le Kernel tienne le fichier")
        XCTAssertEqual(ShareRelayConsumer.liveShareIds(in: relay.sheets), [])
        XCTAssertFalse(FileManager.default.fileExists(atPath: relay.copies.path))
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
                let accounts = Session(["compte-b", KernelKeptVaultTests.account])
                let relay = try await relay(opened: false, on: phone, beforeTheDoor: {
                    if during { phone.around.account = accounts.next() }
                })
                let pending = try XCTUnwrap(relay.consumer.presentable())
                relay.consumer.markPresented(pending.shareId)
                if !during { phone.around.account = "compte-b" }

                await relay.consumer.openInKernel(pending)
                await phone.depositsAreOver()

                XCTAssertEqual(phone.gateway.items.count, 0)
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

    /// L'app quittée pendant l'envoi, ou tuée : le partage revient, sous le compte qui l'a fait.
    func test_aShareCutByTheBackground_comesBack_evenInANewApp() async throws {
        let relay = try await relay(opened: false)
        try await open(relay)
        let batch = try XCTUnwrap(relay.consumer.kernelKeep.kernelBatch)
        let model = try await relay.phone.openKernel(forKeeping: true)

        let keeping = relay.phone.keeper.keep(batch.items, from: 0, with: model)
        relay.consumer.kernelKeep.kernelBatch = nil
        relay.consumer.kernelClosed()
        XCTAssertNil(relay.consumer.pending, "en cours de garde, il ne se redemande pas")
        relay.phone.keeper.leaveAll()
        await keeping.value

        XCTAssertEqual(relay.releases.hadCopy, [])
        XCTAssertEqual(ShareRelayConsumer.liveShareIds(in: relay.sheets), ["cid_k"])
        XCTAssertTrue(FileManager.default.fileExists(atPath: relay.copies.path))
        relay.consumer.consumeNext()
        XCTAssertNil(relay.consumer.pending, "« Réessayer » le tient encore")

        relay.phone.center.post(name: .kernelLockedHere, object: nil)
        relay.consumer.consumeNext()
        XCTAssertEqual(relay.consumer.pending?.shareId, "cid_k")

        let relaunched = consumer(sheets: relay.sheets, media: relay.media, phone: KernelPhone(KernelGatewayDouble()))
        relaunched.consumeNext()
        let file = try XCTUnwrap(relaunched.pending?.incoming.media.first?.fileURL)
        XCTAssertEqual(try Data(contentsOf: file), relay.content)
    }

    func test_aShareRefusedLate_goesToTheCodePad_andLeavesTheDiskOnceKept() async throws {
        let relay = try await relay(opened: true)
        relay.phone.gateway.refuse("POST /me/kernel/deposits/:id/commit", 500, "INTERNAL_ERROR")

        try await open(relay)
        await relay.phone.depositsAreOver()

        XCTAssertTrue(FileManager.default.fileExists(atPath: relay.copies.path), "rien n'est encore gardé")
        XCTAssertEqual(relay.phone.asked.last?.items.map(\.name), ["plage.jpg"])
        try await relay.phone.answerWithTheCode()
        XCTAssertFalse(FileManager.default.fileExists(atPath: relay.copies.path))
        XCTAssertEqual(ShareRelayConsumer.liveShareIds(in: relay.sheets), [])
        let read = try await KernelPhone(relay.phone.gateway).contents()
        XCTAssertEqual(read, ["plage.jpg": relay.content])
    }
}
