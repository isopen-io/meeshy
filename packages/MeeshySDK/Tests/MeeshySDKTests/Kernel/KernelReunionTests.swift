import CryptoKit
import Foundation
import Testing
@testable import MeeshySDK

/// La passerelle d'un dossier : ses lignes et leurs parts, rien d'autre.
private actor Shelf: KernelKeptServiceProviding {
    struct Unused: Error {}
    private(set) var rows: [KernelKeptRow] = []
    private(set) var downloads: [String] = []
    private(set) var deletions: [String] = []
    private var parts: [String: Data] = [:]
    private var onDownload: @Sendable (String) async throws -> Void = { _ in }
    private var onRow: @Sendable (String, KernelKeptRow) async throws -> KernelKeptRow = { $1 }
    private var onDelete: @Sendable (String) async throws -> Void = { _ in }
    private var onDeleted: @Sendable (String) async throws -> Void = { _ in }

    func put(_ row: KernelKeptRow, parts sealed: [Data]) {
        rows.append(row)
        for (index, part) in sealed.enumerated() { parts["\(row.id)/\(index)"] = part }
    }
    func whenDownloading(_ hook: @escaping @Sendable (String) async throws -> Void) { onDownload = hook }
    func whenServing(_ hook: @escaping @Sendable (String, KernelKeptRow) async throws -> KernelKeptRow) { onRow = hook }
    func whenDeleting(_ hook: @escaping @Sendable (String) async throws -> Void) { onDelete = hook }
    func onceDeleted(_ hook: @escaping @Sendable (String) async throws -> Void) { onDeleted = hook }
    func losePart(_ index: Int, of id: String) { parts["\(id)/\(index)"] = nil }
    func lose(_ id: String) { rows.removeAll { $0.id == id } }

    func keptItem(id: String, session: String) async throws -> KernelKeptRow {
        guard let row = rows.first(where: { $0.id == id }) else { throw KernelServiceError.itemNotFound }
        return try await onRow(id, row)
    }

    func downloadPart(itemId: String, index: Int, session: String) async throws -> Data {
        downloads.append(itemId)
        try await onDownload(itemId)
        guard let part = parts["\(itemId)/\(index)"] else { throw KernelServiceError.server(status: 404) }
        return part
    }

    func deleteItem(itemId: String, session: String) async throws {
        try await onDelete(itemId)
        guard rows.contains(where: { $0.id == itemId }) else { throw KernelServiceError.itemNotFound }
        deletions.append(itemId)
        lose(itemId)
        try await onDeleted(itemId)
    }

    func status() throws -> KernelStatus { throw Unused() }
    func ensureKeptFolder(wrappedKey: String, session: String) throws -> String { throw Unused() }
    func createKeptItem(_ item: KernelKeptDeposit, session: String) throws -> KernelKeptCreated { throw Unused() }
    func keptItems(cursor: String?, session: String) throws -> KernelKeptRows { throw Unused() }
    func uploadPart(itemId: String, index: Int, bytes: Data, session: String) throws { throw Unused() }
    func commitItem(itemId: String, session: String) throws { throw Unused() }
}

private actor Tally {
    private(set) var ids: [String] = []
    private(set) var count = 0
    func add(_ id: String) { ids.append(id) }
    func next() -> Int { count += 1; return count }
}

/// Un objet, une copie : les lignes d'un même objet se réunissent à l'ouverture, et rien ne se perd (#26487).
struct KernelReunionTests {
    private let folderKey = KernelCrypto.randomKey()
    private let photo = Data((0..<5_000).map { UInt8(truncatingIfNeeded: $0 * 7) })

    private enum Way { case withCode, withoutCode }

    /// L'`_id` d'une ligne : le plus petit est le plus ancien.
    private func id(_ rank: Int) -> String { String(format: "%024x", rank) }

    @discardableResult
    private func put(_ rank: Int, _ way: Way, manifest: Data, content: Data, on shelf: Shelf) async throws -> String {
        let dek = KernelCrypto.randomKey(), client = "client-\(rank)"
        let wrapped = switch way {
        case .withCode: try KernelCrypto.wrapItemKey(dek, categoryKey: folderKey, clientItemId: client)
        case .withoutCode: try KernelCrypto.wrapDepositedItemKey(dek, folderKey: folderKey, clientItemId: client)
        }
        let row = KernelKeptRow(id: id(rank), clientItemId: client, partCount: KernelCrypto.partCount(plainSize: content.count),
                                encryptedManifest: try KernelCrypto.sealManifestJSON(manifest, dek: dek), wrappedDek: wrapped,
                                createdAt: Date(timeIntervalSince1970: Double(rank)), origin: way == .withoutCode ? "deposit" : nil)
        await shelf.put(row, parts: try KernelCrypto.sealParts(content, dek: dek))
        return row.id
    }

    private func digest(_ content: Data) throws -> KernelObject {
        try #require(KernelObject.media(contentDigest: KernelObject.contentDigest(of: KernelDataSource(content))))
    }

    /// `claiming` : les octets que sa marque prétend, s'ils ne sont pas les siens.
    @discardableResult
    private func photo(_ rank: Int, _ way: Way, _ content: Data? = nil, name: String = "plage.jpg", marked: Bool = true, claiming: Data? = nil,
                       on shelf: Shelf) async throws -> String {
        let content = content ?? photo
        let manifest = KernelManifest(name: name, mimeType: "image/jpeg", plainSize: content.count, addedAt: Date(timeIntervalSince1970: Double(rank)),
                                      object: marked ? try digest(claiming ?? content) : nil)
        return try await put(rank, way, manifest: try JSONEncoder().encode(manifest), content: content, on: shelf)
    }

    @discardableResult
    private func message(_ rank: Int, _ way: Way, _ message: KernelKeptMessage = KeptSample.message(), files: [Data] = [], marked: Bool = true,
                         rewriting: (String) -> String = { $0 }, on shelf: Shelf) async throws -> String {
        var message = message
        message.keptAt = "2026-12-23T10:00:0\(rank).000Z"
        let body = try #require(KeptSample.draft(message, files: files).body)
        var json = try #require(try JSONSerialization.jsonObject(with: body.manifestJSON) as? [String: Any])
        if !marked { json["object"] = nil }
        let text = String(decoding: try JSONSerialization.data(withJSONObject: json), as: UTF8.self)
        return try await put(rank, way, manifest: Data(rewriting(text).utf8), content: try body.content.read(offset: 0, length: body.content.size), on: shelf)
    }

    private func reunion(_ folder: String, _ shelf: Shelf, meteredLimit: @escaping @concurrent @Sendable () async -> Int? = { nil },
                         isBusy: @escaping @concurrent @Sendable (String) async -> Bool = { _ in false },
                         mayLeave: @escaping @concurrent @Sendable (String, String) async -> Bool = { _, _ in true },
                         isInside: @escaping @concurrent @Sendable () async -> Bool = { true }) -> KernelReunion {
        KernelReunion(folder: folder, key: folderKey, depositKey: nil, session: "s", service: shelf,
                      watch: .init(isInside: isInside, isBusy: isBusy, mayLeave: mayLeave, meteredLimit: meteredLimit))
    }

    /// Une passe entière. Rend ce qui reste, du plus ancien au plus récent.
    @discardableResult
    private func meet(_ shelf: Shelf, in folder: String = "IMAGE", by given: KernelReunion? = nil) async -> [String] {
        let reunion = given ?? reunion(folder, shelf)
        await reunion.run(reunion.lines(of: await shelf.rows))
        return await shelf.rows.map(\.id).sorted()
    }

    // MARK: C6 — une seule ligne reste

    @Test("une photo ajoutée sans code, déjà gardée avec : la copie part, quel que soit son nom", arguments: [true, false])
    func aDepositYieldsToTheOriginal(isOriginalMarked: Bool) async throws {
        let shelf = Shelf()
        let original = try await photo(1, .withCode, name: "Mamie.jpg", marked: isOriginalMarked, on: shelf)
        try await photo(2, .withoutCode, on: shelf)
        #expect(await meet(shelf) == [original])
        #expect(await Set(shelf.downloads) == [id(1), id(2)])
    }

    @Test("ajoutée avec le code, elle reste, même plus récente que la copie sans code")
    func withCodeStays() async throws {
        let shelf = Shelf()
        try await photo(1, .withoutCode, on: shelf)
        let kept = try await photo(2, .withCode, on: shelf)
        #expect(await meet(shelf) == [kept])
    }

    @Test("trois copies sans code : la plus ancienne reste ; d'avant cette version, elle passe devant")
    func theOldestStays() async throws {
        let shelf = Shelf()
        let oldest = try await photo(1, .withoutCode, on: shelf)
        for rank in 2...3 { try await photo(rank, .withoutCode, on: shelf) }
        #expect(await meet(shelf) == [oldest])

        let older = Shelf()
        try await photo(1, .withoutCode, on: older)
        let unmarked = try await photo(2, .withoutCode, marked: false, on: older)
        #expect(await meet(older) == [unmarked])
    }

    @Test("un message et ses pièces, un signet : la copie sans code part")
    func messagesAndLinks() async throws {
        let shelf = Shelf(), sample = KeptSample.message(pieces: [KeptSample.piece("a.jpg"), KeptSample.piece("b.m4a")])
        let files = [photo, Data(repeating: 9, count: 700)]
        let original = try await message(1, .withCode, sample, files: files, on: shelf)
        try await message(2, .withoutCode, sample, files: files, on: shelf)
        #expect(await meet(shelf, in: KernelKept.folder) == [original])

        let links = Shelf()
        for rank in 1...2 {
            let link = KernelKeptLink(.post(id: "p1", type: rank == 1 ? "STORY" : "REEL"), keptAt: "2026-12-23T10:00:0\(rank).000Z")
            guard case .ready(let draft) = KernelKeptDraft.compose(link, account: "me"), let body = draft.body else { Issue.record("refusé"); return }
            try await put(rank, .withCode, manifest: body.manifestJSON, content: body.content.read(offset: 0, length: body.content.size), on: links)
        }
        #expect(await meet(links, in: KernelKept.folder) == [id(1)])
    }

    @Test("sans code des deux côtés, celle qui reste peut avoir moins")
    func lessIsAllowed() async throws {
        let shelf = Shelf()
        var plain = KeptSample.message()
        plain.text = KernelKeptText(content: "Bonjour", language: "fr", translations: [])
        let first = try await message(1, .withoutCode, plain, on: shelf)
        try await message(2, .withoutCode, on: shelf)
        #expect(await meet(shelf, in: KernelKept.folder) == [first])
    }

    // MARK: C7 — rien ne se perd

    @Test("la copie qui reste a perdu une part, ou celle qui part ne se lit pas : tout reste", arguments: [1, 2])
    func aMissingPart(of rank: Int) async throws {
        let shelf = Shelf(), long = Data(repeating: 4, count: KernelCrypto.segmentsPerPart * KernelCrypto.segmentSize + 10)
        try await photo(1, .withCode, long, on: shelf)
        try await photo(2, .withoutCode, long, on: shelf)
        await shelf.losePart(1, of: id(rank))
        #expect(await meet(shelf) == [id(1), id(2)])
        // Celle qui ne se lit pas sort de la liste : les autres se réunissent entre elles.
        try await photo(3, .withoutCode, long, on: shelf)
        #expect(await meet(shelf) == [id(1), id(2)])
    }

    @Test("une taille mensongère : aucune app n'ouvrirait celle qui reste, l'autre ne part pas")
    func aLyingSize() async throws {
        let shelf = Shelf()
        let lying = KernelManifest(name: "plage.jpg", mimeType: "image/jpeg", plainSize: photo.count + 1, object: try digest(photo))
        try await put(1, .withCode, manifest: JSONEncoder().encode(lying), content: photo, on: shelf)
        try await photo(2, .withoutCode, on: shelf)
        #expect(await meet(shelf) == [id(1), id(2)])
    }

    @Test("la passerelle sert deux fois la même ligne : elle n'est pas son propre doublon")
    func theSameRowTwice() async throws {
        let shelf = Shelf()
        try await photo(1, .withCode, on: shelf)
        try await photo(2, .withoutCode, on: shelf)
        let reunion = reunion("IMAGE", shelf), rows = await shelf.rows
        await reunion.run(reunion.lines(of: rows + rows))
        #expect(await shelf.deletions == [id(2)])
        await reunion.run(reunion.lines(of: [rows[0], rows[0]]))
        #expect(await shelf.rows.map(\.id) == [id(1)])
    }

    @Test("un faux qui prend la marque d'une vraie photo ne la fait jamais partir")
    func aForgedMark() async throws {
        let shelf = Shelf()
        var forged = photo
        forged[4_999] ^= 1
        try await photo(1, .withoutCode, forged, claiming: photo, on: shelf)
        let genuine = try await photo(2, .withoutCode, on: shelf)
        #expect(await meet(shelf) == [id(1), genuine])
        // Il sort de la liste, et la loi se rejoue : les deux vraies se réunissent.
        try await photo(3, .withoutCode, on: shelf)
        #expect(await meet(shelf) == [id(1), genuine])
    }

    @Test("un message dont une pièce a d'autres octets, ou une version modifiée depuis : tout reste")
    func otherBytes_otherVersion() async throws {
        let shelf = Shelf(), sample = KeptSample.message(pieces: [KeptSample.piece("a.jpg")])
        var forged = photo
        forged[0] ^= 1
        try await message(1, .withoutCode, sample, files: [forged], on: shelf)
        try await message(2, .withCode, sample, files: [photo], on: shelf)
        try await message(3, .withCode, KeptSample.message("Bonsoir", pieces: sample.pieces), files: [photo], on: shelf)
        #expect(await meet(shelf, in: KernelKept.folder) == [id(1), id(2), id(3)])
    }

    @Test("sans code des deux côtés, celle qui reste ne contredit ni n'ajoute rien")
    func aSurvivorWithoutCodeThatAdds() async throws {
        let named = Shelf()
        try await photo(1, .withoutCode, name: "autre.jpg", on: named)
        try await photo(2, .withoutCode, on: named)
        #expect(await meet(named) == [id(1), id(2)])
        // Ce qui ne pourra pas se réunir ne se télécharge pas, à cette ouverture ni aux suivantes.
        #expect(await named.downloads.isEmpty)

        let translated = Shelf()
        var plain = KeptSample.message()
        plain.text = KernelKeptText(content: "Bonjour", language: "fr", translations: [])
        try await message(1, .withoutCode, on: translated)
        try await message(2, .withoutCode, plain, on: translated)
        #expect(await meet(translated, in: KernelKept.folder) == [id(1), id(2)])
        plain.text = KernelKeptText(content: "Bonjour", language: "fr", translations: [.init(language: "es", text: "Hola")])
        let otherwise = Shelf()
        try await message(1, .withoutCode, plain, on: otherwise)
        try await message(2, .withoutCode, on: otherwise)
        #expect(await meet(otherwise, in: KernelKept.folder) == [id(1), id(2)])

        let unknown = Shelf()
        try await message(1, .withoutCode, rewriting: { $0.replacing("\"kind\":\"message\"", with: "\"kind\":\"message\",\"plus\":1") }, on: unknown)
        try await message(2, .withoutCode, on: unknown)
        #expect(await meet(unknown, in: KernelKept.folder) == [id(1), id(2)])
    }

    @Test("un vocal et sa piste traduite : sans code des deux côtés, une piste aux autres octets fait tout rester")
    func aForgedTranslatedTrack() async throws {
        let sample = KeptSample.message(pieces: [KeptSample.piece("vocal.m4a"),
                                                 KernelKeptPiece(role: KernelKeptPiece.translatedAudio, of: 0, mimeType: "audio/mp4", language: "en")])
        let track = Data(repeating: 5, count: 300)
        for (isForged, way) in [(false, Way.withoutCode), (true, .withoutCode), (true, .withCode)] {
            let shelf = Shelf()
            try await message(1, way, sample, files: [photo, isForged ? Data(repeating: 6, count: 300) : track], on: shelf)
            try await message(2, .withoutCode, sample, files: [photo, track], on: shelf)
            let remaining = await meet(shelf, in: KernelKept.folder)
            #expect(remaining == (isForged && way == .withoutCode ? [id(1), id(2)] : [id(1)]))
        }
    }

    @Test("un sondage que celle qui reste, sans code, dirait autrement ou à moitié : tout reste")
    func anotherPoll() async throws {
        func sample(votes: Int?, closedAt: String?) -> KernelKeptMessage {
            var message = KeptSample.message()
            message.poll = KernelKeptPoll(question: "Où ?", options: [.init(text: "Ici", votes: votes, mine: true), .init(text: "Là", votes: votes, mine: false)],
                                          closedAt: closedAt)
            return message
        }
        let closed = sample(votes: 3, closedAt: "2026-12-22T10:00:00.000Z")
        for (survivor, leaves) in [(closed, true), (sample(votes: 3, closedAt: nil), false), (sample(votes: nil, closedAt: closed.poll?.closedAt), false)] {
            let shelf = Shelf()
            try await message(1, .withoutCode, survivor, on: shelf)
            try await message(2, .withoutCode, closed, on: shelf)
            #expect(await meet(shelf, in: KernelKept.folder) == (leaves ? [id(1)] : [id(1), id(2)]))
        }
    }

    @Test("un faux qui contredit les vraies copies ne les empêche pas de se réunir entre elles")
    func aForgedOneIsPassedOver() async throws {
        let shelf = Shelf()
        try await photo(1, .withoutCode, name: "autre.jpg", marked: false, on: shelf)
        for rank in 2...4 { try await photo(rank, .withoutCode, on: shelf) }
        #expect(await meet(shelf) == [id(1), id(2)])
    }

    @Test("la passerelle ment sur la façon dont une ligne a été ajoutée : elle ne s'ouvre pas, et rien ne part")
    func aLyingOrigin() async throws {
        let shelf = Shelf()
        try await photo(1, .withoutCode, on: shelf)
        try await photo(2, .withCode, on: shelf)
        let honest = reunion("IMAGE", shelf), lines = await honest.lines(of: await shelf.rows)
        await shelf.whenServing { _, row in
            KernelKeptRow(id: row.id, clientItemId: row.clientItemId, partCount: row.partCount, encryptedManifest: row.encryptedManifest,
                          wrappedDek: row.wrappedDek, createdAt: row.createdAt, origin: row.isDeposit ? nil : "deposit")
        }
        await honest.run(lines)
        #expect(await shelf.rows.count == 2)
    }

    @Test("une ligne qui porte un champ plus récent ne part pas")
    func aNewerFieldStays() async throws {
        let shelf = Shelf()
        try await message(1, .withCode, on: shelf)
        try await message(2, .withoutCode, rewriting: { $0.replacing("\"kind\":\"message\"", with: "\"kind\":\"message\",\"plus\":1") }, on: shelf)
        #expect(await meet(shelf, in: KernelKept.folder) == [id(1), id(2)])
    }

    @Test("hors ligne, rien ne part et la passe s'arrête là")
    func offline() async throws {
        let shelf = Shelf()
        for (rank, content) in [(1, photo), (3, Data(repeating: 8, count: 40))] {
            try await photo(rank, .withCode, content, on: shelf)
            try await photo(rank + 1, .withoutCode, content, on: shelf)
        }
        await shelf.whenDownloading { _ in throw URLError(.notConnectedToInternet) }
        #expect(await meet(shelf).count == 4)
        #expect(await shelf.downloads.count == 1)
    }

    @Test("le Kernel quitté à n'importe quel moment : plus rien ne part")
    func leaving() async throws {
        for steps in 0..<20 {
            let shelf = Shelf(), looks = Tally()
            try await photo(1, .withCode, on: shelf)
            try await photo(2, .withoutCode, on: shelf)
            let remaining = await meet(shelf, by: reunion("IMAGE", shelf, isInside: { await looks.next() <= steps }))
            let looked = await looks.count
            #expect(remaining.count == (looked <= steps ? 1 : 2))
        }
    }

    @Test("le Kernel quitté pendant la dernière vérification : rien ne part")
    func leavingAtTheLastLook() async throws {
        let shelf = Shelf(), served = Tally(), survivor = id(1)
        try await photo(1, .withCode, on: shelf)
        try await photo(2, .withoutCode, on: shelf)
        await shelf.whenServing { id, row in
            if id == survivor { _ = await served.next() }
            return row
        }
        #expect(await meet(shelf, by: reunion("IMAGE", shelf, isInside: { await served.count < 2 })) == [id(1), id(2)])
        #expect(await served.count == 2)
    }

    @Test("celle qui reste disparaît, ou change, après avoir été relue : l'autre ne part pas", arguments: [true, false])
    func theSurvivorGoesMeanwhile(isGone: Bool) async throws {
        let shelf = Shelf(), served = Tally(), survivor = id(1)
        try await photo(1, .withCode, on: shelf)
        try await photo(2, .withoutCode, on: shelf)
        await shelf.whenServing { id, row in
            guard id == survivor, await served.next() > 1 else { return row }
            if isGone { throw KernelServiceError.itemNotFound }
            return KernelKeptRow(id: row.id, clientItemId: row.clientItemId, partCount: row.partCount, encryptedManifest: "autre",
                                 wrappedDek: row.wrappedDek, createdAt: row.createdAt)
        }
        #expect(await meet(shelf) == [id(1), id(2)])
    }

    @Test("la passerelle sert une autre ligne que celle demandée : rien ne part")
    func anotherRowServed() async throws {
        let shelf = Shelf()
        try await photo(1, .withCode, on: shelf)
        try await photo(2, .withoutCode, on: shelf)
        let other = await shelf.rows[1]
        await shelf.whenServing { _, _ in other }
        #expect(await meet(shelf) == [id(1), id(2)])
    }

    @Test("une ligne qu'on lit, qu'on envoie ou qu'on supprime ne part pas, ne fait partir personne, et ne se télécharge pas", arguments: [1, 2])
    func busyLines(rank: Int) async throws {
        let shelf = Shelf(), busy = id(rank)
        try await photo(1, .withCode, on: shelf)
        try await photo(2, .withoutCode, on: shelf)
        #expect(await meet(shelf, by: reunion("IMAGE", shelf, isBusy: { $0 == busy })) == [id(1), id(2)])
        #expect(await shelf.downloads.isEmpty)
    }

    @Test("au dernier moment l'app refuse, parce qu'on supprime l'une des deux : rien ne part")
    func theAppRefusesAtTheEnd() async throws {
        let shelf = Shelf(), asked = Tally()
        try await photo(1, .withCode, on: shelf)
        try await photo(2, .withoutCode, on: shelf)
        #expect(await meet(shelf, by: reunion("IMAGE", shelf, mayLeave: { copy, original in
            await asked.add(copy)
            await asked.add(original)
            return false
        })) == [id(1), id(2)])
        #expect(await asked.ids == [id(2), id(1)])
    }

    @Test("la suppression a eu lieu mais sa réponse se perd : l'app avait déjà cessé de montrer la copie")
    func theAnswerIsLost() async throws {
        let shelf = Shelf(), hidden = Tally()
        try await photo(1, .withCode, on: shelf)
        try await photo(2, .withoutCode, on: shelf)
        await shelf.onceDeleted { _ in throw URLError(.networkConnectionLost) }
        await shelf.whenDeleting { id in #expect(await hidden.ids == [id]) }
        #expect(await meet(shelf, by: reunion("IMAGE", shelf, mayLeave: { copy, _ in
            await hidden.add(copy)
            return true
        })) == [id(1)])
    }

    @Test("celle qui reste se vide sur la passerelle pendant qu'on la vérifie, sa ligne encore servie : l'autre ne part pas")
    func theSurvivorIsBeingEmptied() async throws {
        let shelf = Shelf(), served = Tally(), survivor = id(1)
        try await photo(1, .withCode, on: shelf)
        try await photo(2, .withoutCode, on: shelf)
        await shelf.whenServing { id, row in
            if id == survivor, await served.next() == 2 { await shelf.losePart(0, of: id) }
            return row
        }
        #expect(await meet(shelf) == [id(1), id(2)])
        #expect(await served.count == 2)
    }

    // MARK: C9 — deux appareils

    @Test("gardée avec le code depuis deux appareils : une seule reste, même s'ils réunissent en même temps")
    func twoDevicesAtOnce() async throws {
        for _ in 0..<20 {
            let shelf = Shelf()
            for rank in 1...4 { try await photo(rank, rank < 3 ? .withCode : .withoutCode, on: shelf) }
            let one = reunion("IMAGE", shelf), other = reunion("IMAGE", shelf)
            let lines = await one.lines(of: await shelf.rows)
            async let first: Void = one.run(lines)
            async let second: Void = other.run(lines.reversed())
            _ = await (first, second)
            #expect(await shelf.rows.map(\.id) == [id(1)])
        }
    }

    @Test("déjà retirée par l'autre appareil, elle quitte aussi cette liste")
    func alreadyGone() async throws {
        let shelf = Shelf(), left = Tally()
        try await photo(1, .withCode, on: shelf)
        try await photo(2, .withoutCode, on: shelf)
        await shelf.whenDeleting { _ in throw KernelServiceError.itemNotFound }
        await meet(shelf, by: reunion("IMAGE", shelf, mayLeave: { copy, _ in
            await left.add(copy)
            return true
        }))
        #expect(await left.ids == [id(2)])
    }

    // MARK: C10 et coût

    @Test("deux doublons d'avant cette version restent, et rien ne se télécharge")
    func olderDuplicatesStay() async throws {
        let shelf = Shelf()
        for rank in 1...2 { try await photo(rank, .withCode, marked: false, on: shelf) }
        let reunion = reunion("IMAGE", shelf)
        #expect(await !reunion.isNeeded(for: reunion.lines(of: shelf.rows)))
        #expect(await meet(shelf) == [id(1), id(2)])
        #expect(await shelf.downloads.isEmpty)

        let messages = Shelf()
        for rank in 1...2 { try await message(rank, .withCode, marked: false, on: messages) }
        let kept = self.reunion(KernelKept.folder, messages)
        #expect(await !kept.isNeeded(for: kept.lines(of: messages.rows)))
        #expect(await meet(messages, in: KernelKept.folder) == [id(1), id(2)])
        #expect(await messages.downloads.isEmpty)
    }

    @Test("tout le dossier se lit page après page ; un curseur qui se répète, une coupure ou la sortie : rien ne s'en conclut")
    func pages() async throws {
        let shelf = Shelf()
        for rank in 1...3 { try await photo(rank, .withoutCode, on: shelf) }
        let rows = await shelf.rows, reunion = reunion("IMAGE", shelf)
        let whole = await reunion.lines { cursor in (rows: [rows[Int(cursor ?? "0") ?? 0]], next: cursor == "2" ? nil : cursor == "1" ? "2" : "1") }
        #expect(await whole == reunion.lines(of: rows))
        #expect(await reunion.lines { _ in (rows: rows, next: "1") } == nil)
        #expect(await reunion.lines { cursor in
            guard cursor == nil else { throw URLError(.networkConnectionLost) }
            return (rows: rows, next: "1")
        } == nil)
        #expect(await self.reunion("IMAGE", shelf, isInside: { false }).lines { _ in (rows: rows, next: nil) } == nil)
    }

    @Test("un dossier sans doublon possible ne se relit pas")
    func nothingToRead() async throws {
        let shelf = Shelf()
        try await photo(1, .withCode, on: shelf)
        try await photo(2, .withoutCode, Data(repeating: 1, count: 5_000), on: shelf)
        try await photo(3, .withCode, Data(repeating: 2, count: 4_000), marked: false, on: shelf)
        #expect(await meet(shelf).count == 3)
        #expect(await shelf.downloads.isEmpty)
    }

    @Test("sur un réseau limité, ce qui dépasse la limite attend ; le plus léger passe d'abord")
    func meteredNetwork() async throws {
        let shelf = Shelf(), light = Data(repeating: 3, count: 100)
        try await photo(1, .withCode, on: shelf)
        try await photo(2, .withoutCode, on: shelf)
        try await photo(3, .withCode, light, on: shelf)
        try await photo(4, .withoutCode, light, on: shelf)
        #expect(await meet(shelf, by: reunion("IMAGE", shelf, meteredLimit: { 5_100 })) == [id(1), id(2), id(3)])
        #expect(await Set(shelf.downloads) == [id(3), id(4)])
        #expect(await meet(shelf, by: reunion("IMAGE", shelf, meteredLimit: { 10_000 })) == [id(1), id(3)])
    }

    @Test("le Wi-Fi quitté pendant un téléchargement : la suite attend")
    func theNetworkChanges() async throws {
        let shelf = Shelf(), long = Data(repeating: 4, count: KernelCrypto.segmentsPerPart * KernelCrypto.segmentSize * 2 + 10)
        try await photo(1, .withCode, long, on: shelf)
        try await photo(2, .withoutCode, long, on: shelf)
        #expect(await meet(shelf, by: reunion("IMAGE", shelf, meteredLimit: { await shelf.downloads.isEmpty ? nil : 1_000 })) == [id(1), id(2)])
        #expect(await shelf.downloads.count == 1)
    }
}
