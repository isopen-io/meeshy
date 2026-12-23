import Foundation

/// La durée d'un extrait : tout, une durée fixe, ou une part du média.
public enum ImagerClipLength: String, CaseIterable, Codable, Sendable {
    case s3, s5, s6, s15, s30, s60, q1, q2, q3, all

    public static let `default`: ImagerClipLength = .all

    /// Les secondes d'une durée fixe — `nil` : une part, ou tout.
    public var seconds: Double? {
        switch self {
        case .s3: return 3
        case .s5: return 5
        case .s6: return 6
        case .s15: return 15
        case .s30: return 30
        case .s60: return 60
        case .q1, .q2, .q3, .all: return nil
        }
    }

    /// La durée d'un format enregistré avant l'extrait : une minute était son
    /// défaut, jamais un choix — elle se relit « tout ».
    static func legacy(seconds: Int?) -> ImagerClipLength {
        switch seconds {
        case 15: return .s15
        case 30: return .s30
        default: return .default
        }
    }

    /// Les quarts du média — `nil` : une durée fixe, ou tout.
    public var quarters: Int? {
        switch self {
        case .q1: return 1
        case .q2: return 2
        case .q3: return 3
        default: return nil
        }
    }
}

public struct ImagerClipWindow: Equatable, Sendable {
    public let start: Double
    public let duration: Double

    public init(start: Double, duration: Double) {
        self.start = start
        self.duration = duration
    }

    public var end: Double { start + duration }
}

public enum ImagerClipHandle: String, CaseIterable, Sendable {
    case start, end
}

/// **L'EXTRAIT D'UN SON OU D'UNE VIDÉO** (#25964) — LOI PURE à trois miroirs,
/// contrat `docs/product/imager-vue-finale.md` § 9, vecteurs
/// `packages/shared/fixtures/imager/clip.vectors.json`. Tout par défaut ; sinon
/// une durée, une part, ou deux poignées. La fenêtre tient toujours dans le
/// média, dure au moins une seconde, et six au plus en GIF.
public struct ImagerClipLaw: Equatable, Sendable {
    public static let minimum = 1.0
    public static let gifMaximum = 6.0
    /// Sans durée connue, on anime six secondes depuis le début.
    public static let unknown = 6.0
    static let longMedia = 60.0

    public let isGIF: Bool
    /// La durée du média, en secondes — `nil` : inconnue.
    public let total: Double?

    public init(isGIF: Bool, total: Double?) {
        self.isGIF = isGIF
        self.total = total.flatMap { $0.isFinite && $0 > 0 ? $0 : nil }
    }

    public var lengths: [ImagerClipLength] {
        guard let total else { return [] }
        let fixed = (isGIF ? [ImagerClipLength.s3, .s6] : [.s5, .s15, .s30, .s60]).filter { ($0.seconds ?? 0) < total }
        if isGIF { return total <= Self.gifMaximum ? fixed + [.all] : fixed }
        return fixed + (total > Self.longMedia ? [.q1, .q2, .q3] : []) + [.all]
    }

    public var defaultLength: ImagerClipLength {
        isGIF && (total ?? 0) > Self.gifMaximum ? .s6 : .all
    }

    public func window(length: ImagerClipLength, start: Double) -> ImagerClipWindow {
        guard let total else { return ImagerClipWindow(start: 0, duration: Self.unknown) }
        let wanted = length.seconds ?? Double(length.quarters ?? 4) / 4 * total
        let duration = max(floor(of: total), min(wanted, ceiling(of: total)))
        let asked = start.isFinite ? start : 0
        return ImagerClipWindow(start: Self.milli(min(max(0, asked), total - duration)), duration: Self.milli(duration))
    }

    /// Tirer une poignée : l'autre bord ne bouge pas.
    public func trimmed(_ window: ImagerClipWindow, handle: ImagerClipHandle, to seconds: Double) -> ImagerClipWindow {
        guard let total else { return window }
        switch handle {
        case .start:
            let start = min(max(0, window.end - ceiling(of: total), seconds), window.end - floor(of: total))
            return ImagerClipWindow(start: Self.milli(start), duration: Self.milli(window.end - start))
        case .end:
            let end = max(min(total, window.start + ceiling(of: total), seconds), window.start + floor(of: total))
            return ImagerClipWindow(start: Self.milli(window.start), duration: Self.milli(end - window.start))
        }
    }

    private func ceiling(of total: Double) -> Double { isGIF ? min(Self.gifMaximum, total) : total }
    private func floor(of total: Double) -> Double { min(Self.minimum, total) }
    private static func milli(_ seconds: Double) -> Double { (seconds * 1000).rounded() / 1000 }
}
