import Foundation
import MeeshySDK

/// L'adresse d'une tuile de nos médias en commun (#25225). Une tuile se peint depuis une copie LÉGÈRE : la variante
/// qui couvre la case si elle est déjà sur l'iPhone, sinon la vignette (déjà là, ou chargée), sinon la plus petite
/// variante qui couvre la case. L'original n'est que le dernier recours : décoder 12 Mpx pour une case de 130 pt
/// échouait au simulateur (`CVPixelBufferCreate` -6680) et laissait la case sur son flou. Une vidéo montre son
/// affiche, jamais son fichier. `isOnDevice` est la question de l'app : le SDK n'y répond pas.
nonisolated enum ProfileInCommonTileSource {
    static func url(for media: InCommonMedia, targetWidthPx: Int, isOnDevice: (String) -> Bool) -> String? {
        let thumbnail = media.thumbnailUrl.flatMap { $0.isEmpty ? nil : $0 }
        guard media.mediaKind == .image, let original = media.fileUrl, !original.isEmpty else {
            return thumbnail ?? media.fileUrl
        }
        let covering = (media.imageVariants ?? [])
            .filter { !$0.url.isEmpty && $0.width >= targetWidthPx }
            .sorted { ($0.width, $0.url) < ($1.width, $1.url) }
            .map(\.url)
        if let onDevice = covering.first(where: isOnDevice) { return onDevice }
        return thumbnail ?? covering.first ?? widestVariant(of: media) ?? original
    }

    /// La taille de ce que la tuile charge, pour la règle des gros fichiers : celle de l'original pour l'original, de
    /// la variante pour la variante, et rien pour une vignette (légère par construction).
    static func byteSize(of media: InCommonMedia, loading url: String?) -> Int? {
        guard let url else { return nil }
        if url == media.fileUrl { return media.fileSize.map { Int($0) } }
        return (media.imageVariants ?? []).first { $0.url == url }?.size
    }

    /// Une vignette ou une variante est un aperçu, léger par construction : la tuile la charge toujours. Seul
    /// l'original reste soumis à la règle de téléchargement des gros fichiers.
    static func alwaysLoads(_ media: InCommonMedia, loading url: String?) -> Bool {
        guard let url, !url.isEmpty else { return false }
        return url != media.fileUrl
    }

    private static func widestVariant(of media: InCommonMedia) -> String? {
        (media.imageVariants ?? []).filter { !$0.url.isEmpty }.max { $0.width < $1.width }?.url
    }
}

/// La grille de nos médias en commun (#25225), comme celle de nos conversations (#24853) : sa hauteur naturelle
/// jusqu'à quatre lignes, puis un cadre de quatre lignes carrées qui défile DANS la fiche, sans la faire défiler.
nonisolated enum ProfileInCommonMediaGrid {
    static let columns = 3
    static let maxVisibleLines = 4

    static func scrolls(count: Int) -> Bool {
        count > columns * maxVisibleLines
    }

    /// `nil` : la grille prend sa hauteur naturelle (peu de tuiles). Le conteneur se décide au NOMBRE seul : une
    /// largeur encore inconnue donne un cadre nul le temps d'une mesure, jamais un autre conteneur (#25254).
    static func frameHeight(count: Int, width: Double) -> Double? {
        guard scrolls(count: count) else { return nil }
        guard width > 0 else { return 0 }
        let gap = MeeshyMediaGridRecipe.spacingValue(.regular, width: width)
        let side = MeeshyMediaGridPlacement.columnWidth(columns: columns, spacing: gap, width: width)
        let lines = Double(maxVisibleLines)
        return lines * side + (lines - 1) * gap
    }
}

/// **La liste des vocaux et des fichiers** (#25225) : toute la liste, cinq rangées visibles au plus, puis elle défile
/// DANS son cadre ; la page suivante se demande à trois rangées de la fin.
nonisolated enum ProfileInCommonMediaList {
    static let maxVisibleRows = 5
    static let gap: Double = 8
    static let lookahead = 3
    /// La hauteur d'une rangée avant sa mesure : le cadre existe dès la première image, à peu près juste (#25254).
    static let estimatedRowHeight: Double = 64

    static func scrolls(count: Int) -> Bool {
        count > maxVisibleRows
    }

    static func frameHeight(count: Int, rowHeight: Double, gap: Double = gap) -> Double? {
        guard scrolls(count: count) else { return nil }
        let row = rowHeight > 0 ? rowHeight : estimatedRowHeight
        return Double(maxVisibleRows) * row + Double(maxVisibleRows - 1) * gap
    }

    static func reachesEnd(index: Int, count: Int) -> Bool {
        index >= count - lookahead
    }
}

/// **Le plan des tuiles** (#25254) : pour chaque média, l'adresse que peint sa tuile, son aperçu flouté, et la règle
/// de chargement. Calculé UNE fois par jeu de médias et par largeur, HORS du fil principal — la question du disque
/// (`isOnDevice`) coûte un `stat` par variante, et la grille la posait à chaque rendu, pour chaque tuile.
nonisolated enum ProfileInCommonTilePlan {
    struct Tile: Equatable, Sendable {
        let url: String?
        let thumbHash: String?
        let autoLoad: Bool
        let byteSize: Int?
    }

    struct Key: Equatable, Sendable {
        let ids: [String]
        let targetWidthPx: Int
    }

    static func make(items: [InCommonMedia], targetWidthPx: Int, isOnDevice: (String) -> Bool) -> [String: Tile] {
        Dictionary(items.map { media in
            let url = ProfileInCommonTileSource.url(for: media, targetWidthPx: targetWidthPx, isOnDevice: isOnDevice)
            return (media.id, Tile(url: url, thumbHash: media.thumbHash,
                                   autoLoad: ProfileInCommonTileSource.alwaysLoads(media, loading: url),
                                   byteSize: ProfileInCommonTileSource.byteSize(of: media, loading: url)))
        }, uniquingKeysWith: { first, _ in first })
    }

    /// `make`, hors du fil principal : la grille l'attend sans que ses `stat` n'arrêtent le défilement.
    @concurrent
    static func made(items: [InCommonMedia], targetWidthPx: Int,
                     isOnDevice: @escaping @Sendable (String) -> Bool) async -> [String: Tile] {
        make(items: items, targetWidthPx: targetWidthPx, isOnDevice: isOnDevice)
    }
}
