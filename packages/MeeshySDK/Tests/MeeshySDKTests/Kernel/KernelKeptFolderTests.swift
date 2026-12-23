import CryptoKit
import Foundation
import Testing
@testable import MeeshySDK

/// La passerelle en mémoire pour `KEPT` : une seule clé, dépôt idempotent, liste des éléments validés seuls.
private actor FakeKeptGateway: KernelKeptServiceProviding {
    struct Cut: Error {}
    var folderKey: String?
    var rows: [KernelKeptRow] = []
    var deposits: [KernelKeptDeposit] = []
    var committed: Set<String> = []
    var parts: [String: Data] = [:]
    var downloads: [Int] = []
    private var failingUploads = 0
    private var losesCommitAnswer = false
    private var served: @Sendable (KernelKeptRow) -> KernelKeptRow = { $0 }
    private let pageSize: Int

    init(pageSize: Int = 60) { self.pageSize = pageSize }

    func failUploads(_ count: Int) { failingUploads = count }
    func loseCommitAnswer() { losesCommitAnswer = true }
    func serve(_ change: @escaping @Sendable (KernelKeptRow) -> KernelKeptRow) { served = change }
    func forgetDownloads() { downloads = [] }

    func ensureKeptFolder(wrappedKey: String, session: String) -> String {
        if folderKey == nil { folderKey = wrappedKey }
        return folderKey ?? wrappedKey
    }

    func createKeptItem(_ item: KernelKeptDeposit, session: String) -> KernelKeptCreated {
        deposits.append(item)
        let row = rows.first { $0.clientItemId == item.clientItemId } ?? {
            let new = KernelKeptRow(id: "k\(rows.count)", clientItemId: item.clientItemId, partCount: item.partCount,
                                    encryptedManifest: item.encryptedManifest, wrappedDek: item.wrappedDek, createdAt: Date(timeIntervalSince1970: Double(rows.count)))
            rows.append(new)
            return new
        }()
        return KernelKeptCreated(id: row.id, isCommitted: committed.contains(row.id), wrappedDek: row.wrappedDek)
    }

    func keptItems(cursor: String?, session: String) -> KernelKeptRows {
        let all = Array(rows.filter { committed.contains($0.id) }.reversed())
        let from = cursor.flatMap(Int.init) ?? 0
        let next = from + pageSize
        return KernelKeptRows(items: all.dropFirst(from).prefix(pageSize).map(served), nextCursor: next < all.count ? String(next) : nil)
    }

    func keptItem(id: String, session: String) throws -> KernelKeptRow {
        guard let row = rows.first(where: { $0.id == id }) else { throw KernelServiceError.itemNotFound }
        return served(row)
    }

    func uploadPart(itemId: String, index: Int, bytes: Data, session: String) throws {
        if failingUploads > 0 { failingUploads -= 1; throw Cut() }
        parts["\(itemId)/\(index)"] = bytes
    }

    func commitItem(itemId: String, session: String) throws {
        committed.insert(itemId)
        if losesCommitAnswer { losesCommitAnswer = false; throw Cut() }
    }

    func downloadPart(itemId: String, index: Int, session: String) throws -> Data {
        downloads.append(index)
        guard let part = parts["\(itemId)/\(index)"] else { throw Cut() }
        return part
    }

    func deleteItem(itemId: String, session: String) throws {
        guard rows.contains(where: { $0.id == itemId }) else { throw KernelServiceError.itemNotFound }
        rows.removeAll { $0.id == itemId }
    }
}

private actor Sink {
    var data = Data()
    func write(_ chunk: Data) { data.append(chunk) }
}

struct KernelKeptFolderTests {
    private let masterKey = KernelCrypto.randomKey()

    private func folder(_ gateway: FakeKeptGateway, isInside: @escaping @Sendable () async -> Bool = { true }) async throws -> KernelKeptFolder {
        KernelKeptFolder(key: try await KernelKeptFolder.ensureKey(masterKey: masterKey, session: "s", service: gateway),
                         session: "s", service: gateway, isInside: isInside)
    }

    private func bytes(_ piece: KernelKeptPiece, _ contents: KernelKeptContents, _ folder: KernelKeptFolder) async throws -> Data {
        let sink = Sink()
        try await folder.read(piece, of: contents) { await sink.write($0) }
        return await sink.data
    }

    private func opened(_ entry: KernelKeptEntry, _ folder: KernelKeptFolder) async throws -> KernelKeptContents {
        guard case .opened(let contents) = try await folder.open(entry) else { throw KernelCrypto.Failure.malformed }
        return contents
    }

    @Test("un message gardé se liste, s'ouvre et rend ses fichiers, sur un autre appareil du compte")
    func roundTrip() async throws {
        let gateway = FakeKeptGateway()
        let photo = Data((0..<3_000).map { UInt8(truncatingIfNeeded: $0 * 7) }), voice = Data((0..<900).map { UInt8(truncatingIfNeeded: $0 * 3) })
        let message = KeptSample.message(pieces: [KeptSample.piece("a.jpg"), KeptSample.piece("b.m4a")])
        #expect(try await folder(gateway).keep(KeptSample.draft(message, files: [photo, voice])) { nil } == .kept(id: "k0"))

        let other = try await folder(gateway)
        let page = try await other.page(preferredLanguages: ["en"])
        #expect(page.nextCursor == nil)
        #expect(page.entries.map(\.summary) == [.message(author: "Awa", sentAt: message.sentAt, messageType: "text", excerpt: "Hello", pieceCount: 2)])
        let contents = try await opened(page.entries[0], other)
        #expect(contents.message.text == message.text)
        #expect(try await bytes(contents.message.pieces[0], contents, other) == photo)
        #expect(try await bytes(contents.message.pieces[1], contents, other) == voice)
    }

    @Test("la passerelle dit ce qu'elle sait garder, sans Kernel comme après sa destruction", arguments: ["NONE", "ACTIVE", "DESTROYED"])
    func capability(state: String) throws {
        func status(_ json: String) throws -> KernelStatus { try JSONDecoder().decode(KernelStatus.self, from: Data(json.utf8)) }
        let served = try status(#"{"state":"\#(state)","supportedFolders":["KEPT","NEXT"]}"#)
        #expect(served.keepsMessages)
        #expect(served.keptFolder == nil)
        #expect(try status(#"{"state":"\#(state)"}"#).keepsMessages == false)
    }

    /// Des aiguilles longues : deux ou trois lettres se trouvent par hasard dans 90 Ko de chiffré. Chacune est d'abord
    /// cherchée dans le clair, sinon le témoin ne prouverait rien ; et le chiffré se lit décodé, un clair en base64 fuit autant.
    @Test("rien de clair n'atteint la passerelle")
    func blind() async throws {
        let gateway = FakeKeptGateway()
        let file = Data("CONTENU-DU-FICHIER-SECRET".utf8)
        let message = KeptSample.message("TEXTE-DU-MESSAGE-SECRET", pieces: [KeptSample.piece("NOM-DU-FICHIER-SECRET.txt")])
        let draft = try KeptSample.draft(message, files: [file])
        _ = try await folder(gateway).keep(draft) { nil }
        let deposit = try #require(await gateway.deposits.first)
        var sent = await gateway.parts.values.reduce(Data(), +)
        for field in [deposit.encryptedManifest, deposit.wrappedDek, await gateway.folderKey ?? ""] {
            sent += Data(field.utf8) + (try #require(Data(base64URLKernel: field)))
        }
        for word in ["TEXTE-DU-MESSAGE-SECRET", "NOM-DU-FICHIER-SECRET", "65f0c0c0c0c0c0c0c0c0c0c0", "displayName"] {
            #expect(draft.manifestJSON.range(of: Data(word.utf8)) != nil)
            #expect(sent.range(of: Data(word.utf8)) == nil)
        }
        #expect(sent.range(of: file) == nil)
        #expect(deposit.cipherSize == KernelCrypto.cipherSize(plainSize: 65_536))
    }

    @Test("un envoi coupé se rejoue avec le même brouillon, sans doublon")
    func retry() async throws {
        let gateway = FakeKeptGateway()
        let folder = try await folder(gateway)
        let draft = try KeptSample.draft(KeptSample.message(pieces: [KeptSample.piece("a")]), files: [Data([4, 5])])
        await gateway.failUploads(1)
        await #expect(throws: FakeKeptGateway.Cut.self) { try await folder.keep(draft) { nil } }
        await gateway.loseCommitAnswer()
        await #expect(throws: FakeKeptGateway.Cut.self) { try await folder.keep(draft) { nil } }
        #expect(try await folder.keep(draft) { nil } == .kept(id: "k0"))
        let entry = try #require(try await folder.page(preferredLanguages: []).entries.first)
        let contents = try await opened(entry, folder)
        #expect(try await bytes(contents.message.pieces[0], contents, folder) == Data([4, 5]))
    }

    @Test("un message supprimé pendant l'envoi n'est pas gardé et son dépôt est retiré")
    func refusedAtTheEnd() async throws {
        let gateway = FakeKeptGateway()
        #expect(try await folder(gateway).keep(KeptSample.draft()) { .gone } == .refused(.gone))
        #expect(await gateway.rows.isEmpty)
        #expect(await gateway.committed.isEmpty)
    }

    @Test("sortir du Kernel pendant l'envoi ne valide rien")
    func left() async throws {
        let gateway = FakeKeptGateway()
        let folder = try await folder(gateway, isInside: { await gateway.parts.isEmpty })
        await #expect(throws: KernelKeptFolder.Left.self) { try await folder.keep(KeptSample.draft()) { nil } }
        #expect(await gateway.committed.isEmpty)
    }

    @Test("la liste va au bout, une ligne altérée se montre et n'emporte pas les autres")
    func listing() async throws {
        let gateway = FakeKeptGateway(pageSize: 2)
        let folder = try await folder(gateway)
        for rank in 0..<5 { _ = try await folder.keep(KeptSample.draft(KeptSample.message("n\(rank)"))) { nil } }
        await gateway.serve { row in
            row.id == "k3" ? KernelKeptRow(id: row.id, clientItemId: row.clientItemId, partCount: row.partCount, encryptedManifest: row.encryptedManifest,
                                           wrappedDek: String(repeating: "A", count: 80), createdAt: row.createdAt) : row
        }
        var entries: [KernelKeptEntry] = [], cursor: String?
        repeat {
            let page = try await folder.page(after: cursor, preferredLanguages: ["fr"])
            entries += page.entries
            cursor = page.nextCursor
        } while cursor != nil
        #expect(entries.map(\.id) == ["k4", "k3", "k2", "k1", "k0"])
        #expect(entries.map { $0.summary == .unreadable } == [false, true, false, false, false])
    }

    @Test("un élément servi à la place d'un autre est illisible")
    func swapped() async throws {
        let gateway = FakeKeptGateway()
        let folder = try await folder(gateway)
        for rank in 0..<2 { _ = try await folder.keep(KeptSample.draft(KeptSample.message("n\(rank)"))) { nil } }
        let entry = try #require(try await folder.page(preferredLanguages: []).entries.first)
        let other = try #require(await gateway.rows.first)
        await gateway.serve { _ in
            KernelKeptRow(id: entry.id, clientItemId: other.clientItemId, partCount: other.partCount, encryptedManifest: other.encryptedManifest,
                          wrappedDek: other.wrappedDek, createdAt: other.createdAt)
        }
        guard case .unreadable = try await folder.open(entry) else { Issue.record("ouvert"); return }
    }

    @Test("une pièce ne télécharge que les parts qui la portent")
    func partial() async throws {
        let gateway = FakeKeptGateway()
        let folder = try await folder(gateway)
        let part = KernelCrypto.segmentsPerPart * KernelCrypto.segmentSize
        let files = [Data(repeating: 1, count: part - 3), Data((2..<12).map { UInt8($0) }), Data(repeating: 9, count: 5)]
        _ = try await folder.keep(KeptSample.draft(KeptSample.message(pieces: ["v", "x", "z"].map { KeptSample.piece($0) }), files: files)) { nil }
        let entry = try #require(try await folder.page(preferredLanguages: []).entries.first)
        let contents = try await opened(entry, folder)
        #expect(try await bytes(contents.message.pieces[2], contents, folder) == files[2])
        #expect(await gateway.downloads == [1])
        await gateway.forgetDownloads()
        #expect(try await bytes(contents.message.pieces[1], contents, folder) == files[1])
        #expect(await gateway.downloads == [0, 1])
    }

    @Test("supprimer réussit aussi pour un élément déjà absent")
    func delete() async throws {
        let gateway = FakeKeptGateway()
        let folder = try await folder(gateway)
        _ = try await folder.keep(KeptSample.draft()) { nil }
        let entry = try #require(try await folder.page(preferredLanguages: []).entries.first)
        try await folder.delete(entry)
        try await folder.delete(entry)
        #expect(await gateway.rows.isEmpty)
    }

    @Test("la clé du dossier s'ouvre depuis l'accord ; une ancienne passerelle, un dossier vide ou une clé altérée n'en donnent pas")
    func grant() throws {
        let key = KernelCrypto.randomKey()
        let wrapped = try KernelCrypto.wrapCategoryKey(key, with: masterKey, category: KernelKept.folder)
        func opened(_ folders: String) throws -> SymmetricKey? {
            let json = "{\"sessionToken\":\"s\",\"expiresAt\":0,\"epoch\":1\(folders)}"
            return KernelKeptFolder.key(in: try JSONDecoder().decode(KernelSessionGrant.self, from: Data(json.utf8)), masterKey: masterKey)
        }
        #expect(try opened(",\"folders\":[{\"folder\":\"NEXT\"},{\"folder\":\"KEPT\",\"wrappedKey\":\"\(wrapped)\"}]") == key)
        #expect(try opened("") == nil)
        #expect(try opened(",\"folders\":[]") == nil)
        #expect(try opened(",\"folders\":[{\"folder\":\"KEPT\",\"wrappedKey\":\"\(String(wrapped.reversed()))\"}]") == nil)
    }
}
