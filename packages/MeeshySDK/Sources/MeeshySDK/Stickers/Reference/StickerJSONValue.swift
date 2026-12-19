import Foundation

/// **Une valeur JSON telle que la lit `JSON.parse`** : ce que les juges d'une référence de sticker et d'un
/// manifeste de pack (#23141) reçoivent avant toute forme, pour la lire clé par clé comme le web la lit.
///
/// `unreadable` est ce que `JSONDecoder` refuse et que `JSON.parse` lit : un nombre hors des doubles, une
/// demi-paire de substitution, une liste ou un objet imbriqué à `maxDepth` niveaux. Il ne fait pas tomber
/// le document entier, seulement le champ qui le porte, et aucune forme ne l'admet. Elle ne s'écrit pas.
public enum StickerJSONValue: Hashable, Sendable, Codable {
    case null
    case bool(Bool)
    case number(Double)
    case string(String)
    case array([StickerJSONValue])
    case object([String: StickerJSONValue])
    case unreadable

    /// La profondeur, comptée depuis la racine du document décodé, où une liste ou un objet se lit
    /// illisible sans y descendre. Une référence ou un manifeste en porte une dizaine ; `JSONDecoder` en
    /// admet 512, et chaque niveau lu consomme la pile du fil qui décode : une référence reçue d'un autre
    /// utilisateur épuiserait celle d'un fil de travail.
    static let maxDepth = 64

    public init(from decoder: any Decoder) throws {
        let value = try decoder.singleValueContainer()
        if value.decodeNil() {
            self = .null
        } else if let flag = try? value.decode(Bool.self) {
            self = .bool(flag)
        } else if let number = try? value.decode(Double.self) {
            self = .number(number)
        } else if let text = try? value.decode(String.self) {
            self = .string(text)
        } else if decoder.codingPath.count >= Self.maxDepth {
            self = .unreadable
        } else if let elements = try? value.decode([StickerJSONValue].self) {
            self = .array(elements)
        } else if let fields = try? value.decode([String: StickerJSONValue].self) {
            self = .object(fields)
        } else {
            self = .unreadable
        }
    }

    public func encode(to encoder: any Encoder) throws {
        var value = encoder.singleValueContainer()
        switch self {
        case .null: try value.encodeNil()
        case .bool(let flag): try value.encode(flag)
        case .number(let number): try value.encode(number)
        case .string(let text): try value.encode(text)
        case .array(let elements): try value.encode(elements)
        case .object(let fields): try value.encode(fields)
        case .unreadable:
            throw EncodingError.invalidValue(self, .init(codingPath: encoder.codingPath,
                                                         debugDescription: "une valeur illisible ne s'écrit pas"))
        }
    }

    /// La valeur d'un champ d'un objet ; `nil` pour un champ absent ou une valeur qui n'est pas un objet.
    subscript(key: String) -> StickerJSONValue? {
        guard case .object(let fields) = self else { return nil }
        return fields[key]
    }

    /// Le plus grand entier qu'un double porte sans perte (`Number.MAX_SAFE_INTEGER`).
    static let maxSafeInteger = 9_007_199_254_740_991.0

    /// Un entier sûr de `range`, comme `z.int()` puis ses bornes l'admettent.
    func integer(in range: ClosedRange<Int>) -> Int? {
        guard case .number(let number) = self, number.isFinite, number.rounded(.towardZero) == number,
              abs(number) <= Self.maxSafeInteger else { return nil }
        let integer = Int(number)
        return range.contains(integer) ? integer : nil
    }
}
