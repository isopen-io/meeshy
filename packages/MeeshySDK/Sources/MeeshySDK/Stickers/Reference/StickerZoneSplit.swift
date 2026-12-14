import Foundation

// MARK: - Les morceaux d'une zone (#23531)
//
// « Touche pas à / mon frère » sur deux lignes, « 12 » et « 00 » sur les deux
// volets d'une horloge, « Déjà 02 / h 13 ?! » dans une bulle : la valeur d'une
// zone reste UNE, et le lecteur la répartit entre ses morceaux, chacun dans sa
// boîte et à sa taille, dans le style de la zone. Un client qui ignore `split`
// écrit la valeur entière dans la boîte de la zone, qui contient les morceaux.
//
// Miroir de `packages/shared/types/sticker-zone-split.ts` (types) et
// `sticker-zone-pieces.ts` (loi), sur les vecteurs
// `packages/shared/fixtures/sticker-zone-split/`.

public enum StickerZoneSplitLimits {
    public static let minPieces = 2
    public static let maxPieces = 3
    public static let maxSeparatorLength = 3
    public static let maxTemplateLength = 24
    /// Un morceau écrit plus grand qu'une zone : les volets d'une horloge portent des chiffres de 150 px.
    public static let maxFontSize = 192
    /// Les seuls jetons d'un gabarit : les chiffres de l'heure, qui s'écrivent pareil dans toutes les langues.
    public static let timeTokens: Set<String> = ["h", "hh", "mm"]
}

/// Un morceau : sa boîte sur la toile de 512, dans celle de la zone, et la plus grande taille qu'il écrit, sur
/// une ligne. `template` n'est porté que par un morceau d'heure.
public struct StickerZonePiece: Codable, Hashable, Sendable {
    public let box: StickerTextBox
    public let maxFontSize: Int
    public let template: String?

    public init(box: StickerTextBox, maxFontSize: Int, template: String? = nil) {
        self.box = box
        self.maxFontSize = maxFontSize
        self.template = template
    }
}

/// Comment la valeur d'une zone se répartit entre ses morceaux.
public enum StickerZoneSplit: Hashable, Sendable {
    /// Le texte se coupe entre deux mots, au plus près de la largeur de chaque morceau.
    case words([StickerZonePiece])
    /// La valeur se coupe à son séparateur (« 12:00 » → « 12 », « 00 »).
    case parts(separator: String, [StickerZonePiece])
    /// Chaque morceau écrit son gabarit, rempli des chiffres de l'heure saisie.
    case time([StickerZonePiece])

    public var pieces: [StickerZonePiece] {
        switch self {
        case .words(let pieces), .parts(_, let pieces), .time(let pieces): pieces
        }
    }

    /// Le genre, sous le nom que porte le manifeste.
    public var by: String {
        switch self {
        case .words: "mots"
        case .parts: "parts"
        case .time: "heure"
        }
    }
}

// MARK: - L'écriture, à la forme du manifeste

extension StickerZoneSplit: Encodable {
    private enum CodingKeys: String, CodingKey {
        case by, separator, pieces
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(by, forKey: .by)
        if case .parts(let separator, _) = self { try container.encode(separator, forKey: .separator) }
        try container.encode(pieces, forKey: .pieces)
    }
}

// MARK: - La lecture, comme `readStickerZoneSplit`

extension StickerZoneSplit {

    private typealias Limits = StickerZoneSplitLimits

    /// La répartition lue à côté d'une zone ; `nil` quand elle se retire : un genre inconnu, un morceau hors de
    /// la boîte de la zone ou sous sa plus petite taille, un gabarit qui nomme autre chose que les chiffres de
    /// l'heure. Elle ne refuse jamais la zone, qui écrit alors sa valeur entière.
    public static func read(_ value: StickerJSONValue?, box zone: StickerTextBox, minFontSize: Int) -> StickerZoneSplit? {
        guard case .object(let fields)? = value, case .string(let by)? = fields["by"],
              case .array(let entries)? = fields["pieces"],
              (Limits.minPieces...Limits.maxPieces).contains(entries.count) else { return nil }
        let pieces = entries.compactMap { Self.piece($0, timed: by == "heure") }
        guard pieces.count == entries.count,
              pieces.allSatisfy({ Self.inside($0.box, zone) && $0.maxFontSize >= minFontSize }) else { return nil }
        switch by {
        case "mots":
            return .words(pieces)
        case "parts":
            guard case .string(let separator)? = fields["separator"],
                  (1...Limits.maxSeparatorLength).contains(separator.utf16.count),
                  !separator.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
            return .parts(separator: separator, pieces)
        case "heure":
            guard pieces.allSatisfy({ $0.template.map(Self.isTemplate) ?? false }) else { return nil }
            return .time(pieces)
        default:
            return nil
        }
    }

    /// Un gabarit d'heure : au moins un jeton, rien que des jetons connus, aucune accolade orpheline.
    public static func isTemplate(_ template: String) -> Bool {
        let names = Self.tokenNames(in: template)
        let rest = template.replacingOccurrences(of: #"\{[a-z]+\}"#, with: "", options: .regularExpression)
        return !names.isEmpty && names.allSatisfy(Limits.timeTokens.contains) && !rest.contains("{") && !rest.contains("}")
    }

    private static func tokenNames(in template: String) -> [String] {
        guard let regex = try? NSRegularExpression(pattern: #"\{([a-z]+)\}"#) else { return [] }
        let text = template as NSString
        return regex.matches(in: template, range: NSRange(location: 0, length: text.length)).map { text.substring(with: $0.range(at: 1)) }
    }

    private static func piece(_ value: StickerJSONValue, timed: Bool) -> StickerZonePiece? {
        guard case .object(let fields) = value,
              let box = Self.box(fields["box"]),
              let maxFontSize = fields["maxFontSize"]?.integer(in: StickerPackRevisionLimits.minFontSize...Limits.maxFontSize) else { return nil }
        guard timed else { return StickerZonePiece(box: box, maxFontSize: maxFontSize) }
        guard case .string(let template)? = fields["template"],
              (1...Limits.maxTemplateLength).contains(template.utf16.count) else { return nil }
        return StickerZonePiece(box: box, maxFontSize: maxFontSize, template: template)
    }

    private static func box(_ value: StickerJSONValue?) -> StickerTextBox? {
        let canvas = StickerPackRevisionLimits.canvas
        let edges = StickerPackRevisionLimits.minZoneEdge...canvas
        guard let x = value?["x"]?.integer(in: 0...canvas), let y = value?["y"]?.integer(in: 0...canvas),
              let width = value?["width"]?.integer(in: edges), let height = value?["height"]?.integer(in: edges) else { return nil }
        return StickerTextBox(x: x, y: y, width: width, height: height)
    }

    private static func inside(_ piece: StickerTextBox, _ zone: StickerTextBox) -> Bool {
        piece.x >= zone.x && piece.y >= zone.y && piece.x + piece.width <= zone.x + zone.width && piece.y + piece.height <= zone.y + zone.height
    }
}

// MARK: - La coupe, comme `stickerZonePieceTexts`

extension StickerZoneSplit {

    /// Les parts d'une valeur, une par morceau dans l'ordre ; `nil` quand la valeur s'écrit entière dans la zone.
    public func texts(for value: String) -> [String]? {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        switch self {
        case .words(let pieces):
            return StickerCatalogueInstantFlow.pieces(of: trimmed, widths: pieces.map { Double($0.box.width) })
        case .parts(let separator, let pieces):
            let parts = trimmed.components(separatedBy: separator)
            guard parts.count >= pieces.count else { return nil }
            return pieces.indices.map { parts[$0].trimmingCharacters(in: .whitespacesAndNewlines) }
        case .time(let pieces):
            guard let time = StickerCatalogueInstantClock.time(in: trimmed) else { return nil }
            let tokens = [("{h}", String(time.hours)), ("{hh}", String(format: "%02d", time.hours)), ("{mm}", String(format: "%02d", time.minutes))]
            return pieces.map { piece in
                let filled = tokens.reduce(piece.template ?? "") { $0.replacingOccurrences(of: $1.0, with: $1.1) }
                return filled.split(whereSeparator: \.isWhitespace).joined(separator: " ")
            }
        }
    }
}

// MARK: - L'écriture d'une zone, comme `stickerZoneWritten`

/// Ce que le lecteur écrit : une boîte et son texte, mis en page par la loi commune (`StickerTextLayout`).
public struct StickerZoneWriting: Equatable, Sendable {
    public let zone: StickerPackTextZone
    public let text: String

    public init(zone: StickerPackTextZone, text: String) {
        self.zone = zone
        self.text = text
    }
}

extension StickerPackTextZone {

    /// Ce que la zone écrit pour cette valeur : un morceau par part non vide, sur une ligne, à sa taille, dans le
    /// style de la zone ; la zone entière quand elle n'a pas de morceaux ou que la valeur ne se coupe pas ; rien
    /// pour une valeur blanche.
    public func written(_ value: String) -> [StickerZoneWriting] {
        guard !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return [] }
        let plain = piece(box: box, maxFontSize: maxFontSize, maxLines: maxLines)
        guard let split, let texts = split.texts(for: value) else { return [StickerZoneWriting(zone: plain, text: value)] }
        return zip(split.pieces, texts).compactMap { piece, text in
            text.isEmpty ? nil : StickerZoneWriting(zone: self.piece(box: piece.box, maxFontSize: piece.maxFontSize, maxLines: 1), text: text)
        }
    }

    private func piece(box: StickerTextBox, maxFontSize: Int, maxLines: Int) -> StickerPackTextZone {
        StickerPackTextZone(slot: slot, label: label, box: box, defaultText: defaultText, maxLength: maxLength, maxLines: maxLines,
                            minFontSize: minFontSize, maxFontSize: maxFontSize, color: color, weight: weight, align: align,
                            rotation: rotation, font: font)
    }
}
