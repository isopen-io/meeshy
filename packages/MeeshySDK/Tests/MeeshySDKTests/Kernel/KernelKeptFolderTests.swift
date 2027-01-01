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

    private var failingDeletes = 0
    private var refusingDeletes = 0
    private var refusal = KernelServiceError.sessionRequired
    private var unansweredDeletes = 0
    private var repeatedCursor: String?
    private var onUpload: @Sendable () async -> Void = {}
    private var onCommit: @Sendable () async -> Void = {}
    private(set) var uploading = 0
    private(set) var mostUploadsAtOnce = 0

    /// Le retrait n'atteint pas la passerelle.
    func failDeletes(_ count: Int) { failingDeletes = count }
    /// La passerelle répond `error` au retrait, sans l'exécuter.
    func refuseDeletes(_ count: Int, with error: KernelServiceError = .sessionRequired) {
        refusingDeletes = count
        refusal = error
    }
    /// Le retrait est fait, sa réponse se perd.
    func loseDeleteAnswers(_ count: Int) { unansweredDeletes = count }
    /// La passerelle s'arrête à mi-chemin : les parts sont effacées, la ligne reste.
    func dropParts() { parts = [:] }
    func dropPart(_ index: Int) { parts = parts.filter { !$0.key.hasSuffix("/\(index)") } }
    func repeatCursor(_ cursor: String) { repeatedCursor = cursor }
    func whenUploading(_ hook: @escaping @Sendable () async -> Void) { onUpload = hook }
    func whenCommitting(_ hook: @escaping @Sendable () async -> Void) { onCommit = hook }
    func status() throws -> KernelStatus {
        let folders = folderKey == nil ? "" : ",\"folders\":[{\"folder\":\"KEPT\",\"ready\":true,\"itemCount\":\(committed.count)}]"
        return try JSONDecoder().decode(KernelStatus.self, from: Data("{\"state\":\"ACTIVE\"\(folders)}".utf8))
    }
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
        return KernelKeptRows(items: all.dropFirst(from).prefix(pageSize).map(served), nextCursor: next < all.count ? repeatedCursor ?? String(next) : nil)
    }

    func keptItem(id: String, session: String) throws -> KernelKeptRow {
        guard let row = rows.first(where: { $0.id == id }) else { throw KernelServiceError.itemNotFound }
        return served(row)
    }

    func uploadPart(itemId: String, index: Int, bytes: Data, session: String) async throws {
        uploading += 1
        mostUploadsAtOnce = max(mostUploadsAtOnce, uploading)
        defer { uploading -= 1 }
        await onUpload()
        try Task.checkCancellation()
        if failingUploads > 0 { failingUploads -= 1; throw Cut() }
        parts["\(itemId)/\(index)"] = bytes
    }

    func commitItem(itemId: String, session: String) async throws {
        committed.insert(itemId)
        await onCommit()
        try Task.checkCancellation()
        if losesCommitAnswer { losesCommitAnswer = false; throw Cut() }
    }

    func downloadPart(itemId: String, index: Int, session: String) throws -> Data {
        downloads.append(index)
        guard let part = parts["\(itemId)/\(index)"] else { throw Cut() }
        return part
    }

    func deleteItem(itemId: String, session: String) throws {
        try Task.checkCancellation()
        if refusingDeletes > 0 { refusingDeletes -= 1; throw refusal }
        if failingDeletes > 0 { failingDeletes -= 1; throw Cut() }
        guard rows.contains(where: { $0.id == itemId }) else { throw KernelServiceError.itemNotFound }
        rows.removeAll { $0.id == itemId }
        committed.remove(itemId)
        if unansweredDeletes > 0 { unansweredDeletes -= 1; throw Cut() }
    }
}

/// Une porte que le témoin ouvre quand il veut.
private actor Gate {
    private var isOpen = false
    private var waiting: [CheckedContinuation<Void, Never>] = []
    private(set) var arrivals = 0

    func pass() async {
        arrivals += 1
        if !isOpen { await withCheckedContinuation { waiting.append($0) } }
    }

    func open() {
        isOpen = true
        waiting.forEach { $0.resume() }
        waiting = []
    }

    func reached() async { while arrivals == 0 { await Task.yield() } }
}

private actor Sink {
    var data = Data()
    func write(_ chunk: Data) { data.append(chunk) }
}

struct KernelKeptFolderTests {
    private let masterKey = KernelCrypto.randomKey()

    private func folder(_ gateway: FakeKeptGateway, account: String = "me",
                        isInside: @escaping @Sendable () async -> Bool = { true }) async throws -> KernelKeptFolder {
        KernelKeptFolder(account: account, key: try await KernelKeptFolder.ensureKey(masterKey: masterKey, session: "s", service: gateway, isInside: { true }),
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
        #expect(page.entries.map(\.summary) == [.message(author: "Awa", sentAt: message.sentAt, messageType: "text", excerpt: "Hello", pieceCount: 2, conversationId: "c1", conversationTitle: nil)])
        let contents = try await opened(page.entries[0], other)
        #expect(contents.message.text == message.text)
        #expect(try await bytes(contents.message.pieces[0], contents, other) == photo)
        #expect(try await bytes(contents.message.pieces[1], contents, other) == voice)
    }

    @Test("une ligne porte tout ce qu'une recherche lit : le texte entier dans la langue du lecteur, les fichiers, le lieu, le sondage")
    func searchText() async throws {
        let gateway = FakeKeptGateway()
        let folder = try await folder(gateway)
        let end = String(repeating: "mot ", count: 100) + "dernier"
        var message = KeptSample.message(pieces: [KeptSample.piece("billet.pdf")])
        message.text = KernelKeptText(content: "origine", language: "fr", translations: [KernelKeptTranslation(language: "en", text: end)])
        message.pieces[0].transcript = KernelKeptCaption(text: "ce que dit la voix", language: "fr")
        message.place = KernelKeptPlace(latitude: 1, longitude: 2, name: "La gare")
        message.poll = KernelKeptPoll(question: "On part ?", options: [.init(text: "Demain", mine: true)])
        _ = try await folder.keep(KeptSample.draft(message, files: [Data([1])])) { nil }

        let entry = try #require(try await folder.page(preferredLanguages: ["en"]).entries.first)
        let text = try #require(entry.searchText)
        for expected in ["dernier", "billet.pdf", "ce que dit la voix", "La gare", "On part ?", "Demain"] {
            #expect(text.contains(expected), "\(expected)")
        }
        #expect(!text.contains("origine"))
    }

    @Test("un signet se garde, se liste, s'ouvre et se retire comme un message, et son lien n'atteint pas la passerelle")
    func link() async throws {
        let gateway = FakeKeptGateway()
        let folder = try await folder(gateway)
        let link = KernelKeptLink(.post(id: "LIEN-DE-LA-PUBLICATION", type: "GENRE-DE-LA-PUBLICATION"), keptAt: "2026-12-23T10:00:00.000Z")
        guard case .ready(let draft) = KernelKeptDraft.compose(link, account: "me") else { Issue.record("refusé"); return }
        #expect(try await folder.keep(draft) { nil } == .kept(id: "k0"))

        let sent = try #require(await gateway.deposits.first)
        for sealed in [sent.encryptedManifest, sent.wrappedDek] {
            let bytes = try #require(Data(base64URLKernel: sealed))
            #expect(bytes.range(of: Data("DE-LA-PUBLICATION".utf8)) == nil)
        }
        let entry = try #require(try await folder.page(preferredLanguages: ["fr"]).entries.first)
        #expect(entry.summary == .link(link))
        guard case .link(link) = try await folder.open(entry) else { Issue.record("illisible"); return }
        try await folder.delete(entry)
        #expect(await gateway.rows.isEmpty)
    }

    @Test("la passerelle dit ce qu'elle sait garder, sans Kernel comme après sa destruction", arguments: ["NONE", "ACTIVE", "DESTROYED"])
    func capability(state: String) throws {
        func status(_ json: String) throws -> KernelStatus { try JSONDecoder().decode(KernelStatus.self, from: Data(json.utf8)) }
        let served = try status(#"{"state":"\#(state)","supportedFolders":["KEPT","NEXT"]}"#)
        #expect(served.keepsMessages)
        #expect(served.keptFolder == nil)
        #expect(try status(#"{"state":"\#(state)"}"#).keepsMessages == false)
    }

    @Test("l'export ne s'ouvre que si la passerelle le dit (#26949)")
    func exportRight() throws {
        func allows(_ field: String) throws -> Bool {
            try JSONDecoder().decode(KernelStatus.self, from: Data(#"{"state":"ACTIVE"\#(field)}"#.utf8)).allowsExport
        }
        #expect(try allows(#","mayExport":true"#))
        #expect(try !allows(#","mayExport":false"#))
        #expect(try !allows(""), "une passerelle plus ancienne ne dit rien")
    }

    /// Des aiguilles longues : deux ou trois lettres se trouvent par hasard dans 90 Ko de chiffré. Chacune est d'abord
    /// cherchée dans le clair, sinon le témoin ne prouverait rien ; et le chiffré se lit décodé, un clair en base64 fuit autant.
    @Test("rien de clair n'atteint la passerelle")
    func blind() async throws {
        let gateway = FakeKeptGateway()
        let file = Data("CONTENU-DU-FICHIER-SECRET".utf8)
        let message = KeptSample.message("TEXTE-DU-MESSAGE-SECRET", pieces: [KeptSample.piece("NOM-DU-FICHIER-SECRET.txt")],
                                         conversation: "IDENTIFIANT-DE-LA-CONVERSATION", title: "TITRE-DE-LA-CONVERSATION")
        let draft = try KeptSample.draft(message, files: [file])
        let clear = try #require(draft.body?.manifestJSON)
        _ = try await folder(gateway).keep(draft) { nil }
        let deposit = try #require(await gateway.deposits.first)
        var sent = await gateway.parts.values.reduce(Data(), +)
        for field in [deposit.encryptedManifest, deposit.wrappedDek, await gateway.folderKey ?? ""] {
            sent += Data(field.utf8) + (try #require(Data(base64URLKernel: field)))
        }
        for word in ["TEXTE-DU-MESSAGE-SECRET", "NOM-DU-FICHIER-SECRET", "65f0c0c0c0c0c0c0c0c0c0c0", "displayName",
                     "IDENTIFIANT-DE-LA-CONVERSATION", "TITRE-DE-LA-CONVERSATION"] {
            #expect(clear.range(of: Data(word.utf8)) != nil)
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

    @Test("chaque ligne lisible dit son objet et sa marque ; un octet douteux ôte l'objet, jamais la ligne")
    func objects() async throws {
        let gateway = FakeKeptGateway()
        let folder = try await folder(gateway)
        let draft = try KeptSample.draft()
        guard case .ready(let link) = KernelKeptDraft.compose(KernelKeptLink(.post(id: "p1", type: "REEL"), keptAt: "2026-12-25T10:00:00.000Z"), account: "me") else {
            Issue.record("refusé")
            return
        }
        let itemKey = try #require(draft.body).itemKey, json = try #require(draft.body).manifestJSON
        _ = try await folder.keep(draft) { nil }
        _ = try await folder.keep(link) { nil }
        let entries = try await folder.page(preferredLanguages: []).entries
        let listed = try #require(entries.last?.object).version, kept = try #require(draft.object).version
        #expect(listed.isSame(as: kept))
        #expect(entries.map(\.object) == [link.object, draft.object])
        #expect(entries.map { $0.object?.mark } == [.held, .held])

        let doubtful = try KernelCrypto.sealManifestJSON(json.dropLast() + Data(#","plus":""#.utf8) + [0xFF] + Data(#""}"#.utf8), dek: itemKey)
        await gateway.serve { row in
            KernelKeptRow(id: row.id, clientItemId: row.clientItemId, partCount: row.partCount, encryptedManifest: row.id == "k0" ? doubtful : "AAAA",
                          wrappedDek: row.wrappedDek, createdAt: row.createdAt)
        }
        let after = try await folder.page(preferredLanguages: []).entries
        #expect(after.allSatisfy { $0.object == nil })
        #expect(after.map(\.summary) == [.unreadable, entries[1].summary])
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

    @Test("un brouillon ne se garde que pour le compte qui l'a préparé")
    func anotherAccount() async throws {
        let mine = FakeKeptGateway(), theirs = FakeKeptGateway()
        let draft = try KeptSample.draft()
        await mine.failUploads(1)
        await #expect(throws: FakeKeptGateway.Cut.self) { try await folder(mine).keep(draft) { nil } }
        #expect(draft.body != nil)

        #expect(try await folder(theirs, account: "other").keep(draft) { nil } == .refused(.gone))
        #expect(await theirs.deposits.isEmpty)
        #expect(draft.body == nil)
    }

    @Test("une reprise après une validation sans réponse relit le portillon")
    func recheckedOnResume() async throws {
        let gateway = FakeKeptGateway()
        let folder = try await folder(gateway)
        let draft = try KeptSample.draft()
        await gateway.loseCommitAnswer()
        await #expect(throws: FakeKeptGateway.Cut.self) { try await folder.keep(draft) { nil } }
        #expect(await gateway.committed.count == 1)

        await gateway.failDeletes(1)
        await #expect(throws: FakeKeptGateway.Cut.self) { try await folder.keep(draft) { .protected } }
        #expect(try await folder.keep(draft) { .protected } == .refused(.protected))
        #expect(await gateway.rows.isEmpty)
    }

    @Test("un dossier né sur un autre appareil se retrouve ; sans dossier, aucune clé ne se crée")
    func existingKey() async throws {
        let gateway = FakeKeptGateway()
        #expect(try await KernelKeptFolder.existingKey(masterKey: masterKey, session: "s", service: gateway) { true } == nil)
        #expect(await gateway.folderKey == nil)

        let key = try await KernelKeptFolder.ensureKey(masterKey: masterKey, session: "s", service: gateway) { true }
        #expect(try await KernelKeptFolder.existingKey(masterKey: masterKey, session: "s", service: gateway) { true } == key)
    }

    @Test("une clé rendue après la sortie du Kernel ne sort pas")
    func keyAfterLeaving() async throws {
        let gateway = FakeKeptGateway()
        await #expect(throws: KernelKeptFolder.Left.self) {
            _ = try await KernelKeptFolder.ensureKey(masterKey: masterKey, session: "s", service: gateway) { false }
        }
    }

    @Test("un curseur répété se signale au lieu de terminer la liste")
    func repeatedCursor() async throws {
        let gateway = FakeKeptGateway(pageSize: 1)
        let folder = try await folder(gateway)
        for _ in 0..<3 { _ = try await folder.keep(KeptSample.draft()) { nil } }
        await gateway.repeatCursor("1")
        await #expect(throws: KernelKeptFolder.CursorRepeated.self) { _ = try await folder.page(after: "1", preferredLanguages: []) }
    }

    @Test("un brouillon gardé, refusé ou coupé par la sortie quitte la mémoire")
    func forgotten() async throws {
        let gateway = FakeKeptGateway()
        let inside = try await folder(gateway)
        let kept = try KeptSample.draft(), refused = try KeptSample.draft(), cut = try KeptSample.draft()
        _ = try await inside.keep(kept) { nil }
        _ = try await inside.keep(refused) { .gone }
        let left = try await folder(gateway, isInside: { false })
        await #expect(throws: KernelKeptFolder.Left.self) { try await left.keep(cut) { nil } }
        #expect([kept, refused, cut].allSatisfy { $0.body == nil })
        #expect(try await inside.keep(kept) { nil } == .kept(id: "k0"))
    }

    @Test("annuler l'envoi retire le dépôt, et le même brouillon peut repartir")
    func cancelledWhileSending() async throws {
        let gateway = FakeKeptGateway(), gate = Gate()
        let folder = try await folder(gateway)
        let draft = try KeptSample.draft()
        await gateway.whenUploading { await gate.pass() }
        let keeping = Task { try await folder.keep(draft) { nil } }
        await gate.reached()
        keeping.cancel()
        await gate.open()
        await #expect(throws: CancellationError.self) { try await keeping.value }
        #expect(await gateway.rows.isEmpty)
        guard case .kept = try await folder.keep(draft, recheck: { nil }) else { Issue.record("pas gardé"); return }
    }

    @Test("annuler pendant la relecture du portillon ne valide rien ; pendant la validation, le message est gardé et se dit gardé")
    func cancelledAroundCommit() async throws {
        let early = FakeKeptGateway(), late = FakeKeptGateway(), atGate = Gate(), atCommit = Gate()
        let first = try await folder(early), second = try await folder(late)
        let checking = Task { try await first.keep(KeptSample.draft()) { await atGate.pass(); return nil } }
        await atGate.reached()
        checking.cancel()
        await atGate.open()
        await #expect(throws: CancellationError.self) { try await checking.value }
        #expect(await early.committed.isEmpty)
        #expect(await early.rows.isEmpty)

        await late.whenCommitting { await atCommit.pass() }
        let committing = Task { try await second.keep(KeptSample.draft()) { nil } }
        await atCommit.reached()
        committing.cancel()
        await atCommit.open()
        #expect(try await committing.value == .kept(id: "k0"))
    }

    @Test("renoncer retire le dépôt d'un envoi échoué comme d'un envoi en cours")
    func abandoned() async throws {
        let gateway = FakeKeptGateway(), gate = Gate()
        let folder = try await folder(gateway)
        let failed = try KeptSample.draft(), running = try KeptSample.draft()
        await gateway.failUploads(1)
        await #expect(throws: FakeKeptGateway.Cut.self) { try await folder.keep(failed) { nil } }
        await folder.abandon(failed)
        #expect(await gateway.rows.isEmpty)
        #expect(try await folder.keep(failed) { nil } == .abandoned)

        await gateway.whenUploading { await gate.pass() }
        let keeping = Task { try await folder.keep(running) { nil } }
        await gate.reached()
        running.discard()
        await gate.open()
        #expect(try await keeping.value == .abandoned)
        #expect(await gateway.rows.isEmpty)
        #expect(await gateway.committed.isEmpty)
    }

    @Test("renoncer pendant la validation retire le message, ou le dit gardé s'il reste", arguments: [false, true])
    func abandonedWhileCommitting(staysThere: Bool) async throws {
        let gateway = FakeKeptGateway()
        let folder = try await folder(gateway)
        let draft = try KeptSample.draft()
        await gateway.whenCommitting { draft.discard() }
        if staysThere { await gateway.refuseDeletes(1) }
        #expect(try await folder.keep(draft) { nil } == (staysThere ? .kept(id: "k0") : .abandoned))
        #expect(await gateway.rows.count == (staysThere ? 1 : 0))
    }

    @Test("deux gardes du même brouillon n'en font qu'une")
    func oneAtATime() async throws {
        let gateway = FakeKeptGateway()
        let folder = try await folder(gateway)
        let draft = try KeptSample.draft()
        await gateway.whenUploading { for _ in 0..<50 { await Task.yield() } }
        async let first = folder.keep(draft) { nil }
        async let second = folder.keep(draft) { nil }
        #expect(try await [first, second] == [.kept(id: "k0"), .kept(id: "k0")])
        #expect(await gateway.mostUploadsAtOnce == 1)
        #expect(await gateway.deposits.count == 1)
    }

    @Test("deux éléments échangés sous leurs propres identifiants sont illisibles")
    func swappedUnderTheirIds() async throws {
        let gateway = FakeKeptGateway()
        let folder = try await folder(gateway)
        for rank in 0..<2 { _ = try await folder.keep(KeptSample.draft(KeptSample.message("n\(rank)"))) { nil } }
        let entry = try #require(try await folder.page(preferredLanguages: []).entries.first)
        let other = try #require(await gateway.rows.first)
        await gateway.serve { row in
            KernelKeptRow(id: row.id, clientItemId: row.clientItemId, partCount: row.partCount, encryptedManifest: other.encryptedManifest,
                          wrappedDek: other.wrappedDek, createdAt: row.createdAt)
        }
        guard case .unreadable = try await folder.open(entry) else { Issue.record("ouvert"); return }
    }

    @Test("renoncer à la reprise d'un message déjà validé le dit gardé s'il reste")
    func abandonedOnResume() async throws {
        let gateway = FakeKeptGateway()
        let folder = try await folder(gateway)
        let draft = try KeptSample.draft()
        await gateway.loseCommitAnswer()
        await #expect(throws: FakeKeptGateway.Cut.self) { try await folder.keep(draft) { nil } }
        await gateway.refuseDeletes(1)
        #expect(try await folder.keep(draft) { draft.discard(); return nil } == .kept(id: "k0"))
        #expect(await gateway.rows.count == 1)
    }

    @Test("renoncer pendant une validation sans réponse se dit incertain tant que le retrait échoue")
    func abandonedWithoutAnswer() async throws {
        let gateway = FakeKeptGateway()
        let folder = try await folder(gateway)
        let draft = try KeptSample.draft()
        await gateway.loseCommitAnswer()
        await gateway.failDeletes(3)
        await gateway.whenCommitting { draft.discard() }

        #expect(try await folder.keep(draft) { nil } == .unconfirmed)
        #expect(await gateway.committed.count == 1)
        #expect(draft.body == nil)

        #expect(try await folder.keep(draft) { nil } == .unconfirmed)
        #expect(await folder.abandon(draft) == .unconfirmed)
        #expect(await folder.abandon(draft) == .abandoned)
        #expect(try await folder.keep(draft) { nil } == .abandoned)
        #expect(await gateway.rows.isEmpty)
    }

    @Test("un retrait sans réponse ne se dit jamais gardé, qu'il ait eu lieu ou non", arguments: [false, true])
    func withdrawalWithoutAnswer(isDone: Bool) async throws {
        let gateway = FakeKeptGateway()
        let folder = try await folder(gateway)
        let draft = try KeptSample.draft()
        await gateway.whenCommitting { draft.discard() }
        if isDone { await gateway.loseDeleteAnswers(1) } else { await gateway.failDeletes(1) }

        #expect(try await folder.keep(draft) { nil } == .unconfirmed)
        #expect(await gateway.rows.count == (isDone ? 0 : 1))
        #expect(draft.mayBeKept)

        await gateway.refuseDeletes(1)
        #expect(await folder.abandon(draft) == .unconfirmed)
        #expect(await folder.abandon(draft) == .abandoned)
        #expect(!draft.mayBeKept)
    }

    @Test("un retrait sans réponse à la reprise se dit incertain")
    func resumedWithdrawalWithoutAnswer() async throws {
        let gateway = FakeKeptGateway()
        let folder = try await folder(gateway)
        let draft = try KeptSample.draft()
        await gateway.loseCommitAnswer()
        await #expect(throws: FakeKeptGateway.Cut.self) { try await folder.keep(draft) { nil } }
        await gateway.loseDeleteAnswers(1)
        #expect(try await folder.keep(draft) { draft.discard(); return nil } == .unconfirmed)
        #expect(await gateway.rows.isEmpty)
    }

    @Test("un nouvel essai après un retrait resté à mi-chemin garde un message entier")
    func keptAfterHalfWithdrawal() async throws {
        let gateway = FakeKeptGateway()
        let folder = try await folder(gateway)
        let draft = try KeptSample.draft()
        await gateway.loseCommitAnswer()
        await #expect(throws: FakeKeptGateway.Cut.self) { try await folder.keep(draft) { nil } }
        await gateway.failDeletes(1)
        await #expect(throws: FakeKeptGateway.Cut.self) { try await folder.keep(draft) { .protected } }
        await gateway.dropParts()

        guard case .kept = try await folder.keep(draft, recheck: { nil }) else { Issue.record("non gardé"); return }
        #expect(await gateway.rows.count == 1)
        #expect(await !gateway.parts.isEmpty)
    }

    @Test("un refus dont le retrait a réussi n'est plus incertain")
    func refusedIsForgotten() async throws {
        let gateway = FakeKeptGateway()
        let folder = try await folder(gateway)
        let draft = try KeptSample.draft()
        await gateway.loseCommitAnswer()
        await #expect(throws: FakeKeptGateway.Cut.self) { try await folder.keep(draft) { nil } }
        #expect(draft.mayBeKept)
        #expect(try await folder.keep(draft) { .protected } == .refused(.protected))
        #expect(!draft.mayBeKept)
        #expect(draft.discard() == .abandoned)
    }

    @Test("la validation d'un brouillon abandonné ne part pas")
    func noCommitOnceAbandoned() throws {
        let draft = try KeptSample.draft()
        draft.deposited("k0", isValidated: false)
        #expect(draft.discard() == .abandoned)
        #expect(!draft.commitSent())
        #expect(!draft.mayBeKept)
    }

    @Test("un dépôt neuf ne garde aucun doute de l'élément retiré")
    func freshAfterWithdrawal() throws {
        let draft = try KeptSample.draft()
        draft.deposited("k0", isValidated: false)
        #expect(draft.commitSent())
        draft.withdrawalUnanswered()
        draft.withdrawn()
        draft.deposited("k1", isValidated: false)
        #expect(!draft.mayBeKept)
        #expect(!draft.isWithdrawalUnsure)
    }

    @Test("seule une session refusée prouve que le message est resté", arguments: [
        (KernelServiceError.sessionRequired, KernelKeptOutcome.kept(id: "k0")), (.accountSessionExpired, .kept(id: "k0")),
        (.server(status: 500), .unconfirmed), (.unavailable, .unconfirmed),
    ])
    func whatARefusalProves(refusal: KernelServiceError, outcome: KernelKeptOutcome) async throws {
        let gateway = FakeKeptGateway()
        let folder = try await folder(gateway)
        let draft = try KeptSample.draft()
        await gateway.whenCommitting { draft.discard() }
        await gateway.refuseDeletes(1, with: refusal)
        #expect(try await folder.keep(draft) { nil } == outcome)
    }

    @Test("un élément dit validé et non retiré est peut-être gardé")
    func validatedMayBeKept() throws {
        let draft = try KeptSample.draft()
        draft.deposited("k0", isValidated: true)
        #expect(draft.mayBeKept)
    }

    @Test("jeter un brouillon dit ce qu'on sait de lui, sans réseau")
    func discardTells() async throws {
        let gateway = FakeKeptGateway()
        let folder = try await folder(gateway)
        let fresh = try KeptSample.draft(), unanswered = try KeptSample.draft(), kept = try KeptSample.draft()
        #expect(fresh.discard() == .abandoned)

        await gateway.loseCommitAnswer()
        await #expect(throws: FakeKeptGateway.Cut.self) { try await folder.keep(unanswered) { nil } }
        #expect(unanswered.mayBeKept)
        #expect(unanswered.discard() == .unconfirmed)
        #expect(unanswered.mayBeKept)
        #expect(await folder.abandon(unanswered) == .abandoned)
        #expect(unanswered.discard() == .abandoned)

        #expect(try await folder.keep(kept) { nil } == kept.discard())
    }

    /// Un message commencé avec le code ne se dépose plus jamais : sa ligne sur la passerelle porte déjà l'autre enveloppe.
    @Test func aDraftSentWithTheCode_saysSo_evenCut() async throws {
        let gateway = FakeKeptGateway(), draft = try KeptSample.draft()
        #expect(draft.provenance == .none)
        await gateway.failUploads(1)
        let folder = try await folder(gateway)
        await #expect(throws: (any Error).self) { try await folder.keep(draft) { nil } }
        #expect(draft.provenance == .session)
    }

    @Test func dueWithdrawals_leaveOnlyTheOnesTheGatewayStillHolds() async throws {
        let gateway = FakeKeptGateway()
        let folder = try await folder(gateway)
        for rank in 0..<2 { _ = try await folder.keep(KeptSample.draft(KeptSample.message("n\(rank)"))) { nil } }
        await gateway.failDeletes(1)
        #expect(await folder.withdraw(due: ["k0", "k1", "parti"]) == ["k1", "parti"])
    }

    // MARK: Reconnaître (#26486)

    private func isCopy(_ kept: KernelKeptMessage, _ files: [Data] = [], of draft: KernelKeptDraft,
                        after change: (FakeKeptGateway) async -> Void = { _ in }) async throws -> Bool {
        let gateway = FakeKeptGateway(), folder = try await folder(gateway)
        _ = try await folder.keep(KeptSample.draft(kept, files: files)) { nil }
        let entry = try #require(try await folder.page(preferredLanguages: []).entries.first)
        await change(gateway)
        return await folder.isCopy(entry, of: draft)
    }

    @Test("la même garde, à un autre instant, est une copie")
    func sameContents() async throws {
        let photo = Data((0..<3_000).map { UInt8(truncatingIfNeeded: $0 * 7) })
        let message = KeptSample.message(pieces: [KeptSample.piece("a.jpg")])
        var later = message
        later.keptAt = "2026-12-25T10:00:00.000Z"
        #expect(try await isCopy(message, [photo], of: KeptSample.draft(later, files: [photo])))
    }

    @Test("une pièce de même taille et d'autres octets, un autre nom d'auteur ou une autre traduction : pas une copie")
    func forgedContents() async throws {
        let photo = Data(repeating: 1, count: 3_000)
        var forged = photo
        forged[2_999] = 2
        let message = KeptSample.message(pieces: [KeptSample.piece("a.jpg")])
        let draft = try KeptSample.draft(message, files: [photo])
        #expect(try await !isCopy(message, [forged], of: draft))

        var renamed = message
        renamed.author = KernelKeptAuthor(displayName: "Bintou", userId: message.author.userId)
        #expect(try await !isCopy(renamed, [photo], of: draft))

        var translated = message
        translated.text = KernelKeptText(content: "Bonjour", language: "fr", translations: [.init(language: "en", text: "Goodbye")])
        #expect(try await !isCopy(translated, [photo], of: draft))
    }

    /// Elle ne change ni le corps, ni les octets, ni le nombre de parts : la pièce, elle, ne s'ouvrirait plus.
    @Test("une taille mensongère au manifeste, un champ ajouté : pas une copie")
    func forgedManifest() throws {
        let json = try #require(KeptSample.draft(KeptSample.message(pieces: [KeptSample.piece("a.jpg")]), files: [Data(repeating: 1, count: 3_000)]).body).manifestJSON
        func changed(_ old: String, _ new: String) throws -> Data {
            let text = String(decoding: json, as: UTF8.self)
            try #require(text.contains(old))
            return Data(text.replacing(old, with: new, maxReplacements: 1).utf8)
        }
        #expect(KernelKept.isSame(json, as: json))
        #expect(try !KernelKept.isSame(changed("\"plainSize\":65536", "\"plainSize\":65535"), as: json))
        #expect(try !KernelKept.isSame(changed("\"kind\":\"message\"", "\"kind\":\"message\",\"plus\":1"), as: json))
    }

    @Test("un contenu qui ne se relit pas, ou un brouillon jeté : pas une copie")
    func unreadContents() async throws {
        #expect(try await !isCopy(KeptSample.message(), of: KeptSample.draft()) { await $0.dropParts() })
        let discarded = try KeptSample.draft()
        discarded.discard()
        #expect(try await !isCopy(KeptSample.message(), of: discarded))
    }

    @Test("une ligne encore servie dont le contenu est parti, ou qui n'est plus là, ne tient lieu de rien")
    func emptiedLines() async throws {
        let gateway = FakeKeptGateway(), folder = try await folder(gateway)
        for rank in 0..<2 { _ = try await folder.keep(KeptSample.draft(KeptSample.message("n\(rank)"))) { nil } }
        let entries = try await folder.page(preferredLanguages: []).entries
        let deleted = try #require(entries.first), emptied = try #require(entries.last)
        #expect(await folder.stands(deleted))
        #expect(await folder.stands(emptied))
        try await folder.delete(deleted)
        #expect(await !folder.stands(deleted))
        await gateway.dropParts()
        #expect(await !folder.stands(emptied))
    }

    @Test("une ligne dont seule la fin est partie ne tient lieu de rien non plus")
    func shortenedLine() async throws {
        let gateway = FakeKeptGateway(), folder = try await folder(gateway)
        let long = Data(repeating: 4, count: KernelCrypto.segmentsPerPart * KernelCrypto.segmentSize + 10)
        _ = try await folder.keep(KeptSample.draft(KeptSample.message(pieces: [KeptSample.piece("a.mov")]), files: [long])) { nil }
        let entry = try #require(try await folder.page(preferredLanguages: []).entries.first)
        #expect(await folder.stands(entry))

        await gateway.dropPart(1)

        #expect(await !folder.stands(entry))
    }
}
