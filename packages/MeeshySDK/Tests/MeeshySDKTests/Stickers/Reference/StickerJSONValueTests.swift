import Foundation
import Testing
@testable import MeeshySDK

/// **Une valeur JSON reçue ne fait pas tomber le fil qui la lit (#23141)** : une référence de sticker vient
/// d'un autre utilisateur, chiffrée de bout en bout ou non, et `JSONDecoder` admet 512 niveaux
/// d'imbrication. Chaque niveau lu consomme la pile du fil qui décode ; au-delà de `maxDepth`, la valeur se
/// lit illisible sans y descendre, comme toute valeur qu'aucune forme n'admet.
@Suite("StickerJSONValue — une valeur reçue se lit sans épuiser la pile")
struct StickerJSONValueTests {

    static let arrays = (open: "[", close: "]")
    static let objects = (open: "{\"a\":", close: "}")

    static func nested(depth: Int, open: String, close: String) -> Data {
        Data((String(repeating: open, count: depth) + "1" + String(repeating: close, count: depth)).utf8)
    }

    /// La feuille d'une valeur faite d'un seul chemin, et sa profondeur.
    static func leaf(of value: StickerJSONValue, depth: Int = 0) -> (depth: Int, value: StickerJSONValue) {
        switch value {
        case .array(let elements) where elements.count == 1:
            return leaf(of: elements[0], depth: depth + 1)
        case .object(let fields) where fields.count == 1:
            guard let only = fields.values.first else { return (depth, value) }
            return leaf(of: only, depth: depth + 1)
        default:
            return (depth, value)
        }
    }

    /// Le travail, sur un fil secondaire à la pile d'un fil de travail ordinaire (512 Kio).
    static func onSecondaryThread(_ work: @escaping @Sendable () -> Bool) async -> Bool {
        await withCheckedContinuation { continuation in
            let thread = Thread { continuation.resume(returning: work()) }
            thread.stackSize = 512 * 1024
            thread.start()
        }
    }

    @Test("une valeur imbriquée au-delà de la profondeur bornée se lit illisible, sans y descendre")
    func aValueNestedTooDeepIsUnreadableAtTheBound() throws {
        for shape in [Self.arrays, Self.objects] {
            let data = Self.nested(depth: 100, open: shape.open, close: shape.close)
            let leaf = Self.leaf(of: try JSONDecoder().decode(StickerJSONValue.self, from: data))
            #expect(leaf.depth == StickerJSONValue.maxDepth)
            #expect(leaf.value == .unreadable)
        }
    }

    @Test("une valeur à la profondeur bornée se lit encore, sa feuille comprise")
    func aValueJustWithinTheBoundIsRead() throws {
        let data = Self.nested(depth: StickerJSONValue.maxDepth, open: Self.arrays.open, close: Self.arrays.close)
        let leaf = Self.leaf(of: try JSONDecoder().decode(StickerJSONValue.self, from: data))
        #expect(leaf.depth == StickerJSONValue.maxDepth)
        #expect(leaf.value == .number(1))
    }

    @Test("une valeur imbriquée jusqu'à la limite de JSONDecoder se lit sur un fil secondaire sans épuiser sa pile")
    func theDeepestDecodableValueKeepsASecondaryThreadAlive() async {
        for shape in [Self.arrays, Self.objects] {
            let data = Self.nested(depth: 511, open: shape.open, close: shape.close)
            let read = await Self.onSecondaryThread {
                (try? JSONDecoder().decode(StickerJSONValue.self, from: data)) != nil
            }
            #expect(read)
        }
    }

    @Test("une clé étrangère trop profonde ne change pas la lecture d'une référence, que le web l'ignore aussi")
    func aForeignKeyNestedTooDeepLeavesTheReferenceRead() throws {
        let mee = "\"kind\":\"pack\",\"pack\":\"mee\",\"rev\":3,\"key\":\"mee-coucou\",\"alt\":\"👋\""
        let deep = String(data: Self.nested(depth: 100, open: Self.objects.open, close: Self.objects.close), encoding: .utf8) ?? ""
        let plain = try JSONDecoder().decode(StickerJSONValue.self, from: Data("{\(mee)}".utf8))
        let carrying = try JSONDecoder().decode(StickerJSONValue.self, from: Data("{\(mee),\"extra\":\(deep)}".utf8))
        let read = try #require(StickerReference.read(carrying))
        #expect(read == StickerReference.read(plain))
    }
}
