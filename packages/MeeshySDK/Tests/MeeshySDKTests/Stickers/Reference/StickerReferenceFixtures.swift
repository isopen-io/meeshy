import Foundation
@testable import MeeshySDK

/// Les fichiers de vecteurs PARTAGÉS avec le web et Android (#23141, #23147),
/// lus à leur place dans le dépôt : `packages/shared/fixtures/`. Aucune copie.
enum StickerReferenceFixtures {

    static let repoRoot: URL = {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<7 { url.deleteLastPathComponent() }
        return url
    }()

    static func url(_ repoRelativePath: String) -> URL {
        repoRoot.appendingPathComponent(repoRelativePath)
    }

    static func decode<Value: Decodable>(_ type: Value.Type, from repoRelativePath: String) throws -> Value {
        try JSONDecoder().decode(type, from: Data(contentsOf: url(repoRelativePath)))
    }

    /// `[["a9", "a9"], ["2600", "27bf"]]` : des plages de points de code en hexadécimal, bornes comprises.
    static func ranges(_ pairs: [[String]]) -> [ClosedRange<UInt32>] {
        pairs.compactMap { pair in
            guard pair.count == 2, let from = UInt32(pair[0], radix: 16), let to = UInt32(pair[1], radix: 16), from <= to else {
                return nil
            }
            return from...to
        }
    }

    static func points(_ hexes: [String]) -> Set<UInt32> {
        Set(hexes.compactMap { UInt32($0, radix: 16) })
    }

    /// La valeur JSON telle que l'écrirait la loi TS : `JSONEncoder` puis la lecture stricte.
    static func json<Value: Encodable>(_ value: Value) throws -> StickerJSONValue {
        try JSONDecoder().decode(StickerJSONValue.self, from: JSONEncoder().encode(value))
    }
}

/// Une opération de `patch` des vecteurs de manifeste : `{ set: chemin, value }` ou `{ delete: chemin }`.
struct StickerJSONPatch: Decodable, Sendable {
    let set: [StickerJSONValue]?
    let delete: [StickerJSONValue]?
    let value: StickerJSONValue?

    func applied(to root: StickerJSONValue) -> StickerJSONValue {
        if let set { return Self.setting(value ?? .null, at: set[...], in: root) }
        if let delete { return Self.deleting(at: delete[...], in: root) }
        return root
    }

    private static func setting(_ value: StickerJSONValue, at path: ArraySlice<StickerJSONValue>,
                                in node: StickerJSONValue) -> StickerJSONValue {
        guard let head = path.first else { return value }
        let rest = path.dropFirst()
        switch (node, head) {
        case (.object(var fields), .string(let key)):
            fields[key] = setting(value, at: rest, in: fields[key] ?? .null)
            return .object(fields)
        case (.array(var elements), .number(let number)):
            let index = Int(number)
            if index == elements.count {
                elements.append(setting(value, at: rest, in: .null))
            } else if elements.indices.contains(index) {
                elements[index] = setting(value, at: rest, in: elements[index])
            }
            return .array(elements)
        default:
            return node
        }
    }

    private static func deleting(at path: ArraySlice<StickerJSONValue>, in node: StickerJSONValue) -> StickerJSONValue {
        guard let head = path.first else { return node }
        let rest = path.dropFirst()
        switch (node, head) {
        case (.object(var fields), .string(let key)):
            if rest.isEmpty {
                fields[key] = nil
            } else if let child = fields[key] {
                fields[key] = deleting(at: rest, in: child)
            }
            return .object(fields)
        case (.array(var elements), .number(let number)):
            let index = Int(number)
            guard !rest.isEmpty, elements.indices.contains(index) else { return node }
            elements[index] = deleting(at: rest, in: elements[index])
            return .array(elements)
        default:
            return node
        }
    }
}
