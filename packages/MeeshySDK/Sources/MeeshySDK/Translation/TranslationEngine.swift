import Foundation

public enum TranslationEngine: String, CaseIterable, Codable, Sendable {
    case device, meeshy
}

/// La loi du moteur : qui traduit, et ce qu'on a le droit d'envoyer (#26311).
///
/// Miroir de `packages/shared/utils/translation-engine.ts`, qui fait foi ;
/// vecteurs `fixtures/reading-modes/translation-engine.vectors.json`. Déjà
/// disponible, puis l'appareil, puis Meeshy. Un contenu protégé ou chiffré de
/// bout en bout ne part JAMAIS au serveur ; un mode de chiffrement inconnu se lit
/// comme le bout en bout.
public enum TranslationEngineDecision: Equatable, Sendable {
    case available
    case device(asksDownload: Bool, keepsResult: Bool)
    case meeshy
    case none(Refusal)

    public enum Refusal: String, CaseIterable, Sendable {
        case deleted, protected, encrypted, offline
    }

    public enum DeviceCapability: String, Sendable {
        case ready, download, declined, unsupported
    }

    public struct Input: Equatable, Sendable {
        public var available: Bool
        /// Le mode automatique ne demande jamais un téléchargement ; un geste, oui.
        public var automatic: Bool
        public var encryptionMode: String?
        public var isProtected: Bool
        public var isDeleted: Bool
        public var device: DeviceCapability
        public var isOnline: Bool

        public init(available: Bool, automatic: Bool, encryptionMode: String?, isProtected: Bool, isDeleted: Bool, device: DeviceCapability, isOnline: Bool) {
            self.available = available
            self.automatic = automatic
            self.encryptionMode = encryptionMode
            self.isProtected = isProtected
            self.isDeleted = isDeleted
            self.device = device
            self.isOnline = isOnline
        }
    }

    private static let serverReadableModes: Set<String> = ["", "none", "server", "hybrid"]

    public static func serverMayRead(encryptionMode: String?) -> Bool {
        serverReadableModes.contains((encryptionMode ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased())
    }

    public static func resolve(_ input: Input) -> TranslationEngineDecision {
        if input.isDeleted { return .none(.deleted) }
        if input.available { return .available }

        let serverReads = serverMayRead(encryptionMode: input.encryptionMode)
        let mayLeaveDevice = serverReads && !input.isProtected
        let downloads = input.device == .download && !input.automatic && input.isOnline
        if input.device == .ready || downloads {
            return .device(asksDownload: input.device == .download, keepsResult: mayLeaveDevice)
        }
        guard mayLeaveDevice else { return .none(serverReads ? .protected : .encrypted) }
        return input.isOnline ? .meeshy : .none(.offline)
    }

    /// Un moteur peut-il recevoir une nouvelle demande ?
    public var mayRequest: Bool {
        switch self {
        case .device, .meeshy: true
        case .available, .none: false
        }
    }
}

/// La ligne de confidentialité : une seule, celle du moteur qui servira.
public enum TranslationPrivacyNote: String, CaseIterable, Sendable {
    case onDevice = "on-device"
    case meeshyServer = "meeshy-server"

    public init(engine: TranslationEngine) {
        self = engine == .device ? .onDevice : .meeshyServer
    }
}
