import AVFoundation
import CryptoKit
import MeeshyE2EE
import XCTest
@testable import Meeshy
@testable import MeeshySDK

/// #26933 — ce que le Kernel a lu ou envoyé d'ici reste sur l'iPhone, scellé : une vidéo revue, exportée ou ajoutée ne se retélécharge pas.
@MainActor
final class KernelSealedPartsTests: XCTestCase {
    private static let partBytes = KernelCrypto.partPlainSize
    private let account = KernelKeptVaultTests.account

    private func root() -> URL {
        let root = URL.temporaryDirectory.appending(path: "kernel-parts-\(UUID().uuidString)", directoryHint: .isDirectory)
        addTeardownBlock { try? FileManager.default.removeItem(at: root) }
        return root
    }

    private func store(_ root: URL, budget: Int = .max) -> KernelSealedParts { KernelSealedParts(root: root, budget: budget, room: { _ in .max }) }

    private func video(parts: Int = 3) -> KernelIncoming {
        KernelIncoming(data: Data((0..<(Self.partBytes * (parts - 1) + 10)).map { UInt8(truncatingIfNeeded: $0 / 7) }), name: "vague.mp4",
                       mimeType: "video/mp4", category: .video, source: nil)
    }

    private func reads(_ gateway: KernelGatewayDouble) -> [String] { gateway.tape.filter { $0.hasPrefix("GET ") && $0.contains("/parts/") } }

    private func kept(_ incoming: KernelIncoming, _ parts: KernelSealedParts) async throws -> (KernelPhone, KernelVaultModel, KernelEntry) {
        let phone = KernelPhone(KernelGatewayDouble(), parts: parts)
        let model = try await phone.openKernel()
        _ = await model.add(incoming)
        return (phone, model, try XCTUnwrap(model.entries[incoming.category]?.first))
    }

    private func files(_ root: URL) -> [URL] {
        (FileManager.default.enumerator(at: root, includingPropertiesForKeys: nil)?.allObjects as? [URL] ?? []).filter { $0.pathExtension == "part" }
    }

    // MARK: - Ne pas relire

    func test_whatWasAddedHere_opensWithoutTheNetwork() async throws {
        let incoming = video()
        let (phone, model, entry) = try await kept(incoming, store(root()))
        phone.gateway.forgetTape()
        let read = try await model.content(of: entry)
        XCTAssertEqual(read, incoming.data)
        XCTAssertEqual(reads(phone.gateway), [])
    }

    func test_whatWasReadOnce_opensAgainWithoutTheNetwork_evenInANewLaunch() async throws {
        let incoming = video(), gateway = KernelGatewayDouble(), root = root()
        let writer = KernelPhone(gateway)
        _ = await (try await writer.openKernel()).add(incoming)
        for launch in 0..<2 {
            let phone = KernelPhone(gateway, parts: store(root))
            let model = try await phone.openKernel()
            await model.loadEntries(.video)
            gateway.forgetTape()
            let read = try await model.content(of: try XCTUnwrap(model.entries[.video]?.first))
            XCTAssertEqual(read, incoming.data)
            XCTAssertEqual(reads(gateway).count, launch == 0 ? 3 : 0)
        }
    }

    func test_aSpoiledPart_isReadAgainFromTheGateway() async throws {
        let incoming = video(), root = root()
        let (phone, model, entry) = try await kept(incoming, store(root))
        for file in files(root) { try Data("abîmé".utf8).write(to: file) }
        phone.gateway.forgetTape()
        let read = try await model.content(of: entry)
        XCTAssertEqual(read, incoming.data)
        XCTAssertEqual(reads(phone.gateway).count, 3)
    }

    /// Ce que l'iPhone garde ne prouve pas que la passerelle tient encore l'original.
    func test_stands_asksTheGateway_neverThePhone() async throws {
        let (phone, model, entry) = try await kept(video(), store(root()))
        phone.gateway.dropParts()
        let stands = await model.stands(entry.row)
        XCTAssertFalse(stands)
    }

    // MARK: - Rien de clair

    func test_filesHoldNeitherTheContentNorItsName() async throws {
        let root = root(), marker = Data("PHRASE-SECRETE-DU-KERNEL".utf8)
        let (_, _, entry) = try await kept(KernelIncoming(data: marker, name: "plage.jpg", mimeType: "image/jpeg", category: .image, source: nil), store(root))
        let written = files(root)
        XCTAssertEqual(written.count, 1)
        for file in written {
            XCTAssertNil(try Data(contentsOf: file).range(of: marker))
            for name in ["plage", entry.id, account] { XCTAssertFalse(file.path.replacingOccurrences(of: root.path, with: "").contains(name)) }
        }
    }

    // MARK: - Oublier

    func test_aDeletedItem_leavesNothingHere() async throws {
        let root = root(), (_, model, entry) = try await kept(video(), store(root))
        XCTAssertFalse(files(root).isEmpty)
        let gone = await model.deletes(entry)
        XCTAssertTrue(gone)
        for _ in 0..<200 where !files(root).isEmpty { try await Task.sleep(for: .milliseconds(10)) }
        XCTAssertEqual(files(root), [])
    }

    func test_signingOut_erasesTheAccount_andAReadingStillRunningBringsNothingBack() async throws {
        let root = root(), parts = store(root)
        let shelf = await parts.shelf(for: account)
        await shelf.keep(Data([1]), as: 0, of: "a")
        XCTAssertEqual(files(root).count, 1)
        await KernelPhone(KernelGatewayDouble(), parts: parts).keeper.endBeforeSignOut(erasingQueue: true)
        await shelf.keep(Data([1]), as: 0, of: "a")
        XCTAssertEqual(files(root), [])
    }

    /// Mot de passe changé, appareils déconnectés : aucun crochet de sortie ne passe.
    func test_aSessionClosedByTheServer_erasesTheAccount() async throws {
        let root = root(), parts = store(root)
        await parts.shelf(for: account).keep(Data([1]), as: 0, of: "a")
        await KernelPhone(KernelGatewayDouble(), parts: parts).keeper.sessionInvalidated()?.value
        XCTAssertEqual(files(root), [])
    }

    /// La réponse de la suppression s'est perdue, ou le Kernel s'est refermé pendant qu'elle partait.
    func test_aDeletionWhoseAnswerIsLost_leavesNothingHere() async throws {
        let root = root(), (phone, model, entry) = try await kept(video(), store(root))
        phone.gateway.cut("DELETE /me/kernel/items/:id", afterActing: true)
        _ = await model.deletes(entry)
        XCTAssertEqual(files(root), [])
    }

    func test_anItemTooBigForTheBudget_chasesNobody() async throws {
        let shelf = await store(root(), budget: 25).shelf(for: account)
        await shelf.keep(Data(repeating: 1, count: 10), as: 0, of: "a")
        await shelf.keep(Data(repeating: 1, count: 26), as: 0, of: "b")
        let (stays, refused) = (await shelf.holds(0, of: "a"), await shelf.holds(0, of: "b"))
        XCTAssertTrue(stays)
        XCTAssertFalse(refused)
    }

    /// Supprimer sans réseau échoue : l'élément reste, et se garde de nouveau dès que la liste le remontre.
    func test_aRefusedDeletion_keepsTheItemAgain_onceListed() async throws {
        let root = root(), (phone, model, entry) = try await kept(video(), store(root))
        phone.gateway.cut("DELETE /me/kernel/items/:id")
        let gone = await model.deletes(entry)
        XCTAssertFalse(gone)
        await model.loadEntries(.video)
        _ = try await model.content(of: entry)
        XCTAssertEqual(files(root).count, 3)
    }

    func test_anItemHeavierThanTheShelf_neverStartsFillingIt() async throws {
        let shelf = await store(root(), budget: 25).shelf(for: account)
        await shelf.keep(Data(repeating: 1, count: 10), as: 0, of: "a")
        await shelf.keep(Data(repeating: 1, count: 20), as: 0, of: "b", whole: 40)
        let stays = await shelf.holds(0, of: "a")
        XCTAssertTrue(stays)
    }

    func test_keepOnly_erasesTheOtherAccounts() async throws {
        let root = root(), parts = store(root)
        let mine = await parts.shelf(for: "moi"), other = await parts.shelf(for: "autre")
        await mine.keep(Data([1]), as: 0, of: "a")
        await other.keep(Data([2]), as: 0, of: "a")
        await parts.keepOnly(["moi"])
        let (left, gone) = (await mine.part(0, of: "a"), await other.part(0, of: "a"))
        XCTAssertEqual(left, Data([1]))
        XCTAssertNil(gone)
    }

    func test_beyondItsBudget_theOldestItemLeavesFirst() async throws {
        let root = root(), parts = store(root, budget: 25)
        let shelf = await parts.shelf(for: account)
        for item in ["a", "b"] {
            await shelf.keep(Data(repeating: 1, count: 10), as: 0, of: item)
            try await Task.sleep(for: .milliseconds(20))
        }
        _ = await shelf.part(0, of: "a")
        await shelf.keep(Data(repeating: 1, count: 10), as: 0, of: "c")
        var held: [String] = []
        for item in ["a", "b", "c"] where await shelf.holds(0, of: item) { held.append(item) }
        XCTAssertEqual(held, ["a", "c"], "« a » vient de servir : « b » s'en va")
    }

    // MARK: - Tout y tient (#26945)

    func test_whatWasInTheCaches_movesIn_andLeavesNothingBehind() async throws {
        let former = root(), home = root()
        await store(former).shelf(for: account).keep(Data([4]), as: 0, of: "a")
        let parts = KernelSealedParts(root: home, former: former, room: { _ in .max })
        let part = await parts.shelf(for: account).part(0, of: "a")
        XCTAssertEqual(part, Data([4]))
        XCTAssertEqual(try URL(filePath: home.path).resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, true)
        XCTAssertFalse(FileManager.default.fileExists(atPath: former.path))
    }

    /// Le compte sorti avant toute lecture : ce qui restait à l'ancienne adresse part aussi.
    func test_erasingBeforeAnyReading_alsoErasesTheFormerPlace() async throws {
        let former = root(), home = root()
        await store(former).shelf(for: account).keep(Data([4]), as: 0, of: "a")
        await KernelSealedParts(root: home, former: former, room: { _ in .max }).erase(account)
        XCTAssertEqual(files(former) + files(home), [])
    }

    func test_noBackupTakesTheParts() async throws {
        let root = root()
        await store(root).shelf(for: account).keep(Data([1]), as: 0, of: "a")
        XCTAssertEqual(try URL(filePath: root.path).resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, true)
    }

    func test_withoutRoom_whatIsBroughtBack_chasesNobody() async throws {
        let shelf = await store(root(), budget: 25).shelf(for: account)
        await shelf.keep(Data(repeating: 1, count: 20), as: 0, of: "a")
        let entered = await shelf.keep(Data(repeating: 1, count: 10), as: 0, of: "b", evicting: false)
        let stays = await shelf.holds(0, of: "a")
        XCTAssertFalse(entered)
        XCTAssertTrue(stays)
    }

    // MARK: - Lire à mesure

    func test_stream_opensOnlyTheEnds_beforePlaying() async throws {
        let incoming = video(parts: 8), gateway = KernelGatewayDouble()
        _ = await (try await KernelPhone(gateway).openKernel()).add(incoming)
        let model = try await KernelPhone(gateway).openKernel()
        await model.loadEntries(.video)
        let stream = try await model.stream(of: try XCTUnwrap(model.entries[.video]?.first))
        gateway.forgetTape()
        try await stream.prepare()
        XCTAssertEqual(reads(gateway).count, 3, "la première, et les deux dernières : la fin est trop courte pour l'index")
        let middle = try await stream.bytes(from: Self.partBytes * 4 + 5, atMost: 100)
        XCTAssertEqual(middle, incoming.data.subdata(in: (Self.partBytes * 4 + 5)..<(Self.partBytes * 4 + 105)))
    }

    func test_stream_oneOfAKernelThatWasLeft_opensNothingMore() async throws {
        let (_, model, entry) = try await kept(video(), store(root()))
        let stream = try await model.stream(of: entry)
        _ = try await stream.part(0)
        await model.leave().value
        for _ in 0..<50 { await Task.yield() }
        do {
            _ = try await stream.part(0)
            XCTFail("les clés ne sont plus là")
        } catch {}
    }

    /// Glisser à la page suivante arrête ce qui se téléchargeait pour celle-ci.
    func test_givingUpAnOpening_cancelsItsDownloads() async throws {
        let started = expectation(description: "commencé"), cancelled = expectation(description: "annulé")
        let stream = KernelStreamedContent(plainSize: 10, mimeType: "video/mp4") { _ in
            started.fulfill()
            do { try await Task.sleep(for: .seconds(60)) } catch { cancelled.fulfill(); throw error }
            return Data()
        }
        let opening = Task { try await stream.prepare() }
        await fulfillment(of: [started], timeout: 5)
        opening.cancel()
        await fulfillment(of: [cancelled], timeout: 5)
    }

    func test_stream_holdsOnlyAFewPartsInTheClear_andNothingOnceClosed() async throws {
        let opened = Counter()
        let stream = KernelStreamedContent(plainSize: Self.partBytes * 7, mimeType: "video/mp4") { index in
            await opened.add()
            return Data(repeating: UInt8(index), count: 1)
        }
        for index in 0..<7 { _ = try await stream.part(index) }
        _ = try await stream.part(6)
        var count = await opened.count
        XCTAssertEqual(count, 7)
        _ = try await stream.part(0)
        count = await opened.count
        XCTAssertEqual(count, 8, "la première a laissé sa place")
        await stream.close()
        do {
            _ = try await stream.part(6)
            XCTFail("fermé : plus rien ne se lit")
        } catch {}
    }

    /// Le lecteur commun ouvre une vraie vidéo servie part par part.
    func test_streamedMovie_isReadyToPlay_withItsDuration() async throws {
        let movie = try await KernelVideoPosterTests.tinyMovie()
        let content = KernelStreamedContent(plainSize: movie.count, mimeType: "video/mp4") { _ in movie }
        let loader = KernelStreamResourceLoader(content: content)
        let asset = try XCTUnwrap(loader.asset(scheme: "kernel-memory"))
        let (duration, playable) = try await asset.load(.duration, .isPlayable)
        withExtendedLifetime(loader) {}
        XCTAssertTrue(playable)
        XCTAssertGreaterThan(duration.seconds, 0)
    }

    private actor Counter {
        private(set) var count = 0
        func add() { count += 1 }
    }

    // MARK: - Ajouter

    /// La part 1 échoue après l'arrivée de la part 2 : seule la 0 compte, sans quoi une reprise sauterait la 1.
    func test_sending_onlyRemembersWhatHasNoGap() async throws {
        let service = MockKernelService(status: try KernelVaultModelTests.status(failures: 0, before: 3))
        let transfer = KernelItemTransfer(itemId: "a", partCount: 6, dek: KernelCrypto.randomKey(), service: service, session: "s")
        var noted: [Int] = []
        let spy = KernelSentParts(already: { _ in 0 }, note: { noted.append($1) })
        do {
            try await transfer.send(remembering: spy, part: { index in
                guard index == 1 else { return Data([UInt8(index)]) }
                while await !service.uploaded.contains(where: { $0.index == 2 }) || noted.isEmpty { await Task.yield() }
                throw URLError(.networkConnectionLost)
            }, goOn: {})
            XCTFail("la part 1 n'est pas partie")
        } catch {}
        XCTAssertEqual(noted, [1])
    }

    func test_sending_sendsEveryPartOnce_andResumesAfterTheKnownOnes() async throws {
        let service = MockKernelService(status: try KernelVaultModelTests.status(failures: 0, before: 3))
        let transfer = KernelItemTransfer(itemId: "a", partCount: 9, dek: KernelCrypto.randomKey(), service: service, session: "s")
        var noted: [Int] = []
        try await transfer.send(remembering: KernelSentParts(already: { _ in 4 }, note: { noted.append($1) }), part: { Data([UInt8($0)]) }, goOn: {})
        let sent = await service.uploaded.map(\.index).sorted()
        XCTAssertEqual(sent, [4, 5, 6, 7, 8])
        XCTAssertEqual(noted.last, 9)
    }

    // MARK: - Exporter

    func test_export_tellsItsProgress() async throws {
        let (_, model, entry) = try await kept(video(), store(root()))
        let provider = try XCTUnwrap(KernelExport([entry], from: model).providers.first)
        let type = try XCTUnwrap(provider.registeredTypeIdentifiers.first)
        let done = expectation(description: "exporté")
        let progress = provider.loadDataRepresentation(forTypeIdentifier: type) { data, _ in
            XCTAssertNotNil(data)
            done.fulfill()
        }
        await fulfillment(of: [done], timeout: 20)
        XCTAssertEqual(progress.fractionCompleted, 1, accuracy: 0.01)
    }
}
