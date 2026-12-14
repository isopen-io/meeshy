import Foundation

/// La lecture d'une jauge comme la lit `stickerGaugeSchema` (zod) : chaque champ connu, typé et borné, les clés
/// inconnues dehors. Une jauge illisible ne refuse rien : elle se retire (`readStickerGauges`).
extension StickerValueGauge {

    private typealias Limits = StickerGaugeLimits

    /// Les jauges qu'un lecteur comprend, dans l'ordre, au plus `maxGauges` ; une jauge qui lit un emplacement
    /// hors de `slots` se retire aussi.
    public static func read(_ value: StickerJSONValue?, slots: [String]) -> [StickerValueGauge] {
        guard case .array(let entries)? = value else { return [] }
        return entries.prefix(Limits.maxGauges).compactMap { entry in
            guard let gauge = StickerValueGauge(json: entry), slots.contains(gauge.slot) else { return nil }
            return gauge
        }
    }

    init?(json value: StickerJSONValue) {
        guard case .object(let fields) = value,
              case .string(let slot)? = fields["slot"], !slot.isEmpty, slot.utf16.count <= Limits.maxSlotLength,
              case .string(let name)? = fields["reading"], let reading = StickerGaugeReading(rawValue: name),
              let min = Self.number(fields["min"]), let max = Self.number(fields["max"]),
              let floor = Self.unit(fields["floor"]), let ceil = Self.unit(fields["ceil"]),
              let log = Self.flag(fields["log"]), let invert = Self.flag(fields["invert"]),
              let matrix = Self.matrix(fields["m"]),
              case .array(let entries)? = fields["pieces"], (1...Limits.maxPieces).contains(entries.count) else { return nil }
        let pieces = entries.compactMap(Self.piece)
        guard pieces.count == entries.count, min < max, floor <= ceil, !log || min > 0,
              Self.knobsFollowPaintedPieces(pieces) else { return nil }
        self.init(slot: slot, reading: reading, min: min, max: max, log: log, invert: invert,
                  floor: floor, ceil: ceil, m: matrix.value, pieces: pieces)
    }

    private static func knobsFollowPaintedPieces(_ pieces: [StickerGaugePiece]) -> Bool {
        pieces.enumerated().allSatisfy { index, piece in
            guard case .knob(let knob) = piece else { return true }
            guard knob.on < index else { return false }
            if case .knob = pieces[knob.on] { return false }
            return true
        }
    }

    // MARK: - Les pièces

    private static func piece(_ value: StickerJSONValue) -> StickerGaugePiece? {
        guard case .object(let f) = value, case .string(let kind)? = f["kind"] else { return nil }
        switch kind {
        case "arc":
            guard let cx = coordinate(f["cx"]), let cy = coordinate(f["cy"]), let r = positive(f["r"]),
                  let start = angle(f["start"]), let sweep = angle(f["sweep"]), let width = positive(f["width"]),
                  let cap = Self.cap(f["cap"]), let paint = Self.paint(f["paint"]), let bands = Self.bands(f["bands"]),
                  let opacity = Self.opacity(f["opacity"]) else { return nil }
            return .arc(StickerGaugeArc(cx: cx, cy: cy, r: r, start: start, sweep: sweep, width: width,
                                        cap: cap, paint: paint, bands: bands.value, opacity: opacity))
        case "barre":
            guard let x = coordinate(f["x"]), let y = coordinate(f["y"]), let width = positive(f["width"]),
                  let height = positive(f["height"]), let radius = length(f["radius"]), let floor = length(f["floor"]),
                  let paint = Self.paint(f["paint"]), let bands = Self.bands(f["bands"]), let opacity = Self.opacity(f["opacity"]) else { return nil }
            return .bar(StickerGaugeBar(x: x, y: y, width: width, height: height, radius: radius, floor: floor,
                                        paint: paint, bands: bands.value, opacity: opacity))
        case "aiguille":
            guard let cx = coordinate(f["cx"]), let cy = coordinate(f["cy"]), let from = length(f["from"]),
                  let to = positive(f["to"]), let start = angle(f["start"]), let sweep = angle(f["sweep"]),
                  let width = positive(f["width"]), let cap = Self.cap(f["cap"]), let paint = Self.paint(f["paint"]),
                  let opacity = Self.opacity(f["opacity"]) else { return nil }
            return .needle(StickerGaugeNeedle(cx: cx, cy: cy, from: from, to: to, start: start, sweep: sweep,
                                              width: width, cap: cap, paint: paint, opacity: opacity))
        case "bouton":
            guard let on = f["on"]?.integer(in: 0...(Limits.maxPieces - 1)), let r = positive(f["r"]),
                  let fill = color(f["fill"]), let stroke = nullableColor(f["stroke"]),
                  let strokeWidth = length(f["strokeWidth"]) else { return nil }
            return .knob(StickerGaugeKnob(on: on, r: r, fill: fill, stroke: stroke.value, strokeWidth: strokeWidth))
        default:
            return nil
        }
    }

    private static func paint(_ value: StickerJSONValue?) -> StickerGaugePaint? {
        if let color = Self.color(value?["color"]) { return .color(color) }
        guard let gradient = value?["gradient"], let from = color(gradient["from"]), let to = color(gradient["to"]),
              let x1 = unit(gradient["x1"]), let y1 = unit(gradient["y1"]),
              let x2 = unit(gradient["x2"]), let y2 = unit(gradient["y2"]) else { return nil }
        return .gradient(from: from, to: to, x1: x1, y1: y1, x2: x2, y2: y2)
    }

    /// Absent ⇒ `Present(nil)` ; présent, une liste montante d'au plus `maxBands` bandes, ou rien.
    private static func bands(_ value: StickerJSONValue?) -> Present<[StickerGaugeBand]>? {
        guard let value else { return Present(value: nil) }
        guard case .array(let entries) = value, entries.count <= Limits.maxBands else { return nil }
        let bands = entries.compactMap { entry -> StickerGaugeBand? in
            guard let upTo = unit(entry["upTo"]), let paint = Self.paint(entry["paint"]) else { return nil }
            return StickerGaugeBand(upTo: upTo, paint: paint)
        }
        let rising = bands.indices.allSatisfy { $0 == 0 || bands[$0].upTo > bands[$0 - 1].upTo }
        return bands.count == entries.count && rising ? Present(value: bands) : nil
    }

    // MARK: - Les valeurs

    /// Un champ facultatif lu : `value` nil quand il est absent.
    struct Present<Value> {
        let value: Value?
    }

    private static func number(_ value: StickerJSONValue?) -> Double? {
        guard case .number(let number)? = value, number.isFinite else { return nil }
        return number
    }

    private static func bounded(_ value: StickerJSONValue?, _ range: ClosedRange<Double>) -> Double? {
        guard let found = number(value), range.contains(found) else { return nil }
        return found
    }

    private static func coordinate(_ value: StickerJSONValue?) -> Double? { bounded(value, Limits.minCoordinate...Limits.maxCoordinate) }
    private static func length(_ value: StickerJSONValue?) -> Double? { bounded(value, 0...Limits.maxLength) }
    private static func angle(_ value: StickerJSONValue?) -> Double? { bounded(value, -Limits.maxAngle...Limits.maxAngle) }
    private static func unit(_ value: StickerJSONValue?) -> Double? { bounded(value, 0...1) }

    private static func positive(_ value: StickerJSONValue?) -> Double? {
        guard let number = length(value), number > 0 else { return nil }
        return number
    }

    private static func opacity(_ value: StickerJSONValue?) -> Double? {
        guard let number = unit(value), number > 0 else { return nil }
        return number
    }

    private static func cap(_ value: StickerJSONValue?) -> StickerGaugeCap? {
        guard case .string(let name)? = value else { return nil }
        return StickerGaugeCap(rawValue: name)
    }

    /// Absent ⇒ `false` ; présent, seulement `true` (`z.optional(z.literal(true))`).
    private static func flag(_ value: StickerJSONValue?) -> Bool? {
        switch value {
        case nil: return false
        case .bool(true)?: return true
        default: return nil
        }
    }

    private static func matrix(_ value: StickerJSONValue?) -> Present<[Double]>? {
        guard let value else { return Present(value: nil) }
        guard case .array(let entries) = value, entries.count == 6 else { return nil }
        let numbers = entries.compactMap { number($0) }
        return numbers.count == 6 ? Present(value: numbers) : nil
    }

    private static let colorPattern = LiteralRegex.compile(pattern: "^#[0-9a-fA-F]{6}$")

    private static func color(_ value: StickerJSONValue?) -> String? {
        guard case .string(let text)? = value else { return nil }
        let range = NSRange(text.startIndex..., in: text)
        return colorPattern.firstMatch(in: text, range: range) == nil ? nil : text
    }

    private static func nullableColor(_ value: StickerJSONValue?) -> Present<String>? {
        if case .null? = value { return Present(value: nil) }
        guard let color = Self.color(value) else { return nil }
        return Present(value: color)
    }
}
