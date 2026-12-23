import Foundation

// MARK: - La profondeur d'un fond (#25915, #25917)
//
// MIROIR du bloc `depth` de `packages/shared/types/appearance-design.ts` : un
// dégradé peint à la place de l'aplat (`backdrop`) et jusqu'à deux couches de
// tuile sous la forme du fond, chacune avec sa DÉRIVE (la fraction du
// défilement du fil qu'elle suit ; la tuile du motif suit à 0,25). Facultative
// et ADDITIVE : le SDK la lit en tolérant — un bloc illisible coûte la
// profondeur, jamais le fond ; une couche illisible coûte la couche seule.

/// Où un modèle se peint, et l'encre la plus dense qu'y porte un motif (`PATTERN_CAP` du contrat) :
/// sous un fil un motif reste DISCRET, une bannière n'a aucun texte à laisser lire.
public enum AppearanceSurface: String, Sendable, Hashable {
    case wallpaper
    case banner

    public var maxPatternInk: Double {
        switch self {
        case .wallpaper: return 0.12
        case .banner: return 0.32
        }
    }
}

/// Une couche de profondeur : une tuile comme celle d'un motif, plus sa dérive.
public struct AppearanceDepthLayer: Codable, Hashable, Sendable {
    public static let maxPaths = 24

    public let tile: AppearanceDesignTile
    /// La fraction du défilement que la couche suit, dans `[0 ; 0,5]` : plus faible, plus lointaine.
    public let drift: Double

    public init(tile: AppearanceDesignTile, drift: Double) {
        self.tile = tile
        self.drift = drift
    }

    /// L'encre de la couche : celle de son trait le plus dense.
    public var ink: Double { tile.paths.map(\.opacity).max() ?? 0 }

    var pathLength: Int { tile.paths.reduce(0) { $0 + $1.d.utf16.count } }

    private enum CodingKeys: String, CodingKey {
        case width, height, scale, rotation, paths, drift
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        tile = try AppearanceDesignTile(from: decoder)
        drift = try c.decode(Double.self, forKey: .drift)
        guard Self.isWithinContract(tile: tile, drift: drift) else {
            throw DecodingError.dataCorruptedError(forKey: .drift, in: c, debugDescription: "couche de profondeur hors du contrat")
        }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(tile.width, forKey: .width)
        try c.encode(tile.height, forKey: .height)
        try c.encode(tile.scale, forKey: .scale)
        try c.encode(tile.rotation, forKey: .rotation)
        try c.encode(tile.paths, forKey: .paths)
        try c.encode(drift, forKey: .drift)
    }

    /// Les bornes de `depthLayerSchema` ; l'encre au plafond du SCHÉMA (celui d'une bannière), la
    /// surface resserrant au rendu (`AppearanceDepth.layersByDistance(for:)`).
    static func isWithinContract(tile: AppearanceDesignTile, drift: Double) -> Bool {
        let scale: ClosedRange<Double> = 0.5...3
        let rotation: ClosedRange<Double> = -45...45
        let drifts: ClosedRange<Double> = 0...AppearanceDepth.maxDrift
        let paths: ClosedRange<Int> = 1...maxPaths
        let shaped: Bool = isSide(tile.width) && isSide(tile.height) && scale.contains(tile.scale) && rotation.contains(tile.rotation)
        let drawn: Bool = paths.contains(tile.paths.count) && tile.paths.allSatisfy(strokeIsWithinContract)
        let inked: Bool = (tile.paths.map(\.opacity).max() ?? 0) <= AppearanceSurface.banner.maxPatternInk
        return shaped && drawn && inked && drifts.contains(drift)
    }

    private static func isSide(_ length: Double) -> Bool {
        length > 0 && length <= 512
    }

    private static func strokeIsWithinContract(_ stroke: AppearanceDesignStroke) -> Bool {
        let unit: ClosedRange<Double> = 0...1
        let width: Bool = stroke.width.map { $0 > 0 && $0 <= 40 } ?? true
        return unit.contains(stroke.opacity) && width
    }
}

public struct AppearanceDepth: Codable, Hashable, Sendable {
    public static let maxLayers = 2
    public static let maxDrift = 0.5
    /// La somme des longueurs de chemins des couches : un budget à part, que la tuile ne partage pas.
    public static let maxPathLength = 24_000

    /// Le dégradé peint à la place de l'aplat de la palette ; jamais sous un style `gradient`.
    public let backdrop: AppearanceDesignGradient?
    public let layers: [AppearanceDepthLayer]

    public init(backdrop: AppearanceDesignGradient?, layers: [AppearanceDepthLayer]) {
        self.backdrop = backdrop
        self.layers = layers
    }

    private enum CodingKeys: String, CodingKey {
        case backdrop, layers
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let written = try c.decode([LossyBox<AppearanceDepthLayer>].self, forKey: .layers)
        guard written.count <= Self.maxLayers else {
            throw DecodingError.dataCorruptedError(forKey: .layers, in: c, debugDescription: "plus de \(Self.maxLayers) couches")
        }
        let kept = written.compactMap(\.value)
        guard kept.reduce(0, { $0 + $1.pathLength }) <= Self.maxPathLength else {
            throw DecodingError.dataCorruptedError(forKey: .layers, in: c, debugDescription: "budget de chemins dépassé")
        }
        layers = kept
        let ground = try? c.decodeIfPresent(AppearanceDesignGradient.self, forKey: .backdrop)
        backdrop = ground.flatMap { Self.backdropIsWithinContract($0) ? $0 : nil }
    }

    /// La profondeur telle qu'un fond de ce style la peint : pas de dégradé sous un dégradé, et
    /// `nil` quand il ne reste rien à peindre.
    func fitting(_ style: AppearanceDesignStyle) -> AppearanceDepth? {
        let ground = style == .gradient ? nil : backdrop
        guard ground != nil || !layers.isEmpty else { return nil }
        return AppearanceDepth(backdrop: ground, layers: layers)
    }

    /// Les couches à peindre sur une surface, de la plus LOINTAINE (dérive la plus faible) à la plus
    /// proche — l'ordre de `depthLayersByDistance`. Une couche trop encrée pour la surface ne se peint pas.
    public func layersByDistance(for surface: AppearanceSurface) -> [AppearanceDepthLayer] {
        layers.enumerated()
            .filter { $0.element.ink <= surface.maxPatternInk }
            .sorted { ($0.element.drift, $0.offset) < ($1.element.drift, $1.offset) }
            .map(\.element)
    }

    /// Les bornes de `gradientSchema`.
    static func backdropIsWithinContract(_ gradient: AppearanceDesignGradient) -> Bool {
        let unit: ClosedRange<Double> = 0...1
        let turn: ClosedRange<Double> = 0...360
        let stopCount: ClosedRange<Int> = 2...4
        let stops: Bool = stopCount.contains(gradient.stops.count) && gradient.stops.allSatisfy { unit.contains($0.at) }
        let blobs: Bool = gradient.blobs.count <= 5 && gradient.blobs.allSatisfy { blob in
            unit.contains(blob.x) && unit.contains(blob.y) && unit.contains(blob.opacity) && blob.r > 0 && blob.r <= 2
        }
        return turn.contains(gradient.angle) && stops && blobs
    }
}
