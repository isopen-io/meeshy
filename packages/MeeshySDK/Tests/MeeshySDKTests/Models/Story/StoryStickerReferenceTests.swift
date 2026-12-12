import Foundation
import Testing
@testable import MeeshySDK

/// **Un sticker posé sur une scène porte sa RÉFÉRENCE, optionnelle (#23147)** — `payload.ref` du contrat
/// `canvas-v3.ts` (G4b). Une scène d'avant la référence se relit et se réécrit à l'identique ; une référence
/// illisible vaut absente sans faire tomber le sticker.
@Suite("StorySticker — la référence optionnelle")
struct StoryStickerReferenceTests {

    static let packRef: StickerReference = {
        guard let ref = PackStickerRef(pack: "mee", rev: 2, key: "carte", alt: "💌", lang: "fr", slots: ["prenom": "Léa"])
        else { preconditionFailure("référence de pack refusée") }
        return .pack(ref)
    }()

    static let legacyJSON = #"{"id":"st-1","emoji":"🎈","x":0.25,"y":0.75,"scale":2,"rotation":0,"zIndex":3,"baseSize":140,"anchor":{"x":0.5,"y":0.5}}"#

    static func object(_ data: Data) throws -> [String: Any] {
        try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    @Test("une référence de pack se décode sous `ref`, textes des zones compris")
    func decodesAPackReference() throws {
        let json = #"{"id":"st-2","emoji":"💌","ref":{"kind":"pack","pack":"mee","rev":2,"key":"carte","alt":"💌","lang":"fr","slots":{"prenom":"Léa"}}}"#
        let sticker = try JSONDecoder().decode(StorySticker.self, from: Data(json.utf8))
        #expect(sticker.ref == Self.packRef)
        #expect(sticker.emoji == "💌")
    }

    @Test("une scène d'avant la référence se décode sans elle, et se réencode sans clé `ref`")
    func legacySceneHasNoReference() throws {
        let sticker = try JSONDecoder().decode(StorySticker.self, from: Data(Self.legacyJSON.utf8))
        #expect(sticker.ref == nil)
        let encoded = try Self.object(JSONEncoder().encode(sticker))
        #expect(encoded["ref"] == nil)
        let original = try Self.object(Data(Self.legacyJSON.utf8))
        #expect(Set(encoded.keys) == Set(original.keys))
    }

    @Test("une référence illisible vaut absente, et le sticker reste")
    func unreadableReferenceIsAbsent() throws {
        let json = #"{"id":"st-3","emoji":"🐱","ref":{"kind":"pack","pack":"mee","rev":"deux","key":"carte","alt":"💌"}}"#
        let sticker = try JSONDecoder().decode(StorySticker.self, from: Data(json.utf8))
        #expect(sticker.ref == nil)
        #expect(sticker.emoji == "🐱")
    }

    @Test("une clé étrangère de la référence reste dehors : la lecture copie champ par champ")
    func foreignKeyStaysOut() throws {
        let json = #"{"id":"st-4","emoji":"👋","ref":{"kind":"user","id":"0f1e2d3c4b5a69788796a5b4c3d2e1f0","alt":"👋","url":"https://ailleurs.example/x.webp"}}"#
        let sticker = try JSONDecoder().decode(StorySticker.self, from: Data(json.utf8))
        let encoded = try Self.object(JSONEncoder().encode(sticker))
        let ref = try #require(encoded["ref"] as? [String: Any])
        #expect(ref["url"] == nil)
        #expect(ref["id"] as? String == "0f1e2d3c4b5a69788796a5b4c3d2e1f0")
    }

    @Test("aller-retour : la référence revient égale à elle-même")
    func roundTrip() throws {
        let sticker = StorySticker(id: "st-5", emoji: "💌", ref: Self.packRef)
        let back = try JSONDecoder().decode(StorySticker.self, from: JSONEncoder().encode(sticker))
        #expect(back == sticker)
        #expect(back.ref == Self.packRef)
    }

    @Test("la charge `canvas-v3` porte la référence sous `ref`, et la relit")
    func canvasPayloadCarriesTheReference() throws {
        let value = try #require(Self.packRef.canvasValue)
        #expect(StickerReference.ofCanvas(value) == Self.packRef)
        #expect(StickerReference.ofCanvas(nil) == nil)
        #expect(StickerReference.ofCanvas(.null) == nil)
        #expect(StickerReference.ofCanvas(.string("pack/mee")) == nil)
    }

    @Test("sur le pont v1 → v3 → v1, une scène sans référence n'en gagne pas, une scène avec la garde")
    func bridgeKeepsOrOmitsTheReference() throws {
        var effects = StoryEffects()
        effects.stickerObjects = [StorySticker(id: "st-6", emoji: "💌", ref: Self.packRef),
                                  StorySticker(id: "st-7", emoji: "🎈")]
        let canvas = CanvasV3(migrating: effects)
        let objects = canvas.scenes.flatMap(\.objects)
        #expect(objects.first { $0.id == "st-6" }?.payload["ref"] != nil)
        #expect(objects.first { $0.id == "st-7" }?.payload["ref"] == nil)
        let back = StoryEffects(rendering: canvas, sceneIndex: 0)
        #expect(back.stickerObjects?.first { $0.id == "st-6" }?.ref == Self.packRef)
        #expect(back.stickerObjects?.first { $0.id == "st-7" }?.ref == nil)
    }
}
