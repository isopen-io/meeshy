import Foundation
import os

/// Une famille de routes qu'une passerelle peut ne pas encore servir : un
/// client plus récent que son serveur (#22601) n'en montre pas l'entrée.
public enum GatewayCapability: String, CaseIterable, Codable, Sendable {
    case mediaLibrary
    case kernel
    /// `POST /conversations/:id/receipts` (#26650).
    case receipts
    /// `GET /social/posts?scope=…` (#26655).
    case socialPosts
    /// `GET /me/device/settings` (#26646).
    case deviceSettings
    /// `GET /relations/:userId/settings?include=…` (#26646).
    case personSettings

    private static let prefixes: [(prefix: String, capability: GatewayCapability)] = [
        (MeEndpoint.mediaLibrary.path, .mediaLibrary),
        (MeEndpoint.kernel.path, .kernel),
    ]

    public static func of(path: String) -> GatewayCapability? {
        prefixes.first { entry in
            path == entry.prefix || path.hasPrefix(entry.prefix + "/")
        }?.capability
    }
}

public enum GatewayCapabilityVerdict: String, Codable, Sendable {
    case unknown
    case served
    case absent
}

/// Le 404 de ROUTE de Fastify (`Route GET:/… not found`) : la route n'est pas
/// montée. Un 404 métier (« élément introuvable ») ne dit rien du serveur.
public enum GatewayRouteAbsence {
    private struct FastifyNotFound: Decodable {
        let message: String
        let statusCode: Int
    }

    public static func isRouteAbsent(status: Int, body: Data) -> Bool {
        guard status == 404,
              let parsed = try? JSONDecoder().decode(FastifyNotFound.self, from: body) else { return false }
        return parsed.statusCode == 404 && parsed.message.hasPrefix("Route ") && parsed.message.hasSuffix(" not found")
    }

    /// Le même 404, tel que le transport le lève : la phrase de Fastify nomme le verbe ET l'adresse, celle d'un
    /// refus métier jamais.
    public static func isRouteAbsent(_ error: any Error) -> Bool {
        guard case MeeshyError.server(statusCode: 404, let message) = error else { return false }
        return message.hasPrefix("Route ") && message.contains(":/") && message.hasSuffix(" not found")
    }
}

/// Ce que chaque serveur sert, appris des réponses des appels RÉELS, sans
/// sonde de plus. Clé = l'origine du serveur : un autre n'en hérite pas.
/// Une absence expire, pour qu'une route déployée depuis soit revue.
public final class GatewayCapabilityMemory: Sendable {
    public static let shared = GatewayCapabilityMemory()
    public static let didChange = Notification.Name("meeshy.gatewayCapabilityMemory.didChange")
    public static let absenceLifetime: TimeInterval = 6 * 3600

    private struct Entry: Codable {
        let verdict: GatewayCapabilityVerdict
        let at: Date
    }

    private struct Store {
        let defaults: UserDefaults
        var entries: [String: [GatewayCapability: Entry]]
    }

    private static let storageKey = "meeshy.gatewayCapabilities.v1"
    private let store: OSAllocatedUnfairLock<Store>
    private let now: @Sendable () -> Date

    public init(defaults: UserDefaults = .standard, now: @escaping @Sendable () -> Date = { Date() }) {
        let entries = defaults.data(forKey: Self.storageKey)
            .flatMap { try? JSONDecoder().decode([String: [GatewayCapability: Entry]].self, from: $0) } ?? [:]
        self.store = OSAllocatedUnfairLock(uncheckedState: Store(defaults: defaults, entries: entries))
        self.now = now
    }

    public static func origin(ofAPIBaseURL apiBaseURL: String) -> String {
        MeeshyConfig.origin(ofAPIBaseURL: apiBaseURL)
    }

    public static var currentOrigin: String { origin(ofAPIBaseURL: MeeshyConfig.shared.apiBaseURL) }

    public func verdict(_ capability: GatewayCapability, origin: String = GatewayCapabilityMemory.currentOrigin) -> GatewayCapabilityVerdict {
        let entry = store.withLockUnchecked { $0.entries[origin]?[capability] }
        guard let entry else { return .unknown }
        guard entry.verdict == .absent else { return entry.verdict }
        return now().timeIntervalSince(entry.at) < Self.absenceLifetime ? .absent : .unknown
    }

    /// Une entrée se montre tant que son absence n'est pas CONNUE.
    public func isOffered(_ capability: GatewayCapability, origin: String = GatewayCapabilityMemory.currentOrigin) -> Bool {
        verdict(capability, origin: origin) != .absent
    }

    /// Une route qui répond (même par un refus d'authentification) est montée ;
    /// un 404 de route ne l'est pas ; le reste (5xx, hors ligne) n'apprend rien.
    public func observe(_ capability: GatewayCapability, origin: String, status: Int, body: Data) {
        guard let learned = Self.verdict(status: status, body: body) else { return }
        record(learned, for: capability, origin: origin)
    }

    /// Une absence constatée par l'appelant lui-même (`GatewayRouteAbsence.isRouteAbsent(_:)`).
    public func learnAbsence(of capability: GatewayCapability, origin: String) {
        record(.absent, for: capability, origin: origin)
    }

    private static func verdict(status: Int, body: Data) -> GatewayCapabilityVerdict? {
        if GatewayRouteAbsence.isRouteAbsent(status: status, body: body) { return .absent }
        if (200...299).contains(status) || status == 401 || status == 403 { return .served }
        return nil
    }

    private func record(_ verdict: GatewayCapabilityVerdict, for capability: GatewayCapability, origin: String) {
        let at = now()
        let changed = store.withLockUnchecked { store -> Bool in
            let previous = store.entries[origin]?[capability]?.verdict
            store.entries[origin, default: [:]][capability] = Entry(verdict: verdict, at: at)
            if let encoded = try? JSONEncoder().encode(store.entries) { store.defaults.set(encoded, forKey: Self.storageKey) }
            return previous != verdict
        }
        guard changed else { return }
        NotificationCenter.default.post(name: Self.didChange, object: self)
    }
}
