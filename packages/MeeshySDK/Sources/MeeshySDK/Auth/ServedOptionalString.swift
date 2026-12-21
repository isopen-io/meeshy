import Foundation

/// Une chaîne optionnelle qui se souvient si la réponse DÉCLARAIT sa clé (#22061).
///
/// Le décodage synthétisé confond une clé absente (un ancien serveur, un `?fields=` qui l'exclut) et une clé servie à
/// `null` (la valeur a été effacée). Pour la ville de mon compte, les deux disent l'inverse : l'une garde ce que je
/// tiens, l'autre l'efface. `wasServed` les sépare ; une valeur construite en mémoire n'est servie que si elle porte
/// quelque chose, donc une copie ne fabrique jamais un effacement. L'écriture rend la même forme : `null` servi
/// s'écrit `null`, une clé absente reste absente.
@propertyWrapper
public struct ServedOptionalString: Codable, Sendable, Hashable {
    public var wrappedValue: String?
    public let wasServed: Bool

    public var projectedValue: ServedOptionalString { self }

    public init(wrappedValue: String?) {
        self.wrappedValue = wrappedValue
        self.wasServed = wrappedValue != nil
    }

    init(served value: String?) {
        self.wrappedValue = value
        self.wasServed = true
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        self.init(served: container.decodeNil() ? nil : try container.decode(String.self))
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(wrappedValue)
    }
}

public extension KeyedDecodingContainer {
    func decode(_ type: ServedOptionalString.Type, forKey key: Key) throws -> ServedOptionalString {
        guard contains(key) else { return ServedOptionalString(wrappedValue: nil) }
        return ServedOptionalString(served: try decodeIfPresent(String.self, forKey: key))
    }
}

public extension KeyedEncodingContainer {
    mutating func encode(_ value: ServedOptionalString, forKey key: Key) throws {
        guard value.wasServed else { return }
        try encode(value.wrappedValue, forKey: key)
    }
}
