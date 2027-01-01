import CryptoKit
import Foundation
import XCTest
@testable import Meeshy
import MeeshyE2EE
@testable import MeeshySDK

/// La passerelle du Kernel en mémoire, sous le VRAI `KernelService` : un coffre, ses éléments ajoutés avec et sans code, et les
/// règles qui les départagent (conception § 6.4). Plusieurs appareils peuvent s'y brancher.
final class KernelGatewayDouble: @unchecked Sendable {
    /// Une panne ou un refus, au prochain appel de cette adresse. `isDone` : la passerelle a quand même agi.
    struct Fault {
        let status: Int?
        let code: String
        let isDone: Bool
        /// En secondes : la passerelle garde l'essai et dit quand refaire la même demande.
        var retryAfter: Int?
        /// La panne est venue après la preuve du code : la place de l'essai est rendue.
        var dropsTry = false
        /// Sans statut : ce qui a coupé.
        var breakdown = URLError.Code.networkConnectionLost
    }

    struct Item {
        let id: String
        let rank: Int
        let clientItemId: String
        var folder: String
        let isDeposit: Bool
        var state = "PENDING"
        var manifest: String
        var wrappedDek: String?
        var depositSeal: String?
        var depositKeyId: String?
        var token: String?
        let partCount: Int
        var parts: [Int: Data] = [:]
        let createdAt: String
    }

    static let code = "code-du-kernel-1"
    static let ownCode = "code-du-dossier-1"
    /// Un autre code de dossier, pour en changer.
    static let nextOwnCode = "code-du-dossier-2"

    private let lock = NSLock()
    private var recorded: [String] = []
    private var faults: [String: [Fault?]] = [:]
    private var acts: [String: @Sendable () -> Void] = [:]
    private var stored: [Item] = []
    private var born = 0

    private(set) var vaultId = "0123456789abcdef01234567"
    private(set) var epoch = 1
    private(set) var masterKey = KernelCrypto.randomKey()
    private(set) var folderKeys = Dictionary(uniqueKeysWithValues: KernelCategory.allCases.map { ($0.rawValue, KernelCrypto.randomKey()) })
    private var wrappedKeptKey: String?
    /// Les genres gardés à part (#26896) : leur clé enveloppée, et s'ils ont leur code. `nil` : cette passerelle n'en sert pas.
    private var apart: [String: (wrappedKey: String, isOwnCode: Bool)]?
    private var pairs: [String: KernelDepositPair] = [:]
    private var exports = [KernelGatewayDouble.code: Data((0..<64).map { UInt8($0) }), KernelGatewayDouble.ownCode: Data(repeating: 9, count: 64), KernelGatewayDouble.nextOwnCode: Data(repeating: 7, count: 64)]
    private var ownCodes: Set<KernelCategory>
    private var setting: (requiresCode: Bool, seal: String?, version: Int) = (false, nil, 0)
    private var available = true
    private var pageSize = Int.max
    private var turns = 0
    private var alertPosition: Bool?
    /// Le droit d'exporter (#26949) ; `nil` : une passerelle plus ancienne, qui n'en dit rien.
    private var mayExport: Bool? = true
    private var attempts: [[String: Any]] = []
    private var isCreated: Bool
    private let givesObjectIds: Bool
    /// `false` : une passerelle d'avant #26902, qui compte les codes de dossier et ne garde aucune copie.
    private let recovers: Bool
    /// La copie de chaque dossier à code propre, scellée sous la clé maîtresse.
    private var copies: [String: String] = [:]
    /// La clé d'un dossier de médias, telle que son dernier changement de code l'a enveloppée.
    private var ownWrapped: [String: String] = [:]
    private var recovering: String?
    /// Les codes faux de suite, comptés pour TOUS les appareils, et ce qu'ils ont déclenché.
    private var ledger: (failures: Int, lockedUntil: Date?, isErased: Bool) = (0, nil, false)
    /// L'essai en cours : un seul à la fois, deux minutes au plus, et tout autre attend sa fin.
    private var heldTry: (loginId: String, target: String, until: Date)?

    /// `isCreated: false` : aucun Kernel encore, un appareil le crée. `givesObjectIds` : des identifiants comme les vrais, que la loi des
    /// doublons exige.
    init(ownCodes: Set<KernelCategory> = [], isCreated: Bool = true, givesObjectIds: Bool = false, recovers: Bool = true) {
        self.ownCodes = ownCodes
        self.isCreated = isCreated
        self.givesObjectIds = givesObjectIds
        self.recovers = recovers
        guard recovers else { return }
        for folder in ownCodes.map(\.rawValue) {
            copies[folder] = folderKeys[folder].flatMap { try? KernelCrypto.sealRecoveryKey($0, masterKey: masterKey, folder: folder, epoch: epoch) }
        }
    }

    // MARK: - Lire et régler

    /// Les requêtes reçues depuis `forgetTape`, dans l'ordre : méthode et adresse.
    var tape: [String] { lock.withLock { recorded } }
    /// Celles d'un ajout sans code.
    var depositCalls: [String] { tape.filter { $0.contains(" /me/kernel/deposits") && !$0.hasSuffix("convert") && !$0.hasSuffix("unconverted") } }
    var items: [Item] { lock.withLock { stored } }
    var depositPairs: [String: KernelDepositPair] { lock.withLock { pairs } }
    func forgetTape() { lock.withLock { recorded = [] } }
    /// Les fichiers partent, les lignes restent servies.
    func dropParts() { lock.withLock { for index in stored.indices { stored[index].parts = [:] } } }
    func dropPart(_ part: Int) { lock.withLock { for index in stored.indices { stored[index].parts[part] = nil } } }

    /// `after` : les premiers appels passent.
    func refuse(_ call: String, _ status: Int, _ code: String, times: Int = 1, after: Int = 0, retryAfter: Int? = nil, dropsTry: Bool = false) {
        lock.withLock { faults[call, default: []] += Array(repeating: nil, count: after) }
        add(Fault(status: status, code: code, isDone: false, retryAfter: retryAfter, dropsTry: dropsTry), to: call, times: times)
    }

    /// La liste d'un dossier, `size` lignes à la fois. `turning` : la dernière page renvoie à la première, `turning` fois.
    func page(by size: Int, turning: Int = 0) { lock.withLock { (pageSize, turns) = (size, turning) } }

    /// Le réseau tombe. `afterActing` : la réponse seule s'est perdue.
    func cut(_ call: String, afterActing: Bool = false, times: Int = 1) {
        add(Fault(status: nil, code: "", isDone: afterActing), to: call, times: times)
    }

    /// La requête est partie, aucune réponse n'est venue.
    func stall(_ call: String, times: Int = 1) {
        add(Fault(status: nil, code: "", isDone: false, breakdown: .timedOut), to: call, times: times)
    }

    /// Une fois, pendant cet appel.
    func during(_ call: String, _ act: @escaping @Sendable () -> Void) { lock.withLock { acts[call] = act } }

    private func add(_ fault: Fault, to call: String, times: Int) {
        lock.withLock { faults[call, default: []] += Array(repeating: fault, count: times) }
    }

    /// Un dossier dont le code a été posé avant #26902, ou une copie abîmée.
    func setCopy(_ copy: String?, of folder: String) { lock.withLock { copies[folder] = copy } }
    func copy(of folder: String) -> String? { lock.withLock { copies[folder] } }
    /// La clé d'un dossier de médias, pour comparer.
    func key(of folder: String) -> SymmetricKey? { lock.withLock { folderKeys[folder] } }

    /// Une passerelle qui sait garder un genre à part.
    func serveSeparateFolders() { lock.withLock { apart = [:] } }
    /// La clé de chaque élément de ce dossier s'abîme.
    func spoilKeys(in folder: String) {
        lock.withLock { for index in stored.indices where stored[index].folder == folder { stored[index].wrappedDek = String(repeating: "A", count: 80) } }
    }
    /// Où est rangé chaque élément, dans l'ordre d'arrivée.
    var places: [String] { lock.withLock { stored.map(\.folder) } }

    func turnOff() { lock.withLock { available = false } }
    func turnOn() { lock.withLock { available = true } }

    /// Un autre appareil a activé le réglage.
    func requireCode() throws {
        try lock.withLock {
            let vault = try KernelDepositVault(vaultId: vaultId, epoch: epoch)
            let version = setting.version + 1
            let seal = try KernelCrypto.sealDepositSetting(KernelDepositSetting(vault: vault, version: version, mode: .codeRequired), masterKey: masterKey)
            setting = (true, seal, version)
        }
    }

    /// Un autre appareil a changé le code : la clé maîtresse et celles des dossiers ne bougent pas.
    func changeCode(to code: String) { lock.withLock { exports[code] = exports.removeValue(forKey: Self.code) } }

    /// Le coffre est effacé puis recréé.
    func recreate() {
        lock.withLock {
            vaultId = "abcdef0123456789abcdef01"
            epoch = 2
            masterKey = KernelCrypto.randomKey()
            folderKeys = Dictionary(uniqueKeysWithValues: KernelCategory.allCases.map { ($0.rawValue, KernelCrypto.randomKey()) })
            (wrappedKeptKey, pairs, stored, setting) = (nil, [:], [], (false, nil, 0))
            (copies, ownWrapped) = ([:], [:])
        }
    }

    func serveExport(_ allowed: Bool?) { lock.withLock { mayExport = allowed } }

    /// Une passerelle qui sait mettre la position dans ses alertes.
    func serveAlertPosition(_ enabled: Bool) { lock.withLock { alertPosition = enabled } }
    var alertPositionConsent: Bool? { lock.withLock { alertPosition } }
    /// La position jointe à chaque fin d'essai, dans l'ordre ; `nil` : le champ n'y est pas.
    var attemptPositions: [[String: Double]?] { lock.withLock { attempts.map { $0["position"] as? [String: Double] } } }

    /// Des codes faux comptés depuis un autre appareil ; au dixième, le Kernel s'efface.
    func countFailures(_ failures: Int, lockedUntil: Date? = nil) {
        lock.withLock { ledger = (failures, lockedUntil, failures >= KernelAttemptPolicy.destroyAt) }
    }
    var failures: Int { lock.withLock { ledger.failures } }
    var isErased: Bool { lock.withLock { ledger.isErased } }
    /// La place de l'essai est rendue sans que personne l'ait fini, comme au bout des deux minutes.
    func dropTry() { lock.withLock { heldTry = nil } }

    // MARK: - Se brancher

    func service() -> KernelService {
        KernelDoubleProtocol.gateway = self
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [KernelDoubleProtocol.self]
        let api = APIClient(urlSession: URLSession(configuration: configuration))
        api.setTokens(auth: "jeton-du-compte", anonymous: nil)
        let defaults = UserDefaults(suiteName: "kernel-double-\(UUID().uuidString)") ?? .standard
        return KernelService(api: api, capabilities: GatewayCapabilityMemory(defaults: defaults))
    }

    func export(for code: String) -> Data? { lock.withLock { exports[code] } }

    // MARK: - Répondre

    fileprivate func answer(_ request: URLRequest, body: Data) throws -> (status: Int, data: Data, retryAfter: Int?) {
        let url = try XCTUnwrap(request.url)
        let path = url.path.components(separatedBy: "/api/v1").last ?? url.path
        let method = request.httpMethod ?? "GET"
        let call = "\(method) \(Self.shape(path))"
        let (fault, act) = lock.withLock {
            recorded.append("\(method) \(path)")
            var waiting = faults[call] ?? []
            let fault = waiting.isEmpty ? nil : waiting.removeFirst()
            faults[call] = waiting
            return (fault, acts.removeValue(forKey: call))
        }
        act?()
        if fault?.dropsTry == true { dropTry() }
        if let fault, !fault.isDone { return try Self.reply(to: fault) }
        let json = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any] ?? [:]
        let (status, data) = try lock.withLock { try route(method, path, url.query ?? "", json, body, request.value(forHTTPHeaderField: "X-Kernel-Deposit")) }
        if let fault { return try Self.reply(to: fault) }
        return (status, data, nil)
    }

    /// `/me/kernel/items/i1/parts/0` → `/me/kernel/items/:id/parts/:n`.
    private static func shape(_ path: String) -> String {
        path.replacingOccurrences(of: "/(i[0-9]+|[0-9a-f]{24})(?=/|$)", with: "/:id", options: .regularExpression)
            .replacingOccurrences(of: "/parts/[0-9]+", with: "/parts/:n", options: .regularExpression)
    }

    private static func reply(to fault: Fault) throws -> (status: Int, data: Data, retryAfter: Int?) {
        guard let status = fault.status else { throw URLError(fault.breakdown) }
        let refused = refusal(status, fault.code)
        return (refused.0, refused.1, fault.retryAfter)
    }

    private static func refusal(_ status: Int, _ code: String) -> (Int, Data) {
        (status, Data(#"{"success":false,"error":"non","code":"\#(code)"}"#.utf8))
    }

    private static func ok(_ data: String) -> (Int, Data) { (200, Data("{\"success\":true,\"data\":\(data)}".utf8)) }

    private func route(_ method: String, _ path: String, _ query: String, _ json: [String: Any], _ body: Data, _ token: String?) throws -> (Int, Data) {
        let steps = path.split(separator: "/").map(String.init)
        switch (method, steps.dropFirst(2).first, steps.count) {
        case ("GET", nil, _): return Self.ok(status)
        case ("POST", "setup", _) where steps[3] == "trial": return Self.trial(json["wrappedMasterKey"], folders: json["categories"])
        case ("POST", "code", _) where steps[3] == "start": return Self.ok(#"{"registrationResponse":"r"}"#)
        case ("POST", "code", _) where steps[3] == "trial": return Self.trial(json["wrappedKey"])
        case ("POST", "code", _) where steps[3] == "finish":
            if let target = json["target"] as? String, apart?[target] != nil {
                apart?[target] = (json["wrappedKey"] as? String ?? "", json["mode"] as? String == "OWN_CODE")
            }
            if let folder = (json["target"] as? String).flatMap(KernelCategory.init(rawValue:)) {
                if json["mode"] as? String == "INHERITED" { ownCodes.remove(folder) } else { ownCodes.insert(folder) }
                ownWrapped[folder.rawValue] = json["wrappedKey"] as? String
            }
            if recovers, let target = json["target"] as? String { copies[target] = json["recoveryKey"] as? String }
            return Self.ok(status)
        case ("POST", "setup", _): return try setUp(steps[3], json)
        case ("POST", "unlock", _): return try unlock(steps[3], json)
        case ("PUT", "alert-position", _):
            alertPosition = json["enabled"] as? Bool
            return Self.ok(status)
        case ("POST", "folders", 4) where steps[3] == "recovery":
            guard recovers, let folder = json["folder"] as? String else { return Self.refusal(404, "NOT_FOUND") }
            copies[folder] = copies[folder] ?? json["recoveryKey"] as? String
            return Self.ok(#"{"folder":"\#(folder)","recoverable":true}"#)
        case ("POST", "folders", _) where json["folder"] as? String != KernelKept.folder: return separateFolder(json)
        case ("POST", "folders", _):
            wrappedKeptKey = wrappedKeptKey ?? (json["wrappedKey"] as? String)
            return Self.ok(#"{"wrappedKey":"\#(wrappedKeptKey ?? "")"}"#)
        case ("POST", "deposit-keys", _): return try keepPair(json)
        case (_, "deposits", _): return try deposit(method, steps, json, body, token)
        case ("POST", "items", 4) where steps[3] == "move": return move(json)
        case (_, "items", _): return try item(method, steps, query, json, body)
        default: return Self.ok("{}")
        }
    }

    // MARK: - Un genre à part

    private func separateFolder(_ json: [String: Any]) -> (Int, Data) {
        guard let folder = json["folder"] as? String, apart != nil else { return Self.refusal(400, "KERNEL_INVALID_INPUT") }
        let held = apart?[folder] ?? (json["wrappedKey"] as? String ?? "", false)
        apart?[folder] = held
        return Self.ok(#"{"folder":"\#(folder)","wrappedKey":\#(held.isOwnCode ? "null" : "\"\(held.wrappedKey)\"")}"#)
    }

    private func move(_ json: [String: Any]) -> (Int, Data) {
        var moved: [String] = [], already: [String] = []
        for item in json["items"] as? [[String: String]] ?? [] {
            guard let id = item["id"], let index = stored.firstIndex(where: { $0.id == id }), let to = json["to"] as? String else { continue }
            guard stored[index].folder != to else { already.append(id); continue }
            (stored[index].folder, stored[index].wrappedDek) = (to, item["wrappedDek"])
            moved.append(id)
        }
        let named = { (ids: [String]) in ids.map { "\"\($0)\"" }.joined(separator: ",") }
        return Self.ok(#"{"moved":[\#(named(moved))],"already":[\#(named(already))]}"#)
    }

    private var supported: String {
        ([KernelKept.folder] + (apart == nil ? [] : KernelSeparateFolder.allCases.map(\.rawValue))).map { "\"\($0)\"" }.joined(separator: ",")
    }

    // MARK: - L'état et l'ouverture

    private var status: String {
        guard isCreated else { return #"{"state":"NONE","supportedFolders":["KEPT"]}"# }
        guard !ledger.isErased else { return #"{"state":"DESTROYED","reason":"FAILURES","supportedFolders":["KEPT"]}"# }
        let categories = KernelCategory.allCases.map {
            #"{"category":"\#($0.rawValue)","mode":"\#(ownCodes.contains($0) ? "OWN_CODE" : "INHERITED")"\#(ownCodes.contains($0) ? copied($0.rawValue) : ""),"itemCount":\#(count(in: $0.rawValue))}"#
        }
        let folders = pairs.values.map { #"{"folder":"\#($0.folder)","keyId":"\#($0.keyId)"}"# }
        let separated = (apart ?? [:]).map {
            #",{"folder":"\#($0.key)","ready":true,"itemCount":\#(count(in: $0.key)),"mode":"\#($0.value.isOwnCode ? "OWN_CODE" : "INHERITED")"\#($0.value.isOwnCode ? copied($0.key) : "")}"#
        }.joined()
        let unconverted = stored.filter { $0.state == "DEPOSITED" && $0.depositKeyId != nil }.count
        let plan = KernelAttemptPolicy.attemptsBeforeNextConsequence(failures: ledger.failures)
        return """
        {"state":"ACTIVE",\(mayExport.map { "\"mayExport\":\($0)," } ?? "")\(alertPosition.map { "\"alertPosition\":\($0)," } ?? "")"vaultId":"\(vaultId)","epoch":\(epoch),"ready":true,\(tries),
         "nextConsequence":"\(plan.consequence.rawValue)","nextPauseMs":\(plan.lockFor * 1_000),"supportedFolders":[\(supported)],
         "folders":[{"folder":"KEPT","ready":\(wrappedKeptKey != nil),"itemCount":\(count(in: "KEPT"))}\(separated)],
         "categories":[\(categories.joined(separator: ","))],
         "deposit":{"available":\(available),"requiresCode":\(setting.requiresCode),"settingVersion":\(setting.version),
                    "unconverted":\(unconverted),"folders":[\(folders.joined(separator: ","))]}}
        """
    }

    /// Ce qu'une passerelle récente dit de la copie d'un dossier à code propre.
    private func copied(_ folder: String) -> String { recovers ? #","recoverable":\#(copies[folder] != nil)"# : "" }

    /// Le compte tel que l'état et un code refusé le disent.
    private var tries: String {
        let until = ledger.lockedUntil.map { #","lockedUntil":"\#($0.ISO8601Format())""# } ?? ""
        let left = KernelAttemptPolicy.attemptsBeforeNextConsequence(failures: ledger.failures).attempts
        let isLast = !ledger.isErased && KernelAttemptPolicy.nextFailureDestroys(failures: ledger.failures)
        return #""consecutiveFailures":\#(ledger.failures),"attemptsBeforeNextConsequence":\#(left),"nextFailureDestroys":\#(isLast)\#(until)"#
    }

    private func count(in folder: String) -> Int { stored.filter { $0.folder == folder && $0.state != "PENDING" }.count }

    /// Rend les clés de dossier telles que reçues, comme la passerelle (#26438).
    private static func trial(_ wrapped: Any?, folders: Any? = nil) -> (Int, Data) {
        let received = folders.flatMap { try? JSONSerialization.data(withJSONObject: $0) }.map { #","categories":\#(String(decoding: $0, as: UTF8.self))"# } ?? ""
        return ok(#"{"wrappedKey":"\#(wrapped as? String ?? "")","loginResponse":"r","trialToken":"t","expiresAt":"2099-01-01T00:00:00.000Z"\#(received)}"#)
    }

    private func setUp(_ step: String, _ json: [String: Any]) throws -> (Int, Data) {
        guard step == "finish" else { return Self.ok(#"{"registrationResponse":"r","epoch":\#(epoch)}"#) }
        let export = try XCTUnwrap(exports[Self.code])
        masterKey = try KernelCrypto.unwrapMasterKey(XCTUnwrap(json["wrappedMasterKey"] as? String), kek: KernelCrypto.kek(exportKey: export, target: "VAULT"))
        for entry in json["categories"] as? [[String: String]] ?? [] {
            let folder = try XCTUnwrap(entry["category"])
            folderKeys[folder] = try KernelCrypto.unwrapCategoryKey(XCTUnwrap(entry["wrappedKey"]), with: masterKey, category: folder)
        }
        isCreated = true
        return Self.ok(try grant(for: "VAULT"))
    }

    private func unlock(_ step: String, _ json: [String: Any]) throws -> (Int, Data) {
        guard step != "start" else { return startTry(for: json["target"] as? String ?? "") }
        attempts.append(json)
        guard let held = heldTry, held.until > Date(), held.loginId == json["loginId"] as? String else { return Self.refusal(409, "KERNEL_NO_ATTEMPT") }
        heldTry = nil
        // Seul le code du Kernel se compte ; celui d'un dossier est dit faux, sans plus (#26902).
        let isCounted = held.target == "VAULT" || !recovers
        guard step == "finish" else { return isCounted ? wrongCode() : Self.wrongFolderCode }
        if isCounted { ledger = (0, nil, false) }
        recovering = recovers && held.target == "VAULT" ? json["recover"] as? String : nil
        return Self.ok(try grant(for: held.target))
    }

    private func startTry(for target: String) -> (Int, Data) {
        if let held = heldTry, held.until > Date() {
            let body = #"{"success":false,"error":"non","code":"KERNEL_ATTEMPT_IN_PROGRESS","retryAt":"\#(held.until.ISO8601Format())"}"#
            return (409, Data(body.utf8))
        }
        let started = (loginId: UUID().uuidString, target: target, until: Date().addingTimeInterval(120))
        heldTry = started
        return Self.ok(#"{"loginId":"\#(started.loginId)","loginResponse":"r","expiresAt":"\#(started.until.ISO8601Format())"}"#)
    }

    private static var wrongFolderCode: (Int, Data) {
        let left = KernelAttemptPolicy.attemptsBeforeNextConsequence(failures: 0).attempts
        return (403, Data(#"{"success":false,"error":"non","code":"KERNEL_WRONG_CODE","destroyed":false,"consecutiveFailures":0,"lockedUntil":null,"attemptsBeforeNextConsequence":\#(left),"nextFailureDestroys":false}"#.utf8))
    }

    private func wrongCode() -> (Int, Data) {
        let next = ledger.failures + 1, outcome = KernelAttemptPolicy.outcome(afterFailures: next)
        let until = outcome.lockFor > 0 ? Date(timeIntervalSince1970: (Date().timeIntervalSince1970 + outcome.lockFor).rounded()) : nil
        ledger = (next, until, outcome.destroy)
        return (403, Data(#"{"success":false,"error":"non","code":"KERNEL_WRONG_CODE","destroyed":\#(outcome.destroy),\#(tries)}"#.utf8))
    }

    private func grant(for target: String) throws -> String {
        let own = Set(ownCodes.map(\.rawValue))
        let opened = target == "VAULT" ? Set(folderKeys.keys).union(["KEPT"]).subtracting(own) : [target]
        let served = String(decoding: try JSONEncoder().encode(pairs.values.filter { opened.contains($0.folder) }), as: UTF8.self)
        let deposit = """
        {"vaultId":"\(vaultId)","epoch":\(epoch),"requiresCode":\(setting.requiresCode),
         "settingSeal":\(setting.seal.map { "\"\($0)\"" } ?? "null"),"settingVersion":\(setting.version),"keys":\(served)}
        """
        let head = #""sessionToken":"session-1","expiresAt":"2099-01-01T00:00:00.000Z","epoch":\#(epoch),"target":"\#(target)""#
        if let own = apart?[target] {
            return #"{\#(head),"categories":[],"folders":[{"folder":"\#(target)","wrappedKey":"\#(own.wrappedKey)"\#(copied(target))}],"deposit":\#(deposit)}"#
        }
        guard target == "VAULT" else {
            let export = try XCTUnwrap(exports[Self.ownCode])
            let wrapping = KernelCrypto.ownCategoryWrappingKey(masterKey: masterKey, categoryExportKey: export, category: target)
            let wrapped = try ownWrapped[target] ?? KernelCrypto.wrapCategoryKey(XCTUnwrap(folderKeys[target]), with: wrapping, category: target)
            return #"{\#(head),"categories":[{"category":"\#(target)","mode":"OWN_CODE","wrappedKey":"\#(wrapped)"\#(copied(target))}],"deposit":\#(deposit)}"#
        }
        let categories = try folderKeys.map { folder, key in
            guard !own.contains(folder) else { return #"{"category":"\#(folder)","mode":"OWN_CODE","wrappedKey":null}"# }
            return #"{"category":"\#(folder)","mode":"INHERITED","wrappedKey":"\#(try KernelCrypto.wrapCategoryKey(key, with: masterKey, category: folder))"}"#
        }
        let export = try XCTUnwrap(exports.first { $0.key != Self.ownCode && $0.key != Self.nextOwnCode }?.value)
        let master = try KernelCrypto.wrapMasterKey(masterKey, kek: KernelCrypto.kek(exportKey: export, target: "VAULT"))
        let kept = wrappedKeptKey.map { #","folders":[{"folder":"KEPT","wrappedKey":"\#($0)"}]"# } ?? ""
        let recovery = recovering.flatMap { folder in copies[folder].map { #","recovery":{"folder":"\#(folder)","recoveryKey":"\#($0)"}"# } } ?? ""
        return #"{\#(head),"wrappedMasterKey":"\#(master)","categories":[\#(categories.joined(separator: ","))]\#(kept)\#(recovery),"deposit":\#(deposit)}"#
    }

    private func keepPair(_ json: [String: Any]) throws -> (Int, Data) {
        let publicKey = json["publicKey"] as? String ?? "", folder = json["folder"] as? String ?? ""
        let own = KernelDepositPair(folder: folder, keyId: KernelCrypto.depositKeyId(of: try KernelCrypto.decode(publicKey)),
                                    publicKey: publicKey, sealedPrivateKey: json["sealedPrivateKey"] as? String ?? "")
        let kept = pairs[folder] ?? own
        pairs[folder] = kept
        return Self.ok(String(decoding: try JSONEncoder().encode(kept), as: UTF8.self))
    }

    // MARK: - Un ajout sans code

    private func deposit(_ method: String, _ steps: [String], _ json: [String: Any], _ body: Data, _ token: String?) throws -> (Int, Data) {
        if steps.count == 3 { return startDeposit(json) }
        if steps[3] == "unconverted" { return Self.ok(waiting(json)) }
        if steps[3] == "convert" { return convert(json) }
        guard let index = stored.firstIndex(where: { $0.id == steps[3] }), let token, stored[index].token == token else {
            return Self.refusal(403, "KERNEL_DEPOSIT_TOKEN_INVALID")
        }
        if setting.requiresCode { return Self.refusal(403, "KERNEL_DEPOSIT_CODE_REQUIRED") }
        switch method {
        case "PUT": stored[index].parts[Int(steps[5]) ?? 0] = body
        case "DELETE": stored.remove(at: index)
        default:
            guard stored[index].parts.count == stored[index].partCount else { return Self.refusal(400, "KERNEL_INVALID_INPUT") }
            stored[index].state = "DEPOSITED"
            stored[index].token = nil
        }
        return Self.ok("{}")
    }

    private func startDeposit(_ json: [String: Any]) -> (Int, Data) {
        guard !setting.requiresCode else { return Self.refusal(403, "KERNEL_DEPOSIT_CODE_REQUIRED") }
        let folder = json["folder"] as? String ?? "", clientItemId = json["clientItemId"] as? String ?? ""
        let seal = json["depositSeal"] as? String
        guard json["epoch"] as? Int == epoch, let pair = pairs[folder], json["keyId"] as? String == pair.keyId else {
            return Self.refusal(409, "KERNEL_DEPOSIT_KEY_MISMATCH")
        }
        let token = UUID().uuidString
        if let index = stored.firstIndex(where: { $0.clientItemId == clientItemId }) {
            let known = stored[index]
            if known.state != "PENDING" { return Self.ok(#"{"id":"\#(known.id)","state":"\#(known.state)"}"#) }
            guard known.isDeposit, known.depositSeal == seal else { return Self.refusal(409, "KERNEL_DEPOSIT_IN_PROGRESS") }
            stored[index].token = token
            return Self.ok(#"{"id":"\#(known.id)","state":"PENDING","depositToken":"\#(token)"}"#)
        }
        var item = newItem(json, folder: folder, isDeposit: true)
        (item.depositSeal, item.depositKeyId, item.token) = (seal, pair.keyId, token)
        stored.append(item)
        return Self.ok(#"{"id":"\#(item.id)","state":"PENDING","depositToken":"\#(token)"}"#)
    }

    private func newItem(_ json: [String: Any], folder: String, isDeposit: Bool) -> Item {
        born += 1
        return Item(id: givesObjectIds ? String(format: "%024x", born) : "i\(born)", rank: born, clientItemId: json["clientItemId"] as? String ?? "", folder: folder, isDeposit: isDeposit,
                    manifest: json["encryptedManifest"] as? String ?? "", partCount: json["partCount"] as? Int ?? 1,
                    createdAt: "2026-12-24T10:\(String(format: "%02d", born % 60)):00.000Z")
    }

    private func waiting(_ json: [String: Any]) -> String {
        "[" + stored.filter { $0.state == "DEPOSITED" && $0.depositKeyId != nil }.map {
            #"{"id":"\#($0.id)","folder":"\#($0.folder)","clientItemId":"\#($0.clientItemId)","depositSeal":"\#($0.depositSeal ?? "")","depositKeyId":"\#($0.depositKeyId ?? "")","unreadable":false}"#
        }.joined(separator: ",") + "]"
    }

    private func convert(_ json: [String: Any]) -> (Int, Data) {
        for converted in json["items"] as? [[String: String]] ?? [] {
            guard let index = stored.firstIndex(where: { $0.id == converted["id"] }) else { continue }
            (stored[index].wrappedDek, stored[index].depositSeal, stored[index].depositKeyId) = (converted["wrappedDek"], nil, nil)
        }
        return Self.ok("{}")
    }

    // MARK: - Avec le code

    private func item(_ method: String, _ steps: [String], _ query: String, _ json: [String: Any], _ body: Data) throws -> (Int, Data) {
        guard steps.count > 3 else {
            if method == "POST" { return create(json) }
            let folder = query.components(separatedBy: "category=").last?.components(separatedBy: "&").first
            return list(stored.reversed().filter { $0.folder == folder && $0.state != "PENDING" }, query)
        }
        guard let index = stored.firstIndex(where: { $0.id == steps[3] }) else {
            return (400, Data(#"{"success":false,"error":"non","code":"KERNEL_INVALID_INPUT","reason":"not-found"}"#.utf8))
        }
        switch (method, steps.count) {
        case ("DELETE", _): stored.remove(at: index)
        case ("GET", 4): return Self.ok(row(stored[index]))
        case ("GET", _):
            guard let part = stored[index].parts[Int(steps[5]) ?? 0] else { return Self.refusal(404, "KERNEL_NOT_FOUND") }
            return (200, part)
        case _ where stored[index].isDeposit: return Self.refusal(400, "KERNEL_INVALID_INPUT")
        case ("PUT", _): stored[index].parts[Int(steps[5]) ?? 0] = body
        default: stored[index].state = "COMMITTED"
        }
        return Self.ok("{}")
    }

    /// La suite part de la dernière ligne servie, comme sur la vraie : ce qui part entre deux pages n'en décale aucune.
    private func list(_ items: [Item], _ query: String) -> (Int, Data) {
        let after = query.components(separatedBy: "cursor=").dropFirst().first.flatMap { Int($0.prefix(while: \.isNumber)) } ?? 0
        let left = after == 0 ? items : items.filter { $0.rank < after }
        let page = left.prefix(pageSize)
        let rows = page.map(row).joined(separator: ",")
        let isLast = left.count <= pageSize
        if isLast, turns > 0 { turns -= 1 } else if isLast { return Self.ok("[\(rows)]") }
        return (200, Data(#"{"success":true,"data":[\#(rows)],"pagination":{"nextCursor":"\#(isLast ? 0 : page.last?.rank ?? 0)"}}"#.utf8))
    }

    private func create(_ json: [String: Any]) -> (Int, Data) {
        let clientItemId = json["clientItemId"] as? String ?? ""
        if let known = stored.first(where: { $0.clientItemId == clientItemId }), !known.isDeposit || known.state != "PENDING" {
            return Self.ok(#"{"id":"\#(known.id)","state":"\#(known.state)","wrappedDek":"\#(known.isDeposit ? "" : known.wrappedDek ?? "")"}"#)
        }
        // Le code gagne : l'ajout sans code en cours cède sa place à une ligne neuve.
        stored.removeAll { $0.clientItemId == clientItemId }
        var item = newItem(json, folder: json["category"] as? String ?? "", isDeposit: false)
        item.wrappedDek = json["wrappedDek"] as? String
        stored.append(item)
        return Self.ok(#"{"id":"\#(item.id)","state":"PENDING","wrappedDek":"\#(item.wrappedDek ?? "")"}"#)
    }

    private func row(_ item: Item) -> String {
        var fields = [#""id":"\#(item.id)""#, #""clientItemId":"\#(item.clientItemId)""#, #""category":"\#(item.folder)""#, #""cipherSize":64"#,
                      #""partCount":\#(item.partCount)"#, #""encryptedManifest":"\#(item.manifest)""#, #""createdAt":"\#(item.createdAt)""#]
        if item.isDeposit { fields.append(#""origin":"deposit""#) }
        if let wrappedDek = item.wrappedDek { fields.append(#""wrappedDek":"\#(wrappedDek)""#) }
        if let seal = item.depositSeal, let keyId = item.depositKeyId {
            fields.append(#""depositSeal":"\#(seal)","depositKeyId":"\#(keyId)","unreadable":false"#)
        }
        return "{" + fields.joined(separator: ",") + "}"
    }
}

/// OPAQUE, réduit à ce qui compte ici : un code connu rend sa clé, un code faux ne rend rien.
struct KernelCodeDouble: KernelOpaqueClient {
    let gateway: KernelGatewayDouble

    func startRegistration(code: String) async throws -> (state: String, request: String) { (code, "q") }
    func finishRegistration(code: String, state: String, response: String) async throws -> (record: String, exportKey: String) { ("record", gateway.export(for: code)?.base64URLEncodedKernel() ?? "") }
    func startLogin(code: String) async throws -> (state: String, request: String) { (code, "q") }
    func finishLogin(code: String, state: String, response: String) async throws -> (finishRequest: String, exportKey: String)? {
        gateway.export(for: code).map { ("finish", $0.base64URLEncodedKernel()) }
    }
}

final class KernelDoubleProtocol: URLProtocol, @unchecked Sendable {
    private static let lock = NSLock()
    nonisolated(unsafe) private static var current: KernelGatewayDouble?

    static var gateway: KernelGatewayDouble? {
        get { lock.withLock { current } }
        set { lock.withLock { current = newValue } }
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        do {
            let (status, data, retryAfter) = try XCTUnwrap(Self.gateway).answer(request, body: Self.body(of: request))
            let url = try XCTUnwrap(request.url)
            var headers = ["Content-Type": "application/json"]
            headers["Retry-After"] = retryAfter.map(String.init)
            let response = try XCTUnwrap(HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers))
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: data)
            client?.urlProtocolDidFinishLoading(self)
        } catch {
            client?.urlProtocol(self, didFailWithError: error)
        }
    }

    override func stopLoading() {}

    /// `URLProtocol` vide `httpBody` au profit de `httpBodyStream`.
    private static func body(of request: URLRequest) -> Data {
        if let body = request.httpBody { return body }
        guard let stream = request.httpBodyStream else { return Data() }
        stream.open()
        defer { stream.close() }
        var data = Data()
        var buffer = [UInt8](repeating: 0, count: 64 * 1_024)
        while true {
            let count = stream.read(&buffer, maxLength: buffer.count)
            guard count > 0 else { return data }
            data.append(contentsOf: buffer.prefix(count))
        }
    }
}
