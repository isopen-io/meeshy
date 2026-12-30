import CryptoKit
import Foundation
import Testing
@testable import MeeshySDK

/// Une passerelle réduite aux dossiers : leurs lignes, page par page, et les déplacements.
private actor FolderGateway: KernelKeptServiceProviding {
    struct Unused: Error {}
    var folders: [String: [KernelKeptRow]] = [:]
    var batches: [Int] = []
    var ownCode = false
    private var loses = 0
    private let pageSize: Int

    init(_ rows: [KernelKeptRow], pageSize: Int = 60) {
        folders = [KernelKept.folder: rows]
        self.pageSize = pageSize
    }

    func loseAnswer() { loses = 1 }
    func setCode() { ownCode = true }

    func keptItems(cursor: String?, session: String) async throws -> KernelKeptRows { throw Unused() }
    func keptItems(in folder: String, cursor: String?, session: String) async throws -> KernelKeptRows {
        let all = folders[folder] ?? [], from = cursor.flatMap(Int.init) ?? 0, next = from + pageSize
        return KernelKeptRows(items: Array(all.dropFirst(from).prefix(pageSize)), nextCursor: next < all.count ? String(next) : nil)
    }

    func moveKeptItems(_ items: [KernelKeptMove], from: String, to: String, session: String) async throws -> [String] {
        batches.append(items.count)
        for item in items {
            guard let index = folders[from]?.firstIndex(where: { $0.id == item.id }), let row = folders[from]?.remove(at: index) else { continue }
            folders[to, default: []].append(KernelKeptRow(id: row.id, clientItemId: row.clientItemId, partCount: row.partCount, encryptedManifest: row.encryptedManifest,
                                                          wrappedDek: item.wrappedDek, createdAt: row.createdAt, origin: row.origin))
        }
        if loses > 0 { loses -= 1; throw URLError(.networkConnectionLost) }
        return items.map(\.id)
    }

    func ensureSeparateFolder(_ folder: KernelSeparateFolder, wrappedKey: String, session: String) async throws -> String? { ownCode ? nil : wrappedKey }

    func status() async throws -> KernelStatus { throw Unused() }
    func ensureKeptFolder(wrappedKey: String, session: String) async throws -> String { throw Unused() }
    func createKeptItem(_ item: KernelKeptDeposit, session: String) async throws -> KernelKeptCreated { throw Unused() }
    func keptItem(id: String, session: String) async throws -> KernelKeptRow { throw Unused() }
    func uploadPart(itemId: String, index: Int, bytes: Data, session: String) async throws { throw Unused() }
    func commitItem(itemId: String, session: String) async throws { throw Unused() }
    func downloadPart(itemId: String, index: Int, session: String) async throws -> Data { throw Unused() }
    func deleteItem(itemId: String, session: String) async throws { throw Unused() }
}

/// #26896 — ranger un genre à part : la clé d'un élément change d'enveloppe, rien ne se perd.
struct KernelKeptMovingTests {
    private let kept = KernelCrypto.randomKey(), own = KernelCrypto.randomKey()

    private func row(_ id: String, _ manifest: Data? = nil, isDeposit: Bool = false, key: SymmetricKey? = nil) throws -> KernelKeptRow {
        let body = try #require(try KeptSample.draft().body)
        let clientItemId = "client-\(id)", key = key ?? kept
        let wrapped = isDeposit ? try KernelCrypto.wrapDepositedItemKey(body.itemKey, folderKey: key, clientItemId: clientItemId)
            : try KernelCrypto.wrapItemKey(body.itemKey, categoryKey: key, clientItemId: clientItemId)
        return KernelKeptRow(id: id, clientItemId: clientItemId, partCount: 1, encryptedManifest: try KernelCrypto.sealManifestJSON(manifest ?? body.manifestJSON, dek: body.itemKey),
                             wrappedDek: wrapped, createdAt: Date(timeIntervalSince1970: 0), origin: isDeposit ? "deposit" : nil)
    }

    private func folder(_ name: String, _ key: SymmetricKey, _ gateway: FolderGateway, isInside: Bool = true) -> KernelKeptFolder {
        KernelKeptFolder(account: "me", name: name, key: key, session: "s", service: gateway, isInside: { isInside })
    }

    private func move(_ gateway: FolderGateway) async throws -> KernelKeptMoved {
        try await folder(KernelKept.folder, kept, gateway).move(to: folder("KEPT_MESSAGE", own, gateway)) { KernelSeparateFolder.messages.holds($0.summary) }
    }

    @Test("un message rangé à part s'ouvre avec la clé de son dossier, et plus avec celle d'avant")
    func movesTheKey() async throws {
        let gateway = FolderGateway([try row("a"), try row("b", isDeposit: true)])
        #expect(try await move(gateway).ids == ["a", "b"])

        let page = try await folder("KEPT_MESSAGE", own, gateway).page(preferredLanguages: ["fr"])
        #expect(page.entries.map(\.id) == ["a", "b"])
        #expect(page.entries.allSatisfy { KernelSeparateFolder.messages.holds($0.summary) })
        #expect(page.entries.map(\.isDeposit) == [false, true], "un ajout sans code garde sa marque")
        let before = try await folder("KEPT_MESSAGE", kept, gateway).page(preferredLanguages: ["fr"])
        #expect(before.entries.allSatisfy { $0.summary == .unreadable })
    }

    @Test("ce qui n'est pas de ce genre, ou ne se lit pas, reste et se rend")
    func leavesTheRest() async throws {
        let gateway = FolderGateway([try row("a"), try row("x", Data(#"{"kept":{"v":99,"kind":"message"}}"#.utf8)), try row("y", key: KernelCrypto.randomKey())])
        let moved = try await move(gateway)
        #expect(moved.ids == ["a"])
        #expect(moved.left.map(\.id) == ["x", "y"])
        #expect(moved.left.map(\.summary) == [.newer, .unreadable])
        #expect(await gateway.folders[KernelKept.folder]?.map(\.id) == ["x", "y"])
    }

    @Test("un ajout sans code pas encore remis sous la clé du dossier ne part pas")
    func leavesAnUnconvertedDeposit() async throws {
        let sealed = KernelKeptRow(id: "d", clientItemId: "client-d", partCount: 1, encryptedManifest: "m", wrappedDek: nil, createdAt: Date(), origin: "deposit",
                                   depositSeal: "s", depositKeyId: "k")
        let gateway = FolderGateway([sealed])
        let moved = try await folder(KernelKept.folder, kept, gateway).move(to: folder("KEPT_MESSAGE", own, gateway)) { _ in true }
        #expect(moved.ids.isEmpty)
        #expect(moved.left.map(\.id) == ["d"])
        #expect(await gateway.batches.isEmpty)
    }

    @Test("tout se lit avant de partir, puis par lots de cinquante au plus")
    func batches() async throws {
        let gateway = FolderGateway(try (0..<120).map { try row("i\($0)") }, pageSize: 25)
        #expect(try await move(gateway).ids.count == 120)
        #expect(await gateway.batches == [50, 50, 20])
        #expect(await gateway.folders[KernelKept.folder] == [])
    }

    @Test("une réponse perdue se rattrape à l'essai suivant")
    func lostAnswer() async throws {
        let gateway = FolderGateway([try row("a")])
        await gateway.loseAnswer()
        await #expect(throws: URLError.self) { try await move(gateway) }
        #expect(try await move(gateway).ids.isEmpty)
        #expect(await gateway.folders["KEPT_MESSAGE"]?.map(\.id) == ["a"])
    }

    @Test("le Kernel quitté, rien ne part")
    func leftKernel() async throws {
        let gateway = FolderGateway([try row("a")])
        await #expect(throws: KernelKeptFolder.Left.self) {
            try await folder(KernelKept.folder, kept, gateway, isInside: false).move(to: folder("KEPT_MESSAGE", own, gateway)) { _ in true }
        }
        #expect(await gateway.batches.isEmpty)
    }

    @Test("un genre qui a déjà son code ne rend pas sa clé")
    func ownCodeKey() async throws {
        let gateway = FolderGateway([]), master = KernelCrypto.randomKey()
        #expect(try await KernelKeptFolder.separateKey(of: .messages, masterKey: master, session: "s", service: gateway) != nil)
        await gateway.setCode()
        #expect(try await KernelKeptFolder.separateKey(of: .messages, masterKey: master, session: "s", service: gateway) == nil)
    }

    @Test("l'état dit quels genres se séparent et lesquels ont leur code ; un mode inconnu ne le rend pas illisible")
    func status() throws {
        let json = #"{"state":"ACTIVE","supportedFolders":["KEPT","KEPT_MESSAGE","KEPT_POST"],"folders":[{"folder":"KEPT","ready":true,"itemCount":2},{"folder":"KEPT_MESSAGE","ready":true,"itemCount":1,"mode":"OWN_CODE"},{"folder":"KEPT_POST","ready":true,"itemCount":0,"mode":"AUTRE"}]}"#
        let status = try JSONDecoder().decode(KernelStatus.self, from: Data(json.utf8))
        #expect(KernelSeparateFolder.allCases.map(status.separates) == [true, true, false])
        #expect(KernelSeparateFolder.allCases.map(status.hasOwnCode) == [true, false, false])
        #expect(status.separate(.messages)?.itemCount == 1)
    }
}
