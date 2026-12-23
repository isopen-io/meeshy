import Foundation

/// **NOMMER UN AUTEUR, OU LE TAIRE** (#25964) — LOI PURE à trois miroirs,
/// contrat `docs/product/imager-vue-finale.md` § 7, vecteurs
/// `packages/shared/fixtures/imager/identity.vectors.json`.
///
/// La réponse et la citation ont chacune leur traitement. Sous un masque, le
/// peintre reçoit le mot « Anonyme » du catalogue, JAMAIS le nom : un flou se
/// défait, et la longueur d'une barre se devine.
public enum ImagerIdentity: String, CaseIterable, Codable, Sendable {
    case name, handle, anonymous, blur, strike, particles, hidden

    public static let `default`: ImagerIdentity = .name

    /// « Pseudo » ne s'offre que si l'auteur en a un.
    public static func offered(handle: String?) -> [ImagerIdentity] {
        allCases.filter { $0 != .handle || bare(handle) != nil }
    }

    /// L'auteur se reconnaît sur la carte : sans cela, ni avatar, ni pseudo, ni auteur du média.
    public var reveals: Bool { self == .name || self == .handle }

    public var mask: ImagerNameMask? {
        switch self {
        case .blur: return .blur
        case .strike: return .strike
        case .particles: return .particles
        case .name, .handle, .anonymous, .hidden: return nil
        }
    }

    /// Ce que le peintre reçoit — `nil` : aucun nom.
    public func painted(name: String, handle: String?, anonymousLabel: String) -> ImagerPaintedName? {
        switch self {
        case .hidden: return nil
        case .name: return ImagerPaintedName(text: name)
        case .handle: return ImagerPaintedName(text: Self.bare(handle).map { "@\($0)" } ?? name)
        case .anonymous, .blur, .strike, .particles: return ImagerPaintedName(text: anonymousLabel, mask: mask)
        }
    }

    /// Le traitement d'un format enregistré avant les traitements par bloc.
    public static func legacy(showAuthors: Bool, anonymized: Bool, usePseudonyms: Bool) -> ImagerIdentity {
        guard showAuthors else { return .hidden }
        if anonymized { return .anonymous }
        return usePseudonyms ? .handle : .name
    }

    /// Le bloc porte un nom qu'on ne reconnaît pas — l'anonymat d'avant les traitements par bloc.
    var isAnonymized: Bool { self != .hidden && !reveals }

    func shown(_ isShown: Bool) -> ImagerIdentity {
        guard isShown else { return .hidden }
        return self == .hidden ? .default : self
    }

    func anonymized(_ isAnonymized: Bool) -> ImagerIdentity {
        guard self != .hidden else { return self }
        if isAnonymized { return reveals ? .anonymous : self }
        return reveals ? self : .default
    }

    func handled(_ usesHandle: Bool) -> ImagerIdentity {
        guard reveals else { return self }
        return usesHandle ? .handle : .name
    }

    static func bare(_ handle: String?) -> String? {
        let bare = String((handle ?? "").trimmingCharacters(in: .whitespacesAndNewlines).drop { $0 == "@" })
        return bare.isEmpty ? nil : bare
    }
}

public enum ImagerNameMask: String, CaseIterable, Codable, Sendable {
    case blur, strike, particles
}

public struct ImagerPaintedName: Equatable, Sendable {
    public let text: String
    public let mask: ImagerNameMask?

    public init(text: String, mask: ImagerNameMask? = nil) {
        self.text = text
        self.mask = mask
    }
}

/// Un grain du masque « Particules », dans le cadre du nom.
public struct ImagerGrain: Equatable, Sendable {
    public let x: Double
    public let y: Double
    public let radius: Double
    public let alpha: Double

    /// Le même semis à chaque peinture : l'aperçu et l'export se ressemblent.
    public static func scattered(width: Double, height: Double) -> [ImagerGrain] {
        let count = Int(min(400, max(24, (width * height / 40 + 0.5).rounded(.down))))
        var state = 7
        func next() -> Double {
            state = state * 48271 % 2_147_483_647
            return Double(state) / 2_147_483_647
        }
        return (0..<count).map { _ in
            let x = next() * width
            let y = next() * height
            let radius = (0.03 + 0.05 * next()) * height
            return ImagerGrain(x: x, y: y, radius: radius, alpha: 0.35 + 0.65 * next())
        }
    }
}
