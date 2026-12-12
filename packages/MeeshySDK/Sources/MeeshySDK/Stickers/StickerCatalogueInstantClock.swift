import Foundation

// MARK: - Un cadran à aiguilles montre l'heure de son emplacement (#23606)
//
// Sur un cadran, l'heure n'est pas écrite : elle est DESSINÉE par deux
// aiguilles. Le film sans donnée les retire ; le client les repeint, tournées
// autour du pivot jusqu'à l'heure de l'emplacement (ou l'heure qui court, pour
// un Instant parti en direct), puis le cache du pivot par-dessus.
//
// Miroir de `CatalogueInstantClock` et `catalogueInstantClockRotations()`
// (`packages/shared/types/sticker-catalogue-instants.ts`).

/// Une aiguille, telle que le dessin la peint : un polygone dans le repère du dessin.
public struct StickerCatalogueInstantHand: Decodable, Equatable, Sendable {
    public enum Unit: String, Decodable, Sendable {
        case heure, minute
    }

    public let unit: Unit
    /// L'angle où le dessin la pose, en degrés, dans le sens des aiguilles depuis midi.
    public let angle: Double
    public let points: [[Double]]
    public let layers: [StickerCatalogueInstantLayer]

    public init(unit: Unit, angle: Double, points: [[Double]], layers: [StickerCatalogueInstantLayer]) {
        self.unit = unit
        self.angle = angle
        self.points = points
        self.layers = layers
    }

    /// L'angle de cette aiguille à cette heure. Miroir de `catalogueInstantHandAngle()`.
    public func angle(at time: StickerCatalogueInstantClock.Time) -> Double {
        switch unit {
        case .minute: Double(time.minutes) * 6
        case .heure: (Double(time.hours % 12) + Double(time.minutes) / 60) * 30
        }
    }
}

/// Le cache du pivot, repeint par-dessus les aiguilles.
public struct StickerCatalogueInstantCap: Decodable, Equatable, Sendable {
    public let r: Double
    public let fill: String
}

/// Un cadran : son emplacement, l'heure qu'il montre, son pivot, ses aiguilles.
public struct StickerCatalogueInstantClock: Decodable, Equatable, Sendable {
    public struct Time: Equatable, Sendable {
        public let hours: Int
        public let minutes: Int
    }

    public let slot: String
    /// L'heure que le dessin montre (« 18:42 ») : la valeur par défaut de l'emplacement.
    public let text: String
    public let cx: Double
    public let cy: Double
    public let hands: [StickerCatalogueInstantHand]
    public let cap: StickerCatalogueInstantCap?

    /// L'heure qu'une valeur écrit : « 19:53 », « 7h15 », « 19 h 53 », « 20 h ».
    /// Miroir de `catalogueInstantClockTime()`.
    public static func time(in value: String) -> Time? {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        let hours = trimmed.prefix(while: \.isASCIIDigit)
        guard (1...2).contains(hours.count) else { return nil }
        let rest = trimmed.dropFirst(hours.count).drop(while: \.isWhitespace)
        guard let separator = rest.first, ":hH.".contains(separator) else { return nil }
        let tail = rest.dropFirst().drop(while: \.isWhitespace)
        let minutes = tail.prefix(while: \.isASCIIDigit)
        guard (minutes.isEmpty || minutes.count == 2), tail.dropFirst(minutes.count).allSatisfy(\.isWhitespace),
              let h = Int(hours), h < 24 else { return nil }
        let m = Int(minutes) ?? 0
        return m < 60 ? Time(hours: h, minutes: m) : nil
    }

    /// La rotation à donner à chaque aiguille, en degrés, pour qu'elle montre l'heure de cette valeur ;
    /// sans heure lisible, aucune. Miroir de `catalogueInstantClockRotations()`.
    public func rotations(for value: String?) -> [Double] {
        guard let value, let time = Self.time(in: value) else { return hands.map { _ in 0 } }
        return hands.map { $0.angle(at: time) - $0.angle }
    }
}

private extension Character {
    var isASCIIDigit: Bool { isASCII && isNumber }
}
