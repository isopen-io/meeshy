import Foundation
import Testing
@testable import MeeshySDK

/// **La référence d'un sticker rejoue les vecteurs COMMUNS (#23141, #23147)** —
/// `packages/shared/fixtures/sticker-ref/sticker-ref.vectors.json`, écrits à la
/// main et rejoués à l'identique par le web (`sticker-ref.ts`) et Android.
@Suite("StickerReference — les vecteurs partagés avec le web")
struct StickerRefVectorTests {

    static let path = "packages/shared/fixtures/sticker-ref/sticker-ref.vectors.json"

    struct Ranges: Decodable, Sendable {
        let emojiScalars, emojiComponents, keycapBases, flagBase, flagTags, cancelTag: [[String]]
        let presentationSelectors, textForbidden, textBlank, titleSeparators: [[String]]
    }

    struct ReadVector: Decodable, Sendable, CustomTestStringConvertible {
        let label: String
        let input: StickerJSONValue
        let expected: StickerJSONValue
        var testDescription: String { label }
        enum CodingKeys: String, CodingKey { case label = "_label", input, expected }
    }

    struct GlyphVector: Decodable, Sendable, CustomTestStringConvertible {
        let label: String
        let glyph: String
        let key: String?
        var testDescription: String { label }
        enum CodingKeys: String, CodingKey { case label = "_label", glyph, key }
    }

    struct KeyVector: Decodable, Sendable, CustomTestStringConvertible {
        let label: String
        let key: String
        var testDescription: String { label }
        enum CodingKeys: String, CodingKey { case label = "_label", key }
    }

    struct Variant: Decodable, Sendable, StickerLanguageVariant {
        let lang: String
    }

    struct VariantVector: Decodable, Sendable, CustomTestStringConvertible {
        let label: String
        let variants: [Variant]
        let prism: [String]
        let senderLang: String?
        let expected: String?
        var testDescription: String { label }
        enum CodingKeys: String, CodingKey { case label = "_label", variants, prism, senderLang, expected }
    }

    /// Une zone telle que la mise en page la lit, avec son texte par défaut.
    struct Zone: Decodable, Sendable, StickerTextItemZone {
        let slot: String
        let defaultText: String
        let maxLength: Int
        let box: StickerTextBox
        let maxLines: Int
        let minFontSize: Int
        let maxFontSize: Int
        let weight: StickerTextWeight
    }

    /// Une zone telle que la LECTURE la lit : sa clé et sa longueur, rien d'autre.
    struct SlotLength: Decodable, Sendable, StickerSlotLength {
        let slot: String
        let maxLength: Int
    }

    struct TextItem: Decodable, Sendable {
        let zones: [Zone]?
        let titles: [String: String]
    }

    struct ExpectedText: Decodable, Sendable {
        let text: String
        let lang: String?
    }

    struct MessageTextVector: Decodable, Sendable, CustomTestStringConvertible {
        let label: String
        let ref: StickerJSONValue
        let item: TextItem?
        let description: String?
        let senderLang: String
        let expected: ExpectedText?
        var testDescription: String { label }
        enum CodingKeys: String, CodingKey { case label = "_label", ref, item, description, senderLang, expected }
    }

    struct FitItem: Decodable, Sendable { let zones: [Zone]? }
    struct MatchItem: Decodable, Sendable { let zones: [SlotLength]? }

    struct FitVector: Decodable, Sendable, CustomTestStringConvertible {
        let label: String
        let ref: StickerJSONValue
        let item: FitItem
        let expected: Bool
        var testDescription: String { label }
        enum CodingKeys: String, CodingKey { case label = "_label", ref, item, expected }
    }

    struct MatchVector: Decodable, Sendable, CustomTestStringConvertible {
        let label: String
        let ref: StickerJSONValue
        let item: MatchItem
        let expected: Bool
        var testDescription: String { label }
        enum CodingKeys: String, CodingKey { case label = "_label", ref, item, expected }
    }

    struct Source: Decodable, Sendable {
        let provider: String
        let media: String
        let slug: String
        let title: String?
        let width: Int
        let height: Int
    }

    struct ProviderVector: Decodable, Sendable, CustomTestStringConvertible {
        let label: String
        let source: Source
        let expected: StickerJSONValue
        var testDescription: String { label }
        enum CodingKeys: String, CodingKey { case label = "_label", source, expected }
    }

    struct IdentityVector: Decodable, Sendable, CustomTestStringConvertible {
        let label: String
        let ref: StickerJSONValue
        let expected: String
        var testDescription: String { label }
        enum CodingKeys: String, CodingKey { case label = "_label", ref, expected }
    }

    struct File: Decodable, Sendable {
        let limits: [String: Int]
        let ranges: Ranges
        let subdivisionFlags: [String]
        let read: [ReadVector]
        let emojiKey: [GlyphVector]
        let emojiKeyRefused: [GlyphVector]
        let emojiKeyUnreadable: [KeyVector]
        let variant: [VariantVector]
        let messageText: [MessageTextVector]
        let fit: [FitVector]
        let match: [MatchVector]
        let providerMedia: [ProviderVector]
        let identity: [IdentityVector]
    }

    /// Un fichier illisible rend des listes vides, et `theFileIsReadWhole` rougit à leur place.
    static let loaded: File? = try? StickerReferenceFixtures.decode(File.self, from: path)
    static let reads = loaded?.read ?? []
    static let emojiKeys = loaded?.emojiKey ?? []
    static let refusedGlyphs = loaded?.emojiKeyRefused ?? []
    static let unreadableKeys = loaded?.emojiKeyUnreadable ?? []
    static let variants = loaded?.variant ?? []
    static let messageTexts = loaded?.messageText ?? []
    static let fits = loaded?.fit ?? []
    static let matches = loaded?.match ?? []
    static let providerMediaVectors = loaded?.providerMedia ?? []
    static let identities = loaded?.identity ?? []

    @Test("le fichier est lu en entier, rang 2 du prisme et arabe compris")
    func theFileIsReadWhole() throws {
        let file = try StickerReferenceFixtures.decode(File.self, from: Self.path)
        #expect(file.read.count >= 176)
        #expect(file.emojiKey.count >= 16 && file.emojiKeyRefused.count >= 14 && file.emojiKeyUnreadable.count >= 9)
        #expect(file.variant.count >= 20 && file.messageText.count >= 40)
        #expect(file.fit.count >= 31 && file.match.count >= 15)
        #expect(file.providerMedia.count >= 46 && file.identity.count >= 11)
        let rankTwo = file.variant.filter { $0.prism.count > 1 && $0.expected == $0.prism[1] }
        #expect(!rankTwo.isEmpty)
        #expect(file.messageText.contains { $0.expected?.lang == "ar" })
    }

    // MARK: - Les tables

    @Test("les bornes sont celles de STICKER_REF_LIMITS")
    func limits() throws {
        let file = try #require(Self.loaded)
        let mirrored: [String: Int] = [
            "maxRev": StickerRefLimits.maxRev,
            "maxPackSlugLength": StickerRefLimits.maxPackSlugLength,
            "maxKeyLength": StickerRefLimits.maxKeyLength,
            "maxAltLength": StickerRefLimits.maxAltLength,
            "maxSlots": StickerRefLimits.maxSlots,
            "maxSlotNameLength": StickerRefLimits.maxSlotNameLength,
            "maxSlotTextLength": StickerRefLimits.maxSlotTextLength,
            "userIdLength": StickerRefLimits.userIdLength,
            "maxEmojiCodePoints": StickerRefLimits.maxEmojiCodePoints,
            "maxProviderSlugLength": StickerRefLimits.maxProviderSlugLength,
            "maxProviderTitleLength": StickerRefLimits.maxProviderTitleLength,
            "maxProviderEdge": StickerRefLimits.maxProviderEdge,
            "maxProviderSourceEdge": StickerRefLimits.maxProviderSourceEdge,
        ]
        #expect(mirrored == file.limits)
    }

    @Test("les plages de points de code sont celles de la loi")
    func ranges() throws {
        let ranges = try #require(Self.loaded?.ranges)
        let read = StickerReferenceFixtures.ranges
        #expect(read(ranges.emojiScalars) == EmojiStickerRef.scalars)
        #expect(read(ranges.emojiComponents) == EmojiStickerRef.components)
        #expect(read(ranges.keycapBases) == EmojiStickerRef.keycapBases)
        #expect(read(ranges.presentationSelectors) == EmojiStickerRef.presentationSelectors)
        #expect(read(ranges.flagBase) == [StickerTextLaw.flagBase...StickerTextLaw.flagBase])
        #expect(read(ranges.flagTags) == [StickerTextLaw.flagTags])
        #expect(read(ranges.cancelTag) == [StickerTextLaw.cancelTag...StickerTextLaw.cancelTag])
        #expect(read(ranges.textForbidden) == StickerTextLaw.forbidden)
        #expect(read(ranges.textBlank) == StickerTextLaw.blank)
        #expect(read(ranges.titleSeparators) == ProviderMediaTitle.separators)
        #expect(try #require(Self.loaded?.subdivisionFlags) == StickerTextLaw.subdivisionFlags)
    }

    // MARK: - La lecture

    @Test("lecture d'une référence reçue", arguments: StickerRefVectorTests.reads)
    func read(_ vector: ReadVector) throws {
        let read = StickerReference.read(vector.input)
        guard vector.expected != .null else {
            #expect(read == nil)
            return
        }
        let ref = try #require(read)
        #expect(try StickerReferenceFixtures.json(ref) == vector.expected)
        let decoded = try JSONDecoder().decode(StickerReference.self, from: JSONEncoder().encode(ref))
        #expect(decoded == ref)
    }

    @Test("une référence refusée ne se décode pas")
    func decodingRefusesWhatReadingRefuses() throws {
        let refused = try #require(Self.reads.first { $0.expected == .null && $0.input != .null })
        let data = try JSONEncoder().encode(refused.input)
        #expect(throws: DecodingError.self) { try JSONDecoder().decode(StickerReference.self, from: data) }
    }

    // MARK: - La clé d'un emoji

    @Test("glyphe ↔ clé d'un emoji", arguments: StickerRefVectorTests.emojiKeys)
    func emojiKey(_ vector: GlyphVector) throws {
        let key = try #require(vector.key)
        #expect(EmojiStickerRef.key(forGlyph: vector.glyph) == key)
        #expect(EmojiStickerRef.glyph(forKey: key) == vector.glyph)
        #expect(EmojiStickerRef(glyph: vector.glyph)?.key == key)
    }

    @Test("ce qui n'a pas de clé d'emoji", arguments: StickerRefVectorTests.refusedGlyphs)
    func refusedGlyph(_ vector: GlyphVector) {
        #expect(EmojiStickerRef.key(forGlyph: vector.glyph) == nil)
        #expect(EmojiStickerRef(glyph: vector.glyph) == nil)
    }

    @Test("une clé qui ne désigne aucun glyphe", arguments: StickerRefVectorTests.unreadableKeys)
    func unreadableKey(_ vector: KeyVector) {
        #expect(EmojiStickerRef.glyph(forKey: vector.key) == nil)
        #expect(EmojiStickerRef(key: vector.key) == nil)
    }

    // MARK: - La variante servie

    @Test("la variante servie, par le rang du prisme", arguments: StickerRefVectorTests.variants)
    func variant(_ vector: VariantVector) {
        let served = StickerVariantResolver.variant(among: vector.variants, prism: vector.prism, senderLang: vector.senderLang)
        #expect(served?.lang == vector.expected)
    }

    @Test("le prisme du lecteur est sa descente stricte, jamais un repli sur le français")
    func readerPrismNeverFallsBackToFrench() {
        let reader = MeeshyUser(id: "u", username: "alice", systemLanguage: "es")
        let italy = Locale(identifier: "it_IT")
        let frenchOrAny = [Variant(lang: "fr"), Variant(lang: "*")]
        let served = StickerVariantResolver.variant(among: frenchOrAny, for: reader, senderLang: nil, current: italy)
        #expect(served?.lang == "*")
        let byLocale = StickerVariantResolver.variant(among: [Variant(lang: "fr"), Variant(lang: "it")], for: reader,
                                                      senderLang: nil, current: italy)
        #expect(byLocale?.lang == "it")
    }

    // MARK: - Le texte recopié, la lecture contre l'item, l'identité

    @Test("le texte recopié dans le message", arguments: StickerRefVectorTests.messageTexts)
    func messageText(_ vector: MessageTextVector) throws {
        let ref = try #require(StickerReference.read(vector.ref))
        let item = vector.item.map { StickerTextItem(zones: $0.zones ?? [], titles: $0.titles) }
        let text = ref.messageText(item: item, description: vector.description, senderLang: vector.senderLang)
        #expect(text == vector.expected.map { StickerMessageText(text: $0.text, lang: $0.lang) })
    }

    @Test("à l'envoi, la référence loge dans son item", arguments: StickerRefVectorTests.fits)
    func fit(_ vector: FitVector) throws {
        guard case .pack(let ref)? = StickerReference.read(vector.ref) else {
            Issue.record("une référence de pack attendue")
            return
        }
        #expect(ref.fits(zones: vector.item.zones ?? []) == vector.expected)
        if vector.expected { #expect(ref.matches(zones: vector.item.zones ?? [])) }
    }

    @Test("la référence se lit contre son item", arguments: StickerRefVectorTests.matches)
    func match(_ vector: MatchVector) throws {
        guard case .pack(let ref)? = StickerReference.read(vector.ref) else {
            Issue.record("une référence de pack attendue")
            return
        }
        #expect(ref.matches(zones: vector.item.zones ?? []) == vector.expected)
    }

    @Test("ce qui part d'un média de fournisseur", arguments: StickerRefVectorTests.providerMediaVectors)
    func providerMedia(_ vector: ProviderVector) throws {
        let source = ProviderMediaSource(provider: vector.source.provider, media: vector.source.media, slug: vector.source.slug,
                                         title: vector.source.title, width: vector.source.width, height: vector.source.height)
        let ref = ProviderMediaRef(source: source)
        guard vector.expected != .null else {
            #expect(ref == nil)
            return
        }
        let built = try #require(ref)
        #expect(try StickerReferenceFixtures.json(StickerReference.provider(built)) == vector.expected)
        #expect(StickerReference.read(vector.expected) == .provider(built))
    }

    @Test("l'identité stable d'un item", arguments: StickerRefVectorTests.identities)
    func identity(_ vector: IdentityVector) throws {
        let ref = try #require(StickerReference.read(vector.ref))
        #expect(ref.identity == vector.expected)
    }
}
