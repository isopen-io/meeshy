import Testing
import Foundation
@testable import MeeshySDK

/// #23147 — la référence d'un sticker (`StickerRef`, #23141) côté iOS : la clé
/// d'un emoji se calcule et se relit comme le fait `packages/shared`, vecteur
/// pour vecteur, sans quoi la passerelle refuserait le sticker qu'iOS envoie.
@Suite("StickerRef — vecteurs partagés et contrat du fil")
struct StickerRefTests {

    private struct GlyphVector: Decodable { let _label: String; let glyph: String; let key: String? }
    private struct KeyVector: Decodable { let _label: String; let key: String }
    private struct Vectors: Decodable {
        let emojiKey: [GlyphVector]
        let emojiKeyRefused: [GlyphVector]
        let emojiKeyUnreadable: [KeyVector]
    }

    private func vectors() throws -> Vectors {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent() // → Models/
            .deletingLastPathComponent() // → MeeshySDKTests/
            .deletingLastPathComponent() // → Tests/
            .deletingLastPathComponent() // → MeeshySDK/
            .deletingLastPathComponent() // → packages/
            .appendingPathComponent("shared/fixtures/sticker-ref/sticker-ref.vectors.json")
        return try JSONDecoder().decode(Vectors.self, from: Data(contentsOf: url))
    }

    // MARK: - La clé d'un emoji

    @Test("chaque glyphe des vecteurs donne la clé attendue, et la clé rend le glyphe")
    func emojiKey_replaysSharedVectors() throws {
        for vector in try vectors().emojiKey {
            #expect(StickerEmojiKey.key(for: vector.glyph) == vector.key, "\(vector._label)")
            #expect(StickerEmojiKey.glyph(for: vector.key ?? "") == vector.glyph, "\(vector._label)")
        }
    }

    @Test("ce qui n'est pas un emoji n'a pas de clé")
    func emojiKey_refusesWhatSharedRefuses() throws {
        for vector in try vectors().emojiKeyRefused {
            #expect(StickerEmojiKey.key(for: vector.glyph) == nil, "\(vector._label)")
        }
    }

    @Test("une clé que la loi partagée ne lit pas ne désigne aucun glyphe")
    func emojiGlyph_refusesUnreadableKeys() throws {
        for vector in try vectors().emojiKeyUnreadable {
            #expect(StickerEmojiKey.glyph(for: vector.key) == nil, "\(vector._label)")
        }
    }

    // MARK: - Le fil

    @Test("une référence d'emoji part sous la forme que la passerelle lit")
    func emojiRef_encodesWireShape() throws {
        let ref = try #require(StickerRef.emoji(glyph: "🎉"))
        let object = try #require(try JSONSerialization.jsonObject(with: JSONEncoder().encode(ref)) as? [String: String])
        #expect(object == ["kind": "emoji", "key": "1f389"])
    }

    @Test("les quatre genres se décodent ; un genre inconnu ne se décode pas")
    func decode_fourKinds() throws {
        let decode: (String) throws -> StickerRef = { try JSONDecoder().decode(StickerRef.self, from: Data($0.utf8)) }
        #expect(try decode(#"{"kind":"emoji","key":"1f600"}"#) == .emoji(key: "1f600"))
        #expect(try decode(#"{"kind":"pack","pack":"mee","rev":3,"key":"mee-coucou","alt":"👋","slots":{"ville":"Dakar"}}"#)
                == .pack(.init(pack: "mee", rev: 3, key: "mee-coucou", alt: "👋", lang: nil, slots: ["ville": "Dakar"])))
        #expect(try decode(#"{"kind":"user","id":"0123456789abcdef0123456789abcdef","alt":"🙂"}"#)
                == .user(id: "0123456789abcdef0123456789abcdef", alt: "🙂"))
        #expect(try decode(#"{"kind":"provider","provider":"klipy","media":"gif","slug":"abc","title":"Bravo","width":200,"height":150}"#)
                == .provider(.init(provider: "klipy", media: "gif", slug: "abc", title: "Bravo", width: 200, height: 150)))
        #expect(throws: (any Error).self) { try decode(#"{"kind":"sticker","key":"x"}"#) }
    }

    // MARK: - La résolution

    @Test("un emoji se dessine par son glyphe ; les autres genres attendent leur actif et gardent leur repli")
    func resolve_perKind() {
        #expect(StickerRefRendering.resolve(.emoji(key: "1f389")) == .glyph("🎉"))
        #expect(StickerRefRendering.resolve(.emoji(key: "41")) == .unavailable(alt: nil))
        #expect(StickerRefRendering.resolve(.user(id: String(repeating: "a", count: 32), alt: "🙂")) == .unavailable(alt: "🙂"))
        #expect(StickerRefRendering.resolve(.pack(.init(pack: "mee", rev: 1, key: "k", alt: "👋", lang: nil, slots: nil)))
                == .unavailable(alt: "👋"))
    }

    // MARK: - Le sticker d'un message

    @Test("un sticker emoji part avec son glyphe, que lit un ancien client, et sa référence")
    func messageSticker_emojiCarriesItsReference() throws {
        let data = try JSONEncoder().encode(MessageSticker.emoji("🎉"))
        let object = try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
        #expect(object["emoji"] as? String == "🎉")
        #expect(object["ref"] as? [String: String] == ["kind": "emoji", "key": "1f389"])
    }

    @Test("un sticker servi par sa seule référence d'emoji se dessine par son glyphe")
    func messageSticker_referenceOnlyIsRenderable() throws {
        let sticker = try JSONDecoder().decode(MessageSticker.self, from: Data(#"{"ref":{"kind":"emoji","key":"1f44b"}}"#.utf8))
        #expect(sticker.ref == .emoji(key: "1f44b"))
        #expect(sticker.displayedEmoji == "👋")
        #expect(sticker.isRenderable)
    }

    @Test("une référence d'un genre inconnu ne fait pas tomber le sticker : le descripteur hérité dessine")
    func messageSticker_unknownReferenceKeepsTheLegacyDescriptor() throws {
        let sticker = try JSONDecoder().decode(MessageSticker.self, from: Data(#"{"emoji":"🔥","ref":{"kind":"hologram"}}"#.utf8))
        #expect(sticker.ref == nil)
        #expect(sticker.displayedEmoji == "🔥")
    }
}
