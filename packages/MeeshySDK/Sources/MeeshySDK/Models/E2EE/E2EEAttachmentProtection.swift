import Foundation

/// **La protection d'une pièce, scellée avec elle** (#26446).
///
/// L'auteur la dit dans le pointeur que libsignal chiffre et authentifie, y
/// compris pour dire « rien ». Un serveur compromis réécrit la ligne qu'il sert,
/// jamais ceci. Un pointeur sans ce champ vient d'un client antérieur : sa
/// protection est INCONNUE, et la pièce se lit sans pouvoir sortir.
///
/// Miroir : `packages/shared/types/e2ee-attachment-protection.ts`. Vecteurs :
/// `packages/shared/fixtures/e2ee-content/attachment-protection.vectors.json`.
public struct E2EEAttachmentProtection: Codable, Equatable, Sendable {
    public let isViewOnce: Bool
    /// Le nombre d'ouvertures d'une vue unique ; `nil`, une seule.
    public let maxViewOnceCount: Int?
    public let isBlurred: Bool
    /// Les bits de `MessageEffectFlags`.
    public let effectFlags: UInt32

    private enum CodingKeys: String, CodingKey {
        case isViewOnce, maxViewOnceCount, isBlurred, effectFlags
    }

    private static let openings = 1...Int(Int32.max)

    /// Un nombre d'ouvertures SERVI se borne, il ne s'ignore pas : zéro ou moins vaut une seule, le plus strict.
    static func servedOpenings(_ count: Int?) -> Int? {
        count.map { min(max($0, openings.lowerBound), openings.upperBound) }
    }

    /// Un nombre d'ouvertures hors bornes ne s'écrit pas : une seule, le plus strict.
    public init(isViewOnce: Bool, maxViewOnceCount: Int? = nil, isBlurred: Bool, effectFlags: UInt32) {
        self.isViewOnce = isViewOnce
        self.maxViewOnceCount = maxViewOnceCount.flatMap { Self.openings.contains($0) ? $0 : nil }
        self.isBlurred = isBlurred
        self.effectFlags = effectFlags
    }

    public init(from decoder: Decoder) throws {
        let fields = try decoder.container(keyedBy: CodingKeys.self)
        let openings = try fields.decodeIfPresent(Int.self, forKey: .maxViewOnceCount)
        guard openings.map({ Self.openings.contains($0) }) ?? true else {
            throw DecodingError.dataCorruptedError(forKey: .maxViewOnceCount, in: fields, debugDescription: "openings out of range")
        }
        self.init(
            isViewOnce: try fields.decode(Bool.self, forKey: .isViewOnce),
            maxViewOnceCount: openings,
            isBlurred: try fields.decode(Bool.self, forKey: .isBlurred),
            effectFlags: try fields.decode(UInt32.self, forKey: .effectFlags)
        )
    }

    /// Ce que l'auteur a armé pour cet envoi. Rien d'armé s'écrit aussi.
    public init(_ intent: MessageProtectionIntent) {
        self.init(
            isViewOnce: intent.isViewOnce,
            maxViewOnceCount: intent.isViewOnce ? intent.maxViewOnceCount : nil,
            isBlurred: intent.isBlurred,
            effectFlags: intent.lifecycleFlags.rawValue
        )
    }

    /// **L'union du scellé et de la ligne servie** : chaque restriction que dit
    /// l'un OU l'autre s'applique. Le serveur peut en ajouter une, jamais en lever
    /// une, ni relever le nombre d'ouvertures de l'auteur.
    public static func effective(sealed: E2EEAttachmentProtection?, served: E2EEAttachmentProtection) -> E2EEAttachmentProtection {
        let flags = MessageEffectFlags(rawValue: (sealed?.effectFlags ?? 0) | served.effectFlags)
        let isViewOnce = sealed?.isViewOnce == true || served.isViewOnce || flags.contains(.viewOnce)
        let isBlurred = sealed?.isBlurred == true || served.isBlurred || flags.contains(.blurred)
        let sealedOpenings = sealed.flatMap { $0.declaresViewOnce ? $0.maxViewOnceCount ?? 1 : nil }
        return E2EEAttachmentProtection(
            isViewOnce: isViewOnce,
            maxViewOnceCount: isViewOnce ? [sealedOpenings, served.maxViewOnceCount].compactMap { $0 }.min() : nil,
            isBlurred: isBlurred,
            effectFlags: flags.union(isViewOnce ? .viewOnce : []).union(isBlurred ? .blurred : []).rawValue
        )
    }

    private var declaresViewOnce: Bool {
        isViewOnce || MessageEffectFlags(rawValue: effectFlags).contains(.viewOnce)
    }
}

public extension MeeshyMessageAttachment {
    /// Ce que la ligne servie annonce de cette pièce.
    var servedProtection: E2EEAttachmentProtection {
        E2EEAttachmentProtection(
            isViewOnce: isViewOnce, maxViewOnceCount: E2EEAttachmentProtection.servedOpenings(maxViewOnceCount),
            isBlurred: isBlurred, effectFlags: effectFlags ?? 0
        )
    }

    /// Cette pièce, sous l'union de la protection scellée et de la ligne servie.
    func protected(bySealed sealed: E2EEAttachmentProtection?, served row: MeeshyMessageAttachment?) -> MeeshyMessageAttachment {
        let effective = E2EEAttachmentProtection.effective(sealed: sealed, served: (row ?? self).servedProtection)
        var piece = self
        piece.isViewOnce = effective.isViewOnce
        piece.maxViewOnceCount = effective.maxViewOnceCount
        piece.viewOnceCount = row?.viewOnceCount ?? viewOnceCount
        piece.isBlurred = effective.isBlurred
        piece.effectFlags = effective.effectFlags == 0 ? nil : effective.effectFlags
        piece.sealedProtectionUnknown = sealed == nil ? true : nil
        return piece
    }
}
