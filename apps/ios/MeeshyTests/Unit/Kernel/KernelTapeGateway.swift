import CryptoKit
import Foundation
@testable import MeeshySDK

/// Une passerelle du Kernel en mémoire, sous le VRAI `KernelService` : chaque requête est lue sur le fil, telle que
/// l'app l'envoie. Son relevé tient, dans l'ordre, la méthode, l'adresse et les clés du corps JSON.
final class KernelTapeGateway: @unchecked Sendable {
    struct Vault {
        let exportKey: Data
        let masterKey: SymmetricKey
        let categoryKeys: [KernelCategory: SymmetricKey]
        /// Les dossiers à code propre, enveloppés sous ce même code.
        let ownCodes: Set<KernelCategory>

        init(ownCodes: Set<KernelCategory> = []) {
            exportKey = Data((0..<64).map { UInt8($0) })
            masterKey = KernelCrypto.randomKey()
            categoryKeys = Dictionary(uniqueKeysWithValues: KernelCategory.allCases.map { ($0, KernelCrypto.randomKey()) })
            self.ownCodes = ownCodes
        }
    }

    let vault: Vault
    /// Le bloc `deposit` de l'état et celui de l'accord ; `nil` : une passerelle qui ne connaît pas les dépôts.
    private let depositStatus: String?
    private let depositGrant: String?
    private let lock = NSLock()
    private var recorded: [String] = []
    private var items: [String: (id: String, state: String)] = [:]
    private var refusedUploads = 0

    init(vault: Vault = Vault(), depositStatus: String? = nil, depositGrant: String? = nil) {
        self.vault = vault
        self.depositStatus = depositStatus
        self.depositGrant = depositGrant
    }

    /// Le relevé, dans l'ordre d'arrivée.
    var tape: [String] { locked { recorded } }

    /// La prochaine part n'arrive pas : le réseau est coupé.
    func cutNextUpload() { locked { refusedUploads += 1 } }

    /// Un service qui ne parle qu'à cette passerelle.
    func service() -> KernelService {
        KernelTapeProtocol.gateway = self
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [KernelTapeProtocol.self]
        let api = APIClient(urlSession: URLSession(configuration: configuration))
        api.setTokens(auth: "jeton-du-compte", anonymous: nil)
        let defaults = UserDefaults(suiteName: "kernel-tape-\(UUID().uuidString)") ?? .standard
        // Son propre lancement : partagé, « première ouverture » dépendrait des suites passées avant celle-ci.
        return KernelService(api: api, capabilities: GatewayCapabilityMemory(defaults: defaults), openings: KernelOpenings())
    }

    private func locked<T>(_ body: () throws -> T) rethrows -> T {
        lock.lock()
        defer { lock.unlock() }
        return try body()
    }

    // MARK: - Répondre

    fileprivate func answer(_ request: URLRequest) throws -> Data {
        let url = try request.url.orThrow()
        let path = url.path.components(separatedBy: "/api/v1").last ?? url.path
        let method = request.httpMethod ?? "GET"
        let body = request.bodyBytes
        let json = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any]
        return try locked {
            recorded.append(Self.line(method, path, url.query, json, body))
            let served = try data(for: method, path, json ?? [:])
            return Data("{\"success\":true,\"data\":\(served)}".utf8)
        }
    }

    private static func line(_ method: String, _ path: String, _ query: String?, _ json: [String: Any]?, _ body: Data) -> String {
        let place = "\(method) \(path)" + (query.map { "?\($0)" } ?? "")
        if let json { return "\(place) {\(json.keys.sorted().joined(separator: ","))}" }
        return body.isEmpty ? place : "\(place) <octets>"
    }

    private func data(for method: String, _ path: String, _ json: [String: Any]) throws -> String {
        switch (method, path) {
        case ("GET", "/me/kernel"): return status
        case ("POST", "/me/kernel/unlock/start"):
            return #"{"loginId":"\#(json["target"] as? String ?? "")","loginResponse":"r","expiresAt":"2099-01-01T00:00:00.000Z"}"#
        case ("POST", "/me/kernel/unlock/finish"): return try grant(for: json["loginId"] as? String ?? "")
        case ("POST", "/me/kernel/folders"): return #"{"wrappedKey":"\#(json["wrappedKey"] as? String ?? "")"}"#
        case ("POST", "/me/kernel/items"): return created(json)
        case ("GET", "/me/kernel/items"): return "[]"
        case ("PUT", _):
            guard refusedUploads == 0 else {
                refusedUploads -= 1
                throw URLError(.timedOut)
            }
            return "{}"
        case ("POST", let path) where path.hasSuffix("/commit"):
            for (key, item) in items where path.contains("/\(item.id)/") { items[key]?.state = "COMMITTED" }
            return "{}"
        default: return "{}"
        }
    }

    private func created(_ json: [String: Any]) -> String {
        let clientItemId = json["clientItemId"] as? String ?? ""
        let item = items[clientItemId] ?? (id: "i\(items.count + 1)", state: "PENDING")
        items[clientItemId] = item
        return #"{"id":"\#(item.id)","state":"\#(item.state)","wrappedDek":"\#(json["wrappedDek"] as? String ?? "")"}"#
    }

    private var status: String {
        let categories = KernelCategory.allCases.map {
            #"{"category":"\#($0.rawValue)","mode":"\#(vault.ownCodes.contains($0) ? "OWN_CODE" : "INHERITED")","itemCount":0}"#
        }
        return """
        {"state":"ACTIVE","vaultId":"\(Self.vaultId)","epoch":1,"ready":true,"consecutiveFailures":0,"attemptsBeforeNextConsequence":3,
         "nextConsequence":"pause","nextPauseMs":3600000,"nextFailureDestroys":false,"supportedFolders":["KEPT"],
         "folders":[{"folder":"KEPT","ready":false,"itemCount":0}],"categories":[\(categories.joined(separator: ","))]
         \(depositStatus.map { ",\"deposit\":\($0)" } ?? "")}
        """
    }

    private func grant(for target: String) throws -> String {
        let deposit = depositGrant.map { ",\"deposit\":\($0)" } ?? ""
        if let category = KernelCategory(rawValue: target) {
            let key = try vault.categoryKeys[category].orThrow()
            let wrapping = KernelCrypto.ownCategoryWrappingKey(masterKey: vault.masterKey, categoryExportKey: vault.exportKey, category: target)
            let wrapped = try KernelCrypto.wrapCategoryKey(key, with: wrapping, category: target)
            return """
            {"sessionToken":"session-1","expiresAt":"2099-01-01T00:00:00.000Z","epoch":1,"target":"\(target)",
             "categories":[{"category":"\(target)","mode":"OWN_CODE","wrappedKey":"\(wrapped)"}]\(deposit)}
            """
        }
        let categories = try vault.categoryKeys.map { category, key in
            guard !vault.ownCodes.contains(category) else { return #"{"category":"\#(category.rawValue)","mode":"OWN_CODE","wrappedKey":null}"# }
            let wrapped = try KernelCrypto.wrapCategoryKey(key, with: vault.masterKey, category: category.rawValue)
            return #"{"category":"\#(category.rawValue)","mode":"INHERITED","wrappedKey":"\#(wrapped)"}"#
        }
        let master = try KernelCrypto.wrapMasterKey(vault.masterKey, kek: KernelCrypto.kek(exportKey: vault.exportKey, target: "VAULT"))
        return """
        {"sessionToken":"session-1","expiresAt":"2099-01-01T00:00:00.000Z","epoch":1,"target":"VAULT",
         "wrappedMasterKey":"\(master)","categories":[\(categories.joined(separator: ","))]\(deposit)}
        """
    }

    static let vaultId = "0123456789abcdef01234567"
}

final class KernelTapeProtocol: URLProtocol, @unchecked Sendable {
    private static let lock = NSLock()
    nonisolated(unsafe) private static var current: KernelTapeGateway?

    static var gateway: KernelTapeGateway? {
        get { lock.withLock { current } }
        set { lock.withLock { current = newValue } }
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        do {
            let data = try Self.gateway.orThrow().answer(request)
            guard let url = request.url,
                  let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1",
                                                 headerFields: ["Content-Type": "application/json"]) else { throw URLError(.badURL) }
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: data)
            client?.urlProtocolDidFinishLoading(self)
        } catch {
            client?.urlProtocol(self, didFailWithError: error)
        }
    }

    override func stopLoading() {}
}

private extension Optional {
    func orThrow() throws -> Wrapped {
        guard let self else { throw URLError(.badServerResponse) }
        return self
    }
}

private extension URLRequest {
    /// `URLProtocol` vide `httpBody` au profit de `httpBodyStream`.
    var bodyBytes: Data {
        if let httpBody { return httpBody }
        guard let stream = httpBodyStream else { return Data() }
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
