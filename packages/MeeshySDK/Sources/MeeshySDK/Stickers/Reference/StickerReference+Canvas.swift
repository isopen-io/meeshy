import Foundation

/// **La référence d'un sticker posé sur une scène, dans la charge `canvas-v3` (#23147)** : la clé `ref` de
/// l'objet `sticker` (`packages/shared/types/canvas-v3.ts`). La charge d'une scène est un `CanvasJSONValue` ;
/// la référence se lit par SA loi (`StickerReference.read`), jamais par une forme recopiée ici.
extension StickerReference {

    /// La valeur que la charge d'une scène porte sous `ref`.
    public var canvasValue: CanvasJSONValue? {
        guard let data = try? JSONEncoder().encode(self) else { return nil }
        return try? JSONDecoder().decode(CanvasJSONValue.self, from: data)
    }

    /// La référence que porte la charge d'une scène, ou `nil` : absente, `null` ou illisible, l'objet garde son
    /// image ou son glyphe — une ancienne scène reste lisible.
    public static func ofCanvas(_ value: CanvasJSONValue?) -> StickerReference? {
        guard let value, value != .null, let data = try? JSONEncoder().encode(value),
              let json = try? JSONDecoder().decode(StickerJSONValue.self, from: data) else { return nil }
        return read(json)
    }
}
