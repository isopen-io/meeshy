import CryptoKit
import Foundation
import XCTest
@testable import Meeshy
import MeeshyE2EE
@testable import MeeshySDK

/// Un trousseau en mémoire. `refusesWrites` : il rend encore ce qu'il tient, et n'écrit plus.
final class InMemoryPinKeychain: KeychainStoring, @unchecked Sendable {
    struct Refused: Error {}

    private let lock = NSLock()
    private var values: [String: String] = [:]
    private var isRefusing = false

    var refusesWrites: Bool {
        get { lock.withLock { isRefusing } }
        set { lock.withLock { isRefusing = newValue } }
    }

    private func name(_ key: String, _ account: String?) -> String { "\(account ?? "")|\(key)" }

    func save(_ value: String, forKey key: String, account: String?) throws {
        try lock.withLock {
            guard !isRefusing else { throw Refused() }
            values[name(key, account)] = value
        }
    }

    func load(forKey key: String, account: String?) -> String? { lock.withLock { values[name(key, account)] } }
    func delete(forKey key: String, account: String?) { lock.withLock { values[name(key, account)] = nil } }
    func saveAsync(_ value: String, forKey key: String, account: String?) async throws { try save(value, forKey: key, account: account) }
    func loadAsync(forKey key: String, account: String?) async -> String? { load(forKey: key, account: account) }
}

/// L'épingle telle que l'app la garde, sur un trousseau en mémoire : celui du simulateur n'entre dans aucun témoin.
final class InMemoryDepositPins: KernelDepositPinStoring {
    let keychain: InMemoryPinKeychain
    private let pins: KernelDepositPinKeychain

    init() {
        let keychain = InMemoryPinKeychain()
        self.keychain = keychain
        pins = KernelDepositPinKeychain(keychain: keychain, unwritten: KernelDepositPinBacklog())
    }

    func pin(for account: String) -> KernelDepositPin? { pins.pin(for: account) }
    func save(_ pin: KernelDepositPin, for account: String) throws { try pins.save(pin, for: account) }
    func erase(for account: String) { pins.erase(for: account) }
}

/// Les routes de l'ajout sans code, tenues comme la passerelle les tient : la première paire d'un dossier reste.
actor FakeDepositGateway: KernelDepositServiceProviding {
    enum Call: Equatable {
        case key(String), setting(requiresCode: Bool, version: Int), unconverted(after: String?)
        case convert([String], unreadable: [String]), discard([String])
    }

    private(set) var calls: [Call] = []
    private(set) var pairs: [String: KernelDepositPair] = [:]
    private(set) var converted: [KernelConvertedDeposit] = []
    private var keyFailure: Error?
    private var settingConflict: KernelDepositSettingReply?
    private var waitingRows: [KernelUnconvertedDeposit] = []
    private var pageSize = 100
    private var holdsKeys = false
    private var holdsPages = false
    private var gates: [CheckedContinuation<Void, Never>] = []

    func hold(_ pair: KernelDepositPair) { pairs[pair.folder] = pair }
    func failKeys(with error: Error?) { keyFailure = error }
    func conflict(with reply: KernelDepositSettingReply) { settingConflict = reply }
    func serve(_ rows: [KernelUnconvertedDeposit], by pageSize: Int = 100) {
        waitingRows = rows
        self.pageSize = pageSize
    }
    func holdKeys() { holdsKeys = true }
    /// Une page retenue répond à l'annulation, comme une requête `URLSession` en vol.
    func holdPages(_ holds: Bool = true) { holdsPages = holds }
    func releaseKeys() {
        holdsKeys = false
        gates.forEach { $0.resume() }
        gates = []
    }

    func writeDepositKey(folder: String, publicKey: String, sealedPrivateKey: String, session: String) async throws -> KernelDepositPair {
        calls.append(.key(folder))
        if holdsKeys { await withCheckedContinuation { gates.append($0) } }
        if let keyFailure { throw keyFailure }
        let own = KernelDepositPair(folder: folder, keyId: KernelCrypto.depositKeyId(of: try KernelCrypto.decode(publicKey)),
                                    publicKey: publicKey, sealedPrivateKey: sealedPrivateKey)
        let kept = pairs[folder] ?? own
        pairs[folder] = kept
        return kept
    }

    func writeDepositSetting(requiresCode: Bool, settingSeal: String, version: Int, session: String,
                             origin: String?) async throws -> KernelDepositSettingReply {
        calls.append(.setting(requiresCode: requiresCode, version: version))
        if let settingConflict { throw KernelServiceError.depositSettingConflict(settingConflict) }
        return KernelDepositSettingReply(requiresCode: requiresCode, settingSeal: settingSeal, settingVersion: version)
    }

    func unconvertedDeposits(after id: String?, session: String) async throws -> [KernelUnconvertedDeposit] {
        calls.append(.unconverted(after: id))
        while holdsPages { try await Task.sleep(for: .milliseconds(5)) }
        return Array(waitingRows.filter { row in id.map { row.id > $0 } ?? true }.prefix(pageSize))
    }

    func convertDeposits(_ items: [KernelConvertedDeposit], unreadable: [String], session: String) async throws {
        calls.append(.convert(items.map(\.id), unreadable: unreadable))
        converted += items
    }

    func discardDeposits(_ ids: [String], session: String) async throws { calls.append(.discard(ids)) }
}

/// Un coffre dont la passerelle sait ajouter sans code, et l'appareil qui l'ouvre.
@MainActor
final class KernelDepositBench {
    nonisolated deinit {}
    static let account = "compte-a"
    static let vaultId = "0123456789abcdef01234567"

    let exportKey = Data((0..<64).map { UInt8($0) })
    let masterKey = KernelCrypto.randomKey()
    let categoryKeys = Dictionary(uniqueKeysWithValues: KernelCategory.allCases.map { ($0, KernelCrypto.randomKey()) })
    let gateway = FakeDepositGateway()
    let messages: FakeKeptGateway
    let pins = InMemoryDepositPins()
    let box = KernelDepositBox()
    /// Le compte de l'app à l'instant.
    var activeAccount: String? = KernelDepositBench.account
    private(set) var service: MockKernelService!
    private(set) var ring: KernelDepositRing!
    private(set) var model: KernelVaultModel!

    init(messagesByPage pageSize: Int = 60) { messages = FakeKeptGateway(pageSize: pageSize) }

    var pin: KernelDepositPin? { pins.pin(for: Self.account) }

    func vault(_ id: String = KernelDepositBench.vaultId) throws -> KernelDepositVault { try KernelDepositVault(vaultId: id, epoch: 1) }

    func pair(_ category: KernelCategory, in vault: KernelDepositVault? = nil) throws -> (key: KernelDepositKey, pair: KernelDepositPair) {
        try KernelDepositKey.generated(for: category.rawValue, in: vault ?? self.vault(), folderKey: folderKey(category), box: box)
    }

    func folderKey(_ category: KernelCategory) throws -> SymmetricKey { try XCTUnwrap(categoryKeys[category]) }

    func seal(_ version: Int, requiresCode: Bool, naming id: String = KernelDepositBench.vaultId) throws -> String {
        try KernelCrypto.sealDepositSetting(KernelDepositSetting(vault: vault(id), version: version, mode: requiresCode ? .codeRequired : .allowed),
                                            masterKey: masterKey)
    }

    // MARK: - Ouvrir

    func makeModel(requiresCode: Bool = false, version: Int = 0, unconverted: Int = 0, keys: [KernelDepositPair] = [],
                   ownCodes: Set<KernelCategory> = []) throws -> KernelVaultModel {
        service = MockKernelService(status: try status(requiresCode: requiresCode, version: version, unconverted: unconverted, ownCodes: ownCodes),
                                    grant: try grant(requiresCode: requiresCode, version: version, keys: keys, ownCodes: ownCodes))
        ring = KernelDepositRing(service: gateway, box: box, pins: pins)
        model = KernelVaultModel(service: service, opaque: MockKernelOpaque(exportKey: exportKey.base64URLEncodedKernel()),
                                 thumbnails: KernelThumbnailCache(), backgroundTasks: RecordingBackgroundTasks(),
                                 keptService: messages, keptAvailability: KernelKeptVaultTests.availability(), revocations: KernelRevocations(),
                                 deposits: ring, account: { [weak self] in self?.activeAccount })
        return model
    }

    @discardableResult
    func open(requiresCode: Bool = false, version: Int = 0, unconverted: Int = 0, keys: [KernelDepositPair] = [],
              ownCodes: Set<KernelCategory> = [], forKeeping: Bool = false) async throws -> KernelVaultModel {
        let model = try makeModel(requiresCode: requiresCode, version: version, unconverted: unconverted, keys: keys, ownCodes: ownCodes)
        await model.refresh()
        let outcome = await model.unlock(code: "code-du-kernel-1", forKeeping: forKeeping)
        XCTAssertEqual(outcome, .opened)
        return model
    }

    func status(requiresCode: Bool = false, version: Int = 0, unconverted: Int = 0, ownCodes: Set<KernelCategory> = [],
                vaultId: String = KernelDepositBench.vaultId, available: Bool = true) throws -> KernelStatus {
        let categories = KernelCategory.allCases.map {
            #"{"category":"\#($0.rawValue)","mode":"\#(ownCodes.contains($0) ? "OWN_CODE" : "INHERITED")","itemCount":0}"#
        }
        return try decoded("""
        {"state":"ACTIVE","vaultId":"\(vaultId)","epoch":1,"ready":true,"consecutiveFailures":0,"attemptsBeforeNextConsequence":3,
         "nextConsequence":"pause","nextPauseMs":3600000,"nextFailureDestroys":false,"categories":[\(categories.joined(separator: ","))],
         "deposit":{"available":\(available),"requiresCode":\(requiresCode),"settingVersion":\(version),"unconverted":\(unconverted),"folders":[]}}
        """)
    }

    private func grant(requiresCode: Bool, version: Int, keys: [KernelDepositPair], ownCodes: Set<KernelCategory>) throws -> KernelSessionGrant {
        let categories = try categoryKeys.map { category, key in
            guard !ownCodes.contains(category) else { return #"{"category":"\#(category.rawValue)","mode":"OWN_CODE","wrappedKey":null}"# }
            let wrapped = try KernelCrypto.wrapCategoryKey(key, with: masterKey, category: category.rawValue)
            return #"{"category":"\#(category.rawValue)","mode":"INHERITED","wrappedKey":"\#(wrapped)"}"#
        }
        let master = try KernelCrypto.wrapMasterKey(masterKey, kek: KernelCrypto.kek(exportKey: exportKey, target: "VAULT"))
        var settingSeal = "null"
        if version > 0 { settingSeal = "\"" + (try seal(version, requiresCode: requiresCode)) + "\"" }
        let served = String(decoding: try JSONEncoder().encode(keys), as: UTF8.self)
        return try decoded("""
        {"sessionToken":"session-1","expiresAt":"2099-01-01T00:00:00.000Z","epoch":1,"target":"VAULT","wrappedMasterKey":"\(master)",
         "categories":[\(categories.joined(separator: ","))],
         "deposit":{"vaultId":"\(Self.vaultId)","epoch":1,"requiresCode":\(requiresCode),"settingSeal":\(settingSeal),"settingVersion":\(version),
                    "keys":\(served)}}
        """)
    }

    // MARK: - Des ajouts sans code

    enum Shape { case waiting(KernelDepositKey), converted }

    /// Une ligne ajoutée sans code. `manifestKey` : une autre clé que la sienne la rend illisible. `isMarked` : un autre appareil l'a
    /// dite illisible.
    func row(_ id: String, _ category: KernelCategory = .image, _ shape: Shape, dek: SymmetricKey = KernelCrypto.randomKey(),
             manifestKey: SymmetricKey? = nil, isMarked: Bool = false) throws -> KernelItemRow {
        let clientItemId = "c-\(id)"
        let manifest = KernelManifest(name: "\(id).jpg", mimeType: "image/jpeg", plainSize: 10)
        let sealed = try KernelCrypto.sealManifest(manifest, dek: manifestKey ?? dek)
        let access: String
        switch shape {
        case .waiting(let key):
            access = #""depositSeal":"\#(try seal(dek, for: key, clientItemId: clientItemId))","depositKeyId":"\#(key.keyId)","unreadable":\#(isMarked)"#
        case .converted:
            access = #""wrappedDek":"\#(try KernelCrypto.wrapDepositedItemKey(dek, folderKey: folderKey(category), clientItemId: clientItemId))""#
        }
        return try decoded("""
        {"id":"\(id)","clientItemId":"\(clientItemId)","category":"\(category.rawValue)","cipherSize":64,"partCount":1,"origin":"deposit",
         "encryptedManifest":"\(sealed)",\(access),"createdAt":"2026-12-24T10:00:00.000Z"}
        """)
    }

    func unconverted(_ id: String, for key: KernelDepositKey, dek: SymmetricKey = KernelCrypto.randomKey()) throws -> KernelUnconvertedDeposit {
        KernelUnconvertedDeposit(id: id, folder: key.folder, clientItemId: "c-\(id)", depositSeal: try seal(dek, for: key, clientItemId: "c-\(id)"),
                                 depositKeyId: key.keyId, unreadable: false)
    }

    /// Le dossier des messages gardés, posé par un autre appareil avec sa clé d'ajout. Ici, elle n'est prouvée qu'au retour des clés.
    func foundMessagesElsewhere() async throws -> KernelDepositKey {
        let folderKey = KernelCrypto.randomKey()
        _ = await messages.ensureKeptFolder(wrappedKey: try KernelCrypto.wrapCategoryKey(folderKey, with: masterKey, category: KernelKept.folder),
                                            session: "elsewhere")
        let made = try KernelDepositKey.generated(for: KernelKept.folder, in: vault(), folderKey: folderKey, box: box)
        await gateway.hold(made.pair)
        await gateway.holdKeys()
        return made.key
    }

    /// Un message gardé sans code, scellé pour `key`.
    func keepMessage(_ id: String, _ message: KernelKeptMessage? = nil, files: [Data] = [], for key: KernelDepositKey) async throws {
        let draft = try KernelKeptVaultTests.parcel(message ?? KernelKeptVaultTests.message(id), files: files).draft
        let body = try XCTUnwrap(draft.body)
        let content = try body.content.read(offset: 0, length: body.content.size)
        for (index, part) in try KernelCrypto.sealParts(content, dek: body.itemKey).enumerated() {
            try await messages.uploadPart(itemId: id, index: index, bytes: part, session: "s")
        }
        await messages.hold(KernelKeptRow(
            id: id, clientItemId: draft.clientItemId, partCount: KernelCrypto.partCount(plainSize: body.content.size),
            encryptedManifest: try KernelCrypto.sealManifestJSON(body.manifestJSON, dek: body.itemKey), wrappedDek: nil, createdAt: Date(),
            origin: "deposit", depositSeal: try seal(body.itemKey, for: key, clientItemId: draft.clientItemId), depositKeyId: key.keyId))
    }

    private func seal(_ dek: SymmetricKey, for key: KernelDepositKey, clientItemId: String) throws -> String {
        let aad = try KernelCrypto.depositSealAAD(key.vault, folder: key.folder, clientItemId: clientItemId, keyId: key.keyId)
        return try box.seal(dek, to: KernelCrypto.decode(key.publicKey), aad: aad).base64URLEncodedKernel()
    }

    private func decoded<T: Decodable>(_ json: String) throws -> T { try MeeshyCoders.decoder(.api).decode(T.self, from: Data(json.utf8)) }

    // MARK: - Attendre

    /// Ce qui part à côté d'une ouverture n'a pas d'appelant : on attend l'effet, borné.
    func until(_ condition: @MainActor () async -> Bool, _ what: String, file: StaticString = #filePath, line: UInt = #line) async {
        for _ in 0..<400 {
            if await condition() { return }
            try? await Task.sleep(for: .milliseconds(5))
        }
        XCTFail("n'est jamais arrivé : \(what)", file: file, line: line)
    }

    /// Le temps qu'il faudrait à ce qui ne doit PAS partir.
    func settled() async { try? await Task.sleep(for: .milliseconds(60)) }
}
