import Foundation

/// **Les jauges d'un Instant (#23532)** — le miroir de `packages/shared/types/sticker-gauge.ts`.
///
/// Une pièce graduée (l'anneau d'une batterie, l'aiguille d'un compteur, la barre d'un sondage) MONTRE la
/// valeur que l'Instant écrit. Le film publié ne la porte pas : comme le texte d'une zone, le client la peint
/// par-dessus le film, à la valeur saisie dans l'emplacement `slot` :
/// 1. `StickerValueGauge.value(_:in:)` tire un nombre du texte selon la lecture déclarée ;
/// 2. `fraction(for:)` le porte entre les bornes, linéaire ou logarithmique, retourné avec `invert` ;
/// 3. `shapes(at:)` pose chaque pièce à cette fraction, dans le repère de la jauge (`m` par-dessus).
///
/// Une jauge que ce lecteur ne comprend pas se retire seule, sans refuser le manifeste (`read(_:slots:)`).
public struct StickerValueGauge: Hashable, Sendable, Encodable {
    public let slot: String
    public let reading: StickerGaugeReading
    public let min: Double
    public let max: Double
    /// Une échelle logarithmique (une distance de 100 m à 10 000 km) ; `min` est alors positif.
    public let log: Bool
    /// La jauge se remplit quand la valeur BAISSE (un compte à rebours, une arrivée).
    public let invert: Bool
    /// La fraction peinte ne sort pas de [`floor`, `ceil`].
    public let floor: Double
    public let ceil: Double
    /// La matrice du dessin `[a, b, c, d, e, f]`, appliquée à toutes les pièces ; absente, l'identité.
    public let m: [Double]?
    public let pieces: [StickerGaugePiece]

    private enum CodingKeys: String, CodingKey { case slot, reading, min, max, log, invert, floor, ceil, m, pieces }

    public func encode(to encoder: any Encoder) throws {
        var fields = encoder.container(keyedBy: CodingKeys.self)
        try fields.encode(slot, forKey: .slot)
        try fields.encode(reading, forKey: .reading)
        try fields.encode(min, forKey: .min)
        try fields.encode(max, forKey: .max)
        if log { try fields.encode(true, forKey: .log) }
        if invert { try fields.encode(true, forKey: .invert) }
        try fields.encode(floor, forKey: .floor)
        try fields.encode(ceil, forKey: .ceil)
        try fields.encodeIfPresent(m, forKey: .m)
        try fields.encode(pieces, forKey: .pieces)
    }
}

public enum StickerGaugeReading: String, Hashable, Sendable, Codable, CaseIterable {
    case nombre, pourcentage, fraction, duree, heure, distance
}

/// `STICKER_GAUGE_LIMITS` de `packages/shared/types/sticker-gauge.ts`.
public enum StickerGaugeLimits {
    public static let maxGauges = 2
    public static let maxPieces = 4
    public static let maxBands = 4
    public static let minCoordinate = -512.0
    public static let maxCoordinate = 1024.0
    public static let maxLength = 512.0
    public static let maxAngle = 720.0
    public static let maxSlotLength = 32
}

/// Une couleur pleine, ou un dégradé linéaire posé sur la boîte de la pièce peinte (`objectBoundingBox`).
public enum StickerGaugePaint: Hashable, Sendable, Encodable {
    case color(String)
    case gradient(from: String, to: String, x1: Double, y1: Double, x2: Double, y2: Double)

    private enum CodingKeys: String, CodingKey { case color, gradient }
    private enum GradientKeys: String, CodingKey { case from, to, x1, y1, x2, y2 }

    public func encode(to encoder: any Encoder) throws {
        var fields = encoder.container(keyedBy: CodingKeys.self)
        switch self {
        case .color(let color):
            try fields.encode(color, forKey: .color)
        case let .gradient(from, to, x1, y1, x2, y2):
            var gradient = fields.nestedContainer(keyedBy: GradientKeys.self, forKey: .gradient)
            try gradient.encode(from, forKey: .from)
            try gradient.encode(to, forKey: .to)
            try gradient.encode(x1, forKey: .x1)
            try gradient.encode(y1, forKey: .y1)
            try gradient.encode(x2, forKey: .x2)
            try gradient.encode(y2, forKey: .y2)
        }
    }
}

/// Une peinture qui change avec la valeur : la première bande dont `upTo` atteint la fraction l'emporte.
public struct StickerGaugeBand: Hashable, Sendable, Encodable {
    public let upTo: Double
    public let paint: StickerGaugePaint
}

public enum StickerGaugeCap: String, Hashable, Sendable, Encodable {
    case round, butt
}

/// Un arc tracé depuis `start` sur `sweep` × la fraction, en degrés, 0 à trois heures, sens des aiguilles.
public struct StickerGaugeArc: Hashable, Sendable {
    public let cx, cy, r, start, sweep, width: Double
    public let cap: StickerGaugeCap
    public let paint: StickerGaugePaint
    public let bands: [StickerGaugeBand]?
    public let opacity: Double
}

/// Une barre qui s'allonge vers la droite : `width` × la fraction, jamais moins de `floor` points.
public struct StickerGaugeBar: Hashable, Sendable {
    public let x, y, width, height, radius, floor: Double
    public let paint: StickerGaugePaint
    public let bands: [StickerGaugeBand]?
    public let opacity: Double
}

/// Une aiguille qui tourne autour de (`cx`, `cy`), tracée du rayon `from` au rayon `to`.
public struct StickerGaugeNeedle: Hashable, Sendable {
    public let cx, cy, from, to, start, sweep, width: Double
    public let cap: StickerGaugeCap
    public let paint: StickerGaugePaint
    public let opacity: Double
}

/// Un bouton posé au bout d'une pièce précédente (`on`, son rang dans `pieces`).
public struct StickerGaugeKnob: Hashable, Sendable {
    public let on: Int
    public let r: Double
    public let fill: String
    public let stroke: String?
    public let strokeWidth: Double
}

public enum StickerGaugePiece: Hashable, Sendable, Encodable {
    case arc(StickerGaugeArc)
    case bar(StickerGaugeBar)
    case needle(StickerGaugeNeedle)
    case knob(StickerGaugeKnob)

    private enum CodingKeys: String, CodingKey {
        case kind, cx, cy, r, start, sweep, width, cap, paint, bands, opacity
        case x, y, height, radius, floor, from, to, on, fill, stroke, strokeWidth
    }

    public func encode(to encoder: any Encoder) throws {
        var fields = encoder.container(keyedBy: CodingKeys.self)
        switch self {
        case .arc(let arc):
            try fields.encode("arc", forKey: .kind)
            try Self.encode([(.cx, arc.cx), (.cy, arc.cy), (.r, arc.r), (.start, arc.start), (.sweep, arc.sweep), (.width, arc.width)], in: &fields)
            try fields.encode(arc.cap, forKey: .cap)
            try fields.encode(arc.paint, forKey: .paint)
            try fields.encodeIfPresent(arc.bands, forKey: .bands)
            try fields.encode(arc.opacity, forKey: .opacity)
        case .bar(let bar):
            try fields.encode("barre", forKey: .kind)
            try Self.encode([(.x, bar.x), (.y, bar.y), (.width, bar.width), (.height, bar.height), (.radius, bar.radius), (.floor, bar.floor)], in: &fields)
            try fields.encode(bar.paint, forKey: .paint)
            try fields.encodeIfPresent(bar.bands, forKey: .bands)
            try fields.encode(bar.opacity, forKey: .opacity)
        case .needle(let needle):
            try fields.encode("aiguille", forKey: .kind)
            try Self.encode([(.cx, needle.cx), (.cy, needle.cy), (.from, needle.from), (.to, needle.to),
                             (.start, needle.start), (.sweep, needle.sweep), (.width, needle.width)], in: &fields)
            try fields.encode(needle.cap, forKey: .cap)
            try fields.encode(needle.paint, forKey: .paint)
            try fields.encode(needle.opacity, forKey: .opacity)
        case .knob(let knob):
            try fields.encode("bouton", forKey: .kind)
            try fields.encode(knob.on, forKey: .on)
            try fields.encode(knob.r, forKey: .r)
            try fields.encode(knob.fill, forKey: .fill)
            if let stroke = knob.stroke { try fields.encode(stroke, forKey: .stroke) } else { try fields.encodeNil(forKey: .stroke) }
            try fields.encode(knob.strokeWidth, forKey: .strokeWidth)
        }
    }

    private static func encode(_ numbers: [(CodingKeys, Double)], in fields: inout KeyedEncodingContainer<CodingKeys>) throws {
        for (key, number) in numbers { try fields.encode(number, forKey: key) }
    }
}
