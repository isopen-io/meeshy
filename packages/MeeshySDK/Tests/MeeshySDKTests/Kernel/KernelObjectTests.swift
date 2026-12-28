import CryptoKit
import Foundation
import Testing
@testable import MeeshySDK

/// La marque de l'objet dans ce que le SDK écrit et relit (#26486). La loi elle-même : `KernelObjectVectorsTests`.
struct KernelObjectTests {
    private static let day = Date(timeIntervalSinceReferenceDate: 788_000_000)
    private static let story = KernelKeptLink(.post(id: "p1", type: "STORY"), keptAt: "2026-12-25T10:00:00.000Z")
    private static let digest = String(repeating: "A", count: 43)

    private static func fields(_ json: Data) throws -> [String: StickerJSONValue] {
        guard case .object(let fields) = try JSONDecoder().decode(StickerJSONValue.self, from: json) else { throw KernelCrypto.Failure.malformed }
        return fields
    }

    private static func draft(_ link: KernelKeptLink) throws -> KernelKeptDraft {
        guard case .ready(let draft) = KernelKeptDraft.compose(link, account: "me", addedAt: day) else { throw KernelCrypto.Failure.malformed }
        return draft
    }

    // MARK: Objet

    @Test("une story, un réel et une publication de même identifiant sont le même objet, et deux écritures d'un accent en font deux")
    func identity() throws {
        #expect(KernelObject(Self.story) == KernelObject(KernelKeptLink(.post(id: "p1", type: "REEL"), keptAt: Self.story.keptAt)))
        #expect(KernelObject(Self.story) != KernelObject(KernelKeptLink(.community(id: "p1"), keptAt: Self.story.keptAt)))
        #expect(KernelObject(KeptSample.message())?.mark == "message:m1")

        let composed = KernelObject(KernelKeptLink(.community(id: "\u{E9}"), keptAt: "")), decomposed = KernelObject(KernelKeptLink(.community(id: "e\u{301}"), keptAt: ""))
        #expect(composed != decomposed)
        #expect(Set([composed, decomposed]).count == 2)

        #expect(KernelObject(KernelKeptLink(.community(id: ""), keptAt: "")) == nil)
        #expect(KernelObject.media(contentDigest: Self.digest)?.mark == "media:\(Self.digest)")
        for malformed in ["", String(Self.digest.dropLast()), Self.digest + "A", String(Self.digest.dropLast()) + "+", String(Self.digest.dropLast()) + "\n"] {
            #expect(KernelObject.media(contentDigest: malformed) == nil)
        }
    }

    @Test("un contenu de plusieurs parts se lit par fenêtres d'1 Mio, et une source qui rend trop peu d'octets est refusée")
    func windows() throws {
        struct Source: KernelPlainSource {
            let size: Int
            var missing = 0
            let largest = LockedMaximum()
            func read(offset: Int, length: Int) throws -> Data {
                largest.note(length)
                return Data((offset..<offset + length - missing).map { UInt8(truncatingIfNeeded: $0 / 1_000) })
            }
        }
        let part = KernelCrypto.segmentsPerPart * KernelCrypto.segmentSize, source = Source(size: part + 5)
        let whole = Data((0..<source.size).map { UInt8(truncatingIfNeeded: $0 / 1_000) })
        #expect(try KernelObject.contentDigest(of: source) == KernelObject.contentDigest([KernelObject.partDigest(whole.prefix(part)), KernelObject.partDigest(whole.suffix(5))]))
        #expect(source.largest.value == KernelCrypto.segmentSize)
        #expect(throws: KernelCrypto.Failure.malformed) { try KernelObject.contentDigest(of: Source(size: 10, missing: 1)) }
    }

    // MARK: Médias

    @Test("la marque d'un média voyage dans son manifeste scellé, et un manifeste sans marque s'écrit comme avant")
    func mediaManifest() throws {
        let dek = KernelCrypto.randomKey()
        let marked = KernelManifest(name: "a.jpg", mimeType: "image/jpeg", plainSize: 10, addedAt: Self.day, object: KernelObject.media(contentDigest: Self.digest))
        let opened = try KernelCrypto.openManifest(KernelCrypto.sealManifest(marked, dek: dek), dek: dek, folder: .image, partCount: 1)
        #expect(opened.manifest == marked)
        #expect(opened.object?.object == KernelObject.media(contentDigest: Self.digest))
        #expect(opened.object?.mark == .held && opened.object?.whole == true)

        let before = KernelManifest(name: "a.jpg", mimeType: "image/jpeg", plainSize: 10, addedAt: Self.day)
        #expect(Set(try Self.fields(JSONEncoder().encode(before)).keys) == ["name", "mimeType", "plainSize", "addedAt"])
        let sealed = try KernelCrypto.sealManifest(before, dek: dek)
        #expect(try KernelCrypto.openManifest(sealed, dek: dek, folder: .image, partCount: 1).object == nil)
        let compared = try KernelCrypto.openManifest(sealed, dek: dek, folder: .image, partCount: 1, contentDigest: Self.digest)
        #expect(compared.object?.mark == .absent && compared.object?.object == KernelObject.media(contentDigest: Self.digest))
    }

    @Test("une marque mal typée, ou un octet UTF-8 invalide, ne coûte jamais un média")
    func doubtfulMediaOpens() throws {
        let dek = KernelCrypto.randomKey()
        let json = #"{"name":"a.jpg","mimeType":"image/jpeg","plainSize":10,"addedAt":1,"object":MARQUE}"#
        for mark in ["12", "[]", "{}", "true", "null", "\"\"", "\"autre:1\""] {
            let sealed = try KernelCrypto.sealManifestJSON(Data(json.replacingOccurrences(of: "MARQUE", with: mark).utf8), dek: dek)
            let opened = try KernelCrypto.openManifest(sealed, dek: dek, folder: .image, partCount: 1, contentDigest: Self.digest)
            #expect(opened.manifest.name == "a.jpg", "\(mark)")
            #expect(opened.object?.mark == (mark == "null" ? .absent : .doubtful), "\(mark)")
        }
        let marked = Data(json.replacingOccurrences(of: "MARQUE", with: "\"media:\(Self.digest)\",\"plus\":\"").utf8)
        let sealed = try KernelCrypto.sealManifestJSON(marked.dropLast() + [0xFF] + Data("\"}".utf8), dek: dek)
        let opened = try KernelCrypto.openManifest(sealed, dek: dek, folder: .image, partCount: 1)
        #expect(opened.manifest.name == "a.jpg" && opened.object == nil)
    }

    // MARK: Éléments gardés

    @Test("tout ce qui se garde porte sa marque, au premier niveau, et reste en version 1")
    func draftsAreMarked() throws {
        let community = KernelKeptLink(.community(id: "g1"), keptAt: Self.story.keptAt)
        for (draft, mark) in [(try KeptSample.draft(), "message:m1"), (try Self.draft(Self.story), "post:p1"), (try Self.draft(community), "community:g1")] {
            let json = try #require(draft.body).manifestJSON
            let manifest = try Self.fields(json)
            #expect(manifest["object"] == .string(mark))
            #expect(manifest["kept"]?["v"] == .number(1))
            #expect(json.count == 8_192, "\(mark)")
            #expect(draft.object?.object.mark == mark)
            #expect(draft.object?.mark == .held && draft.object?.whole == true)
        }
    }

    @Test("le brouillon jeté dit encore son objet, et une description ne le dit jamais")
    func draftObjectOutlivesItsText() throws {
        let draft = try KeptSample.draft()
        draft.discard()
        let reading = try #require(draft.object)
        #expect(draft.body == nil && reading.object.mark == "message:m1")
        var dumped = ""
        dump(reading, to: &dumped)
        for text in [dumped, "\(reading)", "\(reading.object)", String(reflecting: reading.version)] { #expect(!text.contains("m1")) }
    }

    @Test("un message sans identifiant se garde sans marque")
    func withoutIdentifier() throws {
        var message = KeptSample.message()
        message.ref = KernelKeptOrigin(conversationId: "c1", messageId: "", wasE2EE: false)
        let draft = try KeptSample.draft(message)
        #expect(try Self.fields(#require(draft.body).manifestJSON)["object"] == nil)
        #expect(draft.object == nil)
    }

    @Test("la marque s'omet si elle seule fait dépasser 1 Mio, et les vignettes restent")
    func markIsOmitted() throws {
        let preview = Data(count: 30)
        func draft(_ count: Int) throws -> KernelKeptDraft? {
            let message = KeptSample.message(String(repeating: "a", count: count), pieces: [KeptSample.piece("a", preview: preview)])
            guard case .ready(let draft) = KernelKeptDraft.compose(message, files: [KernelDataSource(Data([1]))], account: "me", addedAt: Self.day) else { return nil }
            return draft
        }
        func manifest(_ draft: KernelKeptDraft) throws -> [String: StickerJSONValue] { try Self.fields(#require(draft.body).manifestJSON) }
        let short = try manifest(#require(try draft(0)))
        guard case .string(let pad)? = short["pad"] else { Issue.record("sans bourrage"); return }
        let largest = KernelKept.maxManifestJSONBytes - (8_192 - pad.utf8.count)

        #expect(try manifest(#require(try draft(largest)))["object"] == .string("message:m1"))
        let over = try #require(try draft(largest + 1))
        #expect(try manifest(over)["object"] == nil)
        #expect(try KeptSample.reread(over).pieces.first?.preview == preview)
        #expect(over.object?.mark == .absent && over.object?.object.mark == "message:m1")
    }

    @Test("un sticker au texte nul se lit ; une virgule finale, ou une moitié d'emoji dans un champ inconnu, ne donne aucun objet")
    func writtenDifferently() throws {
        let json = String(decoding: try #require(KeptSample.draft().body).manifestJSON, as: UTF8.self)
        let sticker = json.replacingOccurrences(of: #""pieces":[]"#, with: #""pieces":[],"sticker":{"ref":{"kind":"pack","pack":"mee","rev":1,"key":"coucou","alt":"👋","slots":{"titre":null}}}"#)
        guard case .message(let message, _) = KernelKept.read(Data(sticker.utf8), partCount: 1) else { Issue.record("illisible"); return }
        #expect(message.sticker?.ref == PackStickerRef(pack: "mee", rev: 1, key: "coucou", alt: "👋").map(StickerReference.pack))

        func scan(_ text: String) -> Bool { KernelManifestScan.readsAlike(Data(text.utf8), isMedia: false) }
        for half in [#","plus":"\ud83d""#, #","plus":["\udc4b"]"#, #","plus":"\udc4b\ud83d""#, #","plus":"\ud83dx\udc4b""#, #","plus":"\ud83d\n""#, #","\ud83d":1"#] {
            #expect(KernelObjectReading(of: Data((json.dropLast() + half + "}").utf8), folder: KernelKept.folder, partCount: 1) == nil)
            #expect(!scan(json.dropLast() + half + "}"), "\(half) : refusé avant tout décodeur")
        }
        for whole in [#"{"a":"\ud83d\udc4b"}"#, #"{"a":"\uD83D\uDC4B\ud83d\udc4b\n"}"#, #"{"a":"\\ud83d"}"#, #"{"a":"\u00e9\\"}"#] { #expect(scan(whole), "\(whole)") }
        for comma in [json.replacingOccurrences(of: #""pieces":[]"#, with: #""pieces":[],"plus":[1 , ]"#), String(json.dropLast()) + ",}"] {
            #expect(KernelObjectReading(of: Data(comma.utf8), folder: KernelKept.folder, partCount: 1) == nil)
        }
        #expect(KernelObjectReading(of: Data(json.replacingOccurrences(of: #""pieces":[]"#, with: #""pieces":[],"plus":[1 , 2]"#).utf8), folder: KernelKept.folder, partCount: 1) != nil)
    }

    @Test("une vignette au base64 non canonique est comprise, et -0 vaut 0")
    func sameValueWrittenTwice() throws {
        let day = "2026-12-25T10:00:00.000Z"
        func reading(avatar: String, latitude: String) -> KernelObjectReading? {
            let body = #"{"keptAt":"\#(day)","sentAt":"\#(day)","messageType":"text","author":{"displayName":"Awa","avatar":"\#(avatar)"},"pieces":[],"place":{"latitude":\#(latitude),"longitude":2},"ref":{"conversationId":"c","messageId":"m","wasE2EE":false}}"#
            let json = #"{"name":"kept","mimeType":"x","plainSize":1,"addedAt":1,"kept":{"v":1,"kind":"message","body":\#(body)}}"#
            return KernelObjectReading(of: Data(json.utf8), folder: KernelKept.folder, partCount: 1)
        }
        let one = try #require(reading(avatar: "AA==", latitude: "0")), two = try #require(reading(avatar: "AB==", latitude: "-0"))
        let elsewhere = try #require(reading(avatar: "AA==", latitude: "1"))
        #expect(one.whole && two.whole)
        #expect(one.version.isSame(as: two.version))
        #expect(!one.version.isSame(as: elsewhere.version))
    }

    @Test("la version d'un message composé est celle de sa ligne relue, pas celle du message modifié")
    func versionOfADraft() throws {
        func version(_ message: KernelKeptMessage, _ file: Data = Data([1, 2])) throws -> KernelObjectVersion {
            try #require(KeptSample.draft(message, files: [file]).object).version
        }
        let pieces = [KeptSample.piece("a.pdf")]
        var retranslated = KeptSample.message(pieces: pieces)
        retranslated.text = KernelKeptText(content: "Bonjour", language: "fr", translations: [.init(language: "es", text: "Hola")])
        retranslated.keptAt = "2026-12-24T10:00:00.000Z"

        let kept = try version(KeptSample.message(pieces: pieces)), again = try version(retranslated)
        let edited = try version(KeptSample.message("Bonsoir", pieces: pieces)), lighter = try version(KeptSample.message(pieces: pieces), Data([1]))
        #expect(kept.isSame(as: again))
        #expect(!kept.isSame(as: edited) && !kept.isSame(as: lighter))
    }
}

/// Le plus grand entier noté, depuis n'importe quel fil.
private final class LockedMaximum: @unchecked Sendable {
    private let lock = NSLock()
    private var largest = 0
    var value: Int { lock.withLock { largest } }
    func note(_ value: Int) { lock.withLock { largest = max(largest, value) } }
}
