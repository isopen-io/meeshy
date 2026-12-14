import Foundation

/// **La FORME d'un manifeste de pack (#23141, #23143)** — `revisionSchema` de
/// `packages/shared/types/sticker-pack-revision.ts`, lu comme le lit zod : chaque champ connu, typé, ou un
/// problème à son chemin. Les clés inconnues restent dehors.
///
/// Un problème ARRÊTE ce qui le contient (un type faux, une clé de langue inconnue) ou non (une valeur du
/// bon type qu'une règle refuse) : c'est ce qui décide si l'exigence du français se juge encore dans une
/// carte de langue. Les bornes d'une liste se jugent toujours, même sur ce qui n'est pas une liste.
struct StickerManifestShape {

    struct Issue: Equatable {
        let path: [String]
        let aborts: Bool
    }

    typealias Reader<Value> = (inout StickerManifestShape, StickerJSONValue, [String]) -> Value?

    private typealias Limits = StickerPackRevisionLimits

    private(set) var issues: [Issue] = []

    private mutating func report(_ path: [String], aborts: Bool) {
        issues.append(Issue(path: path, aborts: aborts))
    }

    // MARK: - Le manifeste

    mutating func revision(_ value: StickerJSONValue) -> StickerPackRevision? {
        guard let fields = object(value, at: []) else { return nil }
        let pack = string(fields["pack"], at: ["pack"]) { Self.isSlug($0, max: Limits.maxPackSlugLength) }
        let rev = integer(fields["rev"], at: ["rev"], in: 1...Limits.maxRev)
        let publisher = self.publisher(fields["publisher"], at: ["publisher"])
        let names = languageMap(fields["names"], at: ["names"], frenchFirst: true) { $0.packText($1, at: $2) }
        let price = optionalInteger(fields["price"], at: ["price"], in: 1...Limits.maxPrice)
        let categories = fields["categories"] == nil ? []
            : array(fields["categories"], at: ["categories"], maximum: Limits.maxCategories) { $0.category($1, at: $2) }
        let items = array(fields["items"], at: ["items"], minimum: Limits.minItems, maximum: Limits.maxItems) { $0.item($1, at: $2) }
        let combinations = fields["combinations"] == nil ? []
            : array(fields["combinations"], at: ["combinations"], maximum: Limits.maxCombinations) { $0.combination($1, at: $2) }
        guard let pack, let rev, let publisher, let names, let price, let categories, let items, let combinations else { return nil }
        return StickerPackRevision(pack: pack, rev: rev, publisher: publisher, names: names, price: price,
                                   categories: categories, items: items, combinations: combinations)
    }

    private mutating func publisher(_ value: StickerJSONValue?, at path: [String]) -> PackPublisherRef? {
        guard let fields = object(value, at: path) else { return nil }
        let slug = string(fields["slug"], at: path + ["slug"]) { Self.isSlug($0, max: Limits.maxPublisherSlugLength) }
        let name = text(fields["name"], at: path + ["name"], max: Limits.maxPublisherNameLength)
        let verified = boolean(fields["verified"], at: path + ["verified"])
        let official = boolean(fields["official"], at: path + ["official"])
        guard let slug, let name, let verified, let official else { return nil }
        return PackPublisherRef(slug: slug, name: name, verified: verified, official: official)
    }

    private mutating func packText(_ value: StickerJSONValue?, at path: [String]) -> StickerPackText? {
        guard let fields = object(value, at: path) else { return nil }
        let name = text(fields["name"], at: path + ["name"], max: Limits.maxNameLength)
        let description = text(fields["description"], at: path + ["description"], max: Limits.maxDescriptionLength)
        guard let name, let description else { return nil }
        return StickerPackText(name: name, description: description)
    }

    private mutating func category(_ value: StickerJSONValue?, at path: [String]) -> StickerPackCategory? {
        guard let fields = object(value, at: path) else { return nil }
        let key = string(fields["key"], at: path + ["key"]) { Self.isSlug($0, max: Limits.maxCategoryKeyLength) }
        let labels = languageMap(fields["labels"], at: path + ["labels"], frenchFirst: true) {
            $0.text($1, at: $2, max: Limits.maxCategoryLabelLength)
        }
        guard let key, let labels else { return nil }
        return StickerPackCategory(key: key, labels: labels)
    }

    private mutating func combination(_ value: StickerJSONValue?, at path: [String]) -> StickerCombination? {
        guard let fields = object(value, at: path) else { return nil }
        let key = string(fields["key"], at: path + ["key"]) { Self.isSlug($0, max: Limits.maxCombinationKeyLength) }
        let a = string(fields["a"], at: path + ["a"], where: StickerRefPattern.isItemKey)
        let b = string(fields["b"], at: path + ["b"], where: StickerRefPattern.isItemKey)
        let fusion = string(fields["fusion"], at: path + ["fusion"], where: StickerRefPattern.isItemKey)
        guard let key, let a, let b, let fusion else { return nil }
        return StickerCombination(key: key, a: a, b: b, fusion: fusion)
    }

    // MARK: - Un item

    private mutating func item(_ value: StickerJSONValue?, at path: [String]) -> StickerPackRevisionItem? {
        guard let fields = object(value, at: path) else { return nil }
        let key = string(fields["key"], at: path + ["key"], where: StickerRefPattern.isItemKey)
        let titles = languageMap(fields["titles"], at: path + ["titles"], frenchFirst: true) {
            $0.text($1, at: $2, max: Limits.maxTitleLength)
        }
        let alt = text(fields["alt"], at: path + ["alt"], max: Limits.maxAltLength)
        let meaning = self.meaning(fields["meaning"], at: path + ["meaning"])
        let variants = array(fields["variants"], at: path + ["variants"], minimum: 1, maximum: Limits.maxVariants) {
            $0.variant($1, at: $2)
        }
        let zones = fields["zones"] == nil ? []
            : array(fields["zones"], at: path + ["zones"], maximum: Limits.maxZones) { $0.zone($1, at: $2) }
        guard let key, let titles, let alt, let meaning, let variants, let zones else { return nil }
        return StickerPackRevisionItem(key: key, titles: titles, alt: alt, meaning: meaning, variants: variants, zones: zones,
                                       gauges: StickerValueGauge.read(fields["gauges"], slots: zones.map(\.slot)))
    }

    /// L'humeur et le moment ne se refusent pas : hors de `StickerMood`, ou illisible, ils s'effacent de la copie.
    private mutating func meaning(_ value: StickerJSONValue?, at path: [String]) -> StickerPackItemMeaning? {
        guard let fields = object(value, at: path) else { return nil }
        let category = optionalString(fields["category"], at: path + ["category"]) {
            Self.isSlug($0, max: Limits.maxCategoryKeyLength)
        }
        var keywords: [String: [String]]? = [:]
        if let words = fields["keywords"] {
            keywords = languageMap(words, at: path + ["keywords"], frenchFirst: false) { $0.keywords($1, at: $2) }
        }
        guard let category, let keywords else { return nil }
        var mood: StickerMood?
        if case .string(let name)? = fields["mood"] { mood = StickerMood(rawValue: name) }
        return StickerPackItemMeaning(mood: mood, category: category, keywords: keywords, moment: Self.face(fields["moment"]))
    }

    private mutating func keywords(_ value: StickerJSONValue?, at path: [String]) -> [String]? {
        array(value, at: path, maximum: Limits.maxKeywords) { $0.text($1, at: $2, max: Limits.maxKeywordLength) }
    }

    private mutating func variant(_ value: StickerJSONValue?, at path: [String]) -> StickerPackVariant? {
        guard let fields = object(value, at: path) else { return nil }
        let languages = StickerRefLimits.packLanguages + [StickerVariantResolver.anyLanguage]
        let lang = choice(fields["lang"], at: path + ["lang"]) { languages.contains($0) ? $0 : nil }
        let format = choice(fields["format"], at: path + ["format"], StickerAssetFormat.init(rawValue:))
        let sha256 = string(fields["sha256"], at: path + ["sha256"]) { StickerRefPattern.isLowerHex($0, count: 64) }
        let bytes = integer(fields["bytes"], at: path + ["bytes"], in: 1...Limits.maxVariantBytes)
        guard let lang, let format, let sha256, let bytes else { return nil }
        return StickerPackVariant(lang: lang, format: format, sha256: sha256, bytes: bytes)
    }

    private mutating func zone(_ value: StickerJSONValue?, at path: [String]) -> StickerPackTextZone? {
        guard let fields = object(value, at: path) else { return nil }
        let slot = string(fields["slot"], at: path + ["slot"], where: StickerRefPattern.isSlotName)
        let label = text(fields["label"], at: path + ["label"], max: Limits.maxZoneLabelLength)
        let box = self.box(fields["box"], at: path + ["box"])
        let defaultText = text(fields["defaultText"], at: path + ["defaultText"], max: Limits.maxZoneTextLength)
        let maxLength = integer(fields["maxLength"], at: path + ["maxLength"], in: 1...Limits.maxZoneTextLength)
        let maxLines = integer(fields["maxLines"], at: path + ["maxLines"], in: 1...Limits.maxZoneLines)
        let fonts = Limits.minFontSize...Limits.maxFontSize
        let minFontSize = integer(fields["minFontSize"], at: path + ["minFontSize"], in: fonts)
        let maxFontSize = integer(fields["maxFontSize"], at: path + ["maxFontSize"], in: fonts)
        let color = string(fields["color"], at: path + ["color"], where: StickerRefPattern.isColor)
        let weight = choice(fields["weight"], at: path + ["weight"], StickerTextWeight.init(rawValue:))
        let align = choice(fields["align"], at: path + ["align"], StickerTextAlign.init(rawValue:))
        let tilt = Double(Limits.maxZoneRotation)
        let rotation = optionalNumber(fields["rotation"], at: path + ["rotation"], in: -tilt...tilt)
        let font = optionalString(fields["font"], at: path + ["font"], where: StickerRefPattern.isZoneFont)
        guard let slot, let label, let box, let defaultText, let maxLength, let maxLines, let minFontSize, let maxFontSize,
              let color, let weight, let align, let rotation, let font else { return nil }
        return StickerPackTextZone(slot: slot, label: label, box: box, defaultText: defaultText, maxLength: maxLength,
                                   maxLines: maxLines, minFontSize: minFontSize, maxFontSize: maxFontSize, color: color,
                                   weight: weight, align: align, rotation: rotation, font: font,
                                   split: StickerZoneSplit.read(fields["split"], box: box, minFontSize: minFontSize))
    }

    private mutating func box(_ value: StickerJSONValue?, at path: [String]) -> StickerTextBox? {
        guard let fields = object(value, at: path) else { return nil }
        let edges = Limits.minZoneEdge...Limits.canvas
        let x = integer(fields["x"], at: path + ["x"], in: 0...Limits.canvas)
        let y = integer(fields["y"], at: path + ["y"], in: 0...Limits.canvas)
        let width = integer(fields["width"], at: path + ["width"], in: edges)
        let height = integer(fields["height"], at: path + ["height"], in: edges)
        guard let x, let y, let width, let height else { return nil }
        return StickerTextBox(x: x, y: y, width: width, height: height)
    }
}

// MARK: - Les lectures élémentaires

extension StickerManifestShape {

    /// Un objet : ses champs, ou un problème qui arrête.
    mutating func object(_ value: StickerJSONValue?, at path: [String]) -> [String: StickerJSONValue]? {
        guard case .object(let fields)? = value else {
            report(path, aborts: true)
            return nil
        }
        return fields
    }

    mutating func string(_ value: StickerJSONValue?, at path: [String], where rule: (String) -> Bool) -> String? {
        guard case .string(let text)? = value else {
            report(path, aborts: true)
            return nil
        }
        guard rule(text) else {
            report(path, aborts: false)
            return nil
        }
        return text
    }

    /// Un texte tel quel : la loi d'un texte de référence qui montre quelque chose, sans espace à un bord.
    mutating func text(_ value: StickerJSONValue?, at path: [String], max: Int) -> String? {
        string(value, at: path) { Self.isText($0, max: max) }
    }

    mutating func boolean(_ value: StickerJSONValue?, at path: [String]) -> Bool? {
        guard case .bool(let flag)? = value else {
            report(path, aborts: true)
            return nil
        }
        return flag
    }

    /// Une valeur parmi celles d'une liste fermée : toute autre arrête.
    mutating func choice<Choice>(_ value: StickerJSONValue?, at path: [String], _ among: (String) -> Choice?) -> Choice? {
        guard case .string(let raw)? = value, let chosen = among(raw) else {
            report(path, aborts: true)
            return nil
        }
        return chosen
    }

    /// `z.optional(z.nullable(z.int()))` : absent ou nul, il vaut `.some(nil)` ; un refus rend `nil`.
    mutating func optionalInteger(_ value: StickerJSONValue?, at path: [String], in range: ClosedRange<Int>) -> Int?? {
        guard let value, value != .null else { return .some(nil) }
        return integer(value, at: path, in: range).map(Optional.some)
    }

    /// `z.optional(z.string())` : absent, il vaut `.some(nil)` ; un refus rend `nil`. Nul, il est refusé.
    mutating func optionalString(_ value: StickerJSONValue?, at path: [String], where rule: (String) -> Bool) -> String?? {
        guard let value else { return .some(nil) }
        return string(value, at: path, where: rule).map(Optional.some)
    }

    /// `z.optional(z.number())` puis ses bornes : absent, il vaut `.some(nil)` ; un refus rend `nil`. Nul, ou
    /// autre chose qu'un nombre, il arrête ; hors des bornes, il dit un problème.
    mutating func optionalNumber(_ value: StickerJSONValue?, at path: [String], in range: ClosedRange<Double>) -> Double?? {
        guard let value else { return .some(nil) }
        guard case .number(let number) = value, number.isFinite else {
            report(path, aborts: true)
            return nil
        }
        guard range.contains(number) else {
            report(path, aborts: false)
            return nil
        }
        return .some(number)
    }

    /// `z.int()` puis ses bornes : un nombre qui n'est pas un entier arrête ; un entier hors des entiers sûrs
    /// dit les deux problèmes (sa sûreté, puis sa borne) ; un entier hors des bornes en dit un.
    mutating func integer(_ value: StickerJSONValue?, at path: [String], in range: ClosedRange<Int>) -> Int? {
        guard case .number(let number)? = value, number.isFinite, number.rounded(.towardZero) == number else {
            report(path, aborts: true)
            return nil
        }
        guard abs(number) <= StickerJSONValue.maxSafeInteger else {
            report(path, aborts: false)
            report(path, aborts: false)
            return nil
        }
        guard range.contains(Int(number)) else {
            report(path, aborts: false)
            return nil
        }
        return Int(number)
    }

    /// Une liste : chaque élément à son indice, puis ses bornes, que zod juge sur toute valeur qui a une longueur.
    mutating func array<Element>(_ value: StickerJSONValue?, at path: [String], minimum: Int? = nil, maximum: Int,
                                 element read: Reader<Element>) -> [Element]? {
        var elements: [Element]?
        if case .array(let entries)? = value {
            var readEntries: [Element] = []
            var failed = false
            for (index, entry) in entries.enumerated() {
                if let element = read(&self, entry, path + [String(index)]) { readEntries.append(element) } else { failed = true }
            }
            elements = failed ? nil : readEntries
        } else {
            report(path, aborts: true)
        }
        guard let length = value.flatMap(Self.length(of:)) else { return elements }
        if let minimum, !(length >= Double(minimum)) {
            report(path, aborts: false)
            elements = nil
        }
        if !(length <= Double(maximum)) {
            report(path, aborts: false)
            elements = nil
        }
        return elements
    }

    /// Une carte des sept langues : une clé inconnue arrête, `__proto__` est tue (le juge la dit à part), et
    /// le français exigé se juge si rien n'a arrêté la carte.
    mutating func languageMap<Value>(_ value: StickerJSONValue?, at path: [String], frenchFirst: Bool,
                                     entry read: Reader<Value>) -> [String: Value]? {
        guard let fields = object(value, at: path) else { return nil }
        let start = issues.count
        var map: [String: Value] = [:]
        var failed = false
        for (key, entry) in fields.sorted(by: { $0.key < $1.key }) where key != Self.prototypeKey {
            guard StickerRefLimits.packLanguages.contains(key) else {
                report(path + [key], aborts: true)
                failed = true
                continue
            }
            if let entryValue = read(&self, entry, path + [key]) { map[key] = entryValue } else { failed = true }
        }
        if frenchFirst, fields[Self.french] == nil, !issues[start...].contains(where: \.aborts) {
            report(path + [Self.french], aborts: false)
            failed = true
        }
        return failed ? nil : map
    }

    static let prototypeKey = "__proto__"
    private static let french = "fr"

    /// Ce que zod lit comme la longueur d'une valeur : celle d'une liste, d'un texte en unités UTF-16, ou le
    /// champ `length` numérique d'un objet.
    private static func length(of value: StickerJSONValue) -> Double? {
        switch value {
        case .array(let entries): Double(entries.count)
        case .string(let text): Double(text.utf16.count)
        case .object(let fields): if case .number(let length)? = fields["length"] { length } else { nil }
        default: nil
        }
    }

    static func isSlug(_ text: String, max: Int) -> Bool {
        text.utf16.count <= max && StickerRefPattern.isSlug(text)
    }

    static func isText(_ text: String, max: Int) -> Bool {
        StickerTextLaw.isFilledStickerText(text, maxLength: max)
            && [text.utf16.first, text.utf16.last].allSatisfy { edge in
                edge.map { !StickerTextLaw.contains(StickerPackRevisionLimits.textWhitespace, UInt32($0)) } ?? true
            }
    }

    /// Une face de moment valide, lue par la loi du moment ; tout le reste s'efface.
    static func face(_ value: StickerJSONValue?) -> StickerMomentFace? {
        guard let value, let data = try? JSONEncoder().encode(value) else { return nil }
        return try? JSONDecoder().decode(StickerMomentFace.self, from: data)
    }
}
