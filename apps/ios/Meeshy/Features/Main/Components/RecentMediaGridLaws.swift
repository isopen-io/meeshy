import CoreGraphics
import Foundation

// ============================================================================
// MARK: - RecentMediaDensity
// ============================================================================

/// **La densité de la Galerie** (#25156) : de 1 à 8 images par rangée, au
/// bouton − / + comme au pincement, gardée d'une ouverture à l'autre. « Plus
/// d'images » ajoute une colonne, « Moins d'images » en retire une.
nonisolated enum RecentMediaDensity {
    static let range = 1...8
    static let standard = 4
    static let storageKey = "composer.gallery.columns"

    static func clamped(_ columns: Int) -> Int {
        min(max(columns, range.lowerBound), range.upperBound)
    }

    /// La valeur gardée : `0` (jamais réglée) rend la densité d'origine.
    static func stored(_ raw: Int) -> Int {
        raw == 0 ? standard : clamped(raw)
    }

    static func more(_ columns: Int) -> Int { clamped(columns + 1) }

    static func fewer(_ columns: Int) -> Int { clamped(columns - 1) }

    static func offersMore(_ columns: Int) -> Bool { columns < range.upperBound }

    static func offersFewer(_ columns: Int) -> Bool { columns > range.lowerBound }

    /// « [ ] » ramène la taille d'origine ; il ne fait rien quand on y est déjà.
    static func offersStandard(_ columns: Int) -> Bool { columns != standard }

    /// **Le pincement, par paliers** : écarter les doigts de ×2 divise les
    /// colonnes par deux, les rapprocher les multiplie. Le palier se lit à
    /// chaque instant du geste (progressif) ; revenu à l'échelle de départ, le
    /// geste ne change rien (annulable).
    static func columns(from base: Int, scale: CGFloat) -> Int {
        guard scale > 0, scale.isFinite else { return clamped(base) }
        return clamped(Int((CGFloat(base) / scale).rounded()))
    }

    /// La cible du cercle de sélection : 44 pt dès que la tuile le permet,
    /// jamais plus de 55 % de son côté — le corps de la tuile reste à toucher.
    static func circleTarget(cell: CGFloat) -> CGFloat {
        min(44, max(0, cell) * 0.55)
    }

    /// À une image par rangée, une vidéo porte ses contrôles de lecture.
    static func servesVideoControls(columns: Int, isVideo: Bool) -> Bool {
        columns == 1 && isVideo
    }
}

// ============================================================================
// MARK: - RecentMediaInlinePlayback
// ============================================================================

/// **Une seule vidéo jouée à la fois** (#25156) : lancer une vidéo arrête la
/// précédente, retoucher la vidéo en cours la met en pause ou la reprend ;
/// quitter l'image par rangée les arrête toutes.
nonisolated struct RecentMediaInlinePlayback: Equatable, Sendable {
    /// Avancer ou reculer d'un toucher.
    static let skipSeconds: Double = 10

    private(set) var current: String?
    private(set) var isPaused = false

    func isPlaying(_ id: String) -> Bool { current == id && !isPaused }

    mutating func toggle(_ id: String) {
        guard current == id else {
            current = id
            isPaused = false
            return
        }
        isPaused.toggle()
    }

    mutating func stop() {
        current = nil
        isPaused = false
    }

    mutating func columnsChanged(to columns: Int) {
        if columns != 1 { stop() }
    }

    /// Le temps où mène un saut, borné à la vidéo ; une durée inconnue ne borne que le début.
    static func seek(from time: Double, by delta: Double, duration: Double?) -> Double {
        let ahead = max(0, time + delta)
        guard let duration, duration.isFinite, duration > 0 else { return ahead }
        return min(ahead, duration)
    }
}

// ============================================================================
// MARK: - RecentMediaRollLaw
// ============================================================================

/// **La loi de la pellicule lue par fenêtres** (#25155) : la grille porte TOUTE
/// la portée, rangée du plus récent au plus ancien, et ne crée un média qu'au
/// rang qu'elle montre. Un saut vers une date se résout par dichotomie : une
/// quinzaine de lectures pour 30 000 médias.
nonisolated enum RecentMediaRollLaw {
    /// Le premier rang créé avant `end` (un média sans date est le plus
    /// ancien) ; `nil` si aucun ne l'est.
    static func landing(count: Int, before end: Date, date: (Int) -> Date?) -> Int? {
        var low = 0
        var high = count
        while low < high {
            let middle = (low + high) / 2
            if (date(middle) ?? .distantPast) < end {
                high = middle
            } else {
                low = middle + 1
            }
        }
        return low < count ? low : nil
    }

    /// Les rangs qu'une revalidation compare pour dire « même pellicule » sans
    /// la lire en entier : le premier, le dernier, et `budget` rangs répartis
    /// entre eux. Un ajout ou un retrait change le compte ; ces rangs voient
    /// le reste d'un coût constant.
    static func comparedRanks(count: Int, budget: Int = 16) -> [Int] {
        guard count > 0 else { return [] }
        guard count > budget else { return Array(0..<count) }
        let step = Double(count - 1) / Double(budget - 1)
        return (0..<budget).map { Int((Double($0) * step).rounded()) }
    }
}

// ============================================================================
// MARK: - RecentMediaSelectionOptions
// ============================================================================

/// **Ce que la sélection offre** (#25154), à droite du champ de recherche :
/// Envoyer (n) quand l'hôte sait envoyer, Ajouter (n), Ajouter au Kernel quand
/// le Kernel est servi, Annuler la sélection. Une option que l'hôte ne sert
/// pas est ABSENTE, jamais grisée.
nonisolated enum RecentMediaSelectionOption: Equatable, Sendable {
    case send
    case add
    case kernel
    case cancel
}

nonisolated struct RecentMediaSelectionOptions: Equatable, Sendable {
    let options: [RecentMediaSelectionOption]
    let primary: RecentMediaSelectionOption
    /// Envoyer, Ajouter et le Kernel attendent un média choisi et aucun travail en cours.
    let actsOnSelection: Bool

    static func of(count: Int, offersKernel: Bool, offersSend: Bool, isBusy: Bool) -> Self {
        let options: [RecentMediaSelectionOption] = (offersSend ? [.send] : []) + [.add]
            + (offersKernel ? [.kernel] : []) + [.cancel]
        return Self(options: options, primary: offersSend ? .send : .add, actsOnSelection: count > 0 && !isBusy)
    }

    func isEnabled(_ option: RecentMediaSelectionOption) -> Bool {
        option == .cancel || actsOnSelection
    }
}

/// **Quand la bande de la Galerie paraît** (#25154, #25156) : en sélection, ou
/// la feuille agrandie — la recherche et la densité sont alors à portée.
nonisolated enum RecentMediaBandLaw {
    static func shows(selectionActive: Bool, expanded: Bool) -> Bool {
        selectionActive || expanded
    }

    /// Ce qui se tient à droite de la recherche prend la place de la densité : la bande garde UNE rangée (#26511).
    static func showsDensity(selectionActive: Bool, hasVerb: Bool) -> Bool {
        !selectionActive && !hasVerb
    }
}

// ============================================================================
// MARK: - RecentMediaPinchAnchor
// ============================================================================

/// **La tuile sous les doigts reste en place** (#25156) : pendant un pincement,
/// la grille se recompose autour de la tuile visée — celle sous les doigts, à
/// défaut la plus proche — et la garde à la même hauteur de la fenêtre.
nonisolated struct RecentMediaPinchAnchor: Equatable, Sendable {
    let rank: Int
    /// La hauteur des doigts dans la fenêtre : 0 en haut, 1 en bas.
    let height: CGFloat

    static func at(_ point: CGPoint, frames: [Int: CGRect], viewport: CGFloat) -> Self? {
        guard viewport > 0 else { return nil }
        let rank = frames.first { $0.value.contains(point) }?.key
            ?? frames.min { distance($0.value, point) < distance($1.value, point) }?.key
        return rank.map { Self(rank: $0, height: min(max(point.y / viewport, 0), 1)) }
    }

    private static func distance(_ frame: CGRect, _ point: CGPoint) -> CGFloat {
        hypot(frame.midX - point.x, frame.midY - point.y)
    }
}
