import Foundation
import MeeshySDK

nonisolated extension RiverLaneResolver {
    // MARK: - resolveRiverLaneHeaders

    /// Le nom en tête d'une colonne, et son opacité — miroir de
    /// `RiverLaneHeader`. `alpha` est dans `]0, 1]`, la peau la multiplie par
    /// son opacité de repos.
    public struct RiverLaneHeader: Sendable, Equatable {
        public let laneIndex: Int
        public let laneId: String
        public let colorSeed: String
        public let isViewer: Bool
        public let alpha: Double
    }

    public struct ResolveRiverLaneHeadersInput: Sendable {
        public let geometry: RiverGeometry
        /// Peut être FRACTIONNAIRE — la peau le calcule depuis son
        /// défilement, avec la MÊME bande de focus que le reste de la
        /// Lentille (`FOCUS_BAND_OFFSET`/`FocalFocusCurve.electFocusRow`).
        public let focusRank: Double
        public let fadeRanksOverride: Int?

        public init(geometry: RiverGeometry, focusRank: Double, fadeRanksOverride: Int? = nil) {
            self.geometry = geometry
            self.focusRank = focusRank
            self.fadeRanksOverride = fadeRanksOverride
        }
    }

    /// Intervalle d'occupation d'une voix dans une colonne : un segment, ou un groupe.
    private struct Occupancy {
        let laneId: String
        let laneIndex: Int
        let startRank: Int
        let endRank: Int
        let isOpen: Bool
    }

    private static func clampUnit(_ value: Double) -> Double {
        min(1, max(0, value))
    }

    /// Rampe symétrique, mesurée depuis le VIDE qui borde l'occupation : au
    /// rang de naissance il reste `1` rang de marge, donc `1/fadeRanks`
    /// d'opacité — le nom arrive déjà lisible, jamais invisible sur son
    /// propre premier message. Une occupation encore ouverte emprunte sa
    /// borne de mort à la FENÊTRE, décalée de la largeur du fondu : elle ne
    /// s'estompe donc jamais DANS la fenêtre, et s'éteint continûment
    /// au-delà du dernier rang.
    private static func headerAlpha(
        occupancy: Occupancy,
        focusRank: Double,
        fadeRanks: Int,
        lastRank: Int
    ) -> Double {
        let deathRank: Double = occupancy.isOpen ? Double(lastRank + fadeRanks) : Double(occupancy.endRank)
        let margin = min(focusRank - Double(occupancy.startRank - 1), deathRank + 1 - focusRank)

        if margin <= 0 { return 0 }
        return fadeRanks == 0 ? 1 : clampUnit(margin / Double(fadeRanks))
    }

    /// Occupations en mode sérialisé : les GROUPES de bulles consécutives
    /// d'un même auteur, tels que `isFirstInGroup` les découpe déjà.
    ///
    /// Un avis système n'occupe rien : nommer une colonne au rang d'une
    /// annonce ferait parler quelqu'un qui vient seulement d'entrer,
    /// exactement comme nommer une branche morte mentirait sur une présence.
    private static func serializedOccupancies(_ geometry: RiverGeometry) -> [Occupancy] {
        var groups: [Occupancy] = []
        for bubble in geometry.bubbles where !bubble.isSystem {
            if bubble.isFirstInGroup || groups.isEmpty {
                groups.append(Occupancy(laneId: bubble.laneId, laneIndex: 0, startRank: bubble.rank, endRank: bubble.rank, isOpen: false))
            } else {
                let last = groups[groups.count - 1]
                groups[groups.count - 1] = Occupancy(
                    laneId: last.laneId, laneIndex: last.laneIndex,
                    startRank: last.startRank, endRank: bubble.rank, isOpen: last.isOpen
                )
            }
        }
        return groups
    }

    private static func laneOccupancies(_ geometry: RiverGeometry) -> [Occupancy] {
        geometry.lanes.flatMap { lane in
            lane.spans.map { span in
                Occupancy(laneId: lane.laneId, laneIndex: lane.laneIndex, startRank: span.startRank, endRank: span.endRank, isOpen: span.isOpen)
            }
        }
    }

    /// Une colonne ne porte pas un nom fixe : elle porte celui de la voix qui
    /// l'occupe À LA HAUTEUR OÙ L'ON LIT. Deux occupations qui se TOUCHENT se
    /// croisent en fondu (relais, aucun silence à rendre) ; séparées par du
    /// VIDE, la colonne ne nomme personne sur les rangs du vide (nommer une
    /// branche morte mentirait sur une présence). Les entrées d'opacité
    /// nulle ne sont pas servies.
    public static func resolveRiverLaneHeaders(_ input: ResolveRiverLaneHeadersInput) -> [RiverLaneHeader] {
        let geometry = input.geometry
        let focusRank = input.focusRank
        let fadeRanks = max(0, input.fadeRanksOverride ?? headerFadeRanks)

        var laneById: [String: RiverLane] = [:]
        for lane in geometry.lanes { laneById[lane.laneId] = lane }

        let occupancies = geometry.layout == .serialized ? serializedOccupancies(geometry) : laneOccupancies(geometry)

        let headers: [RiverLaneHeader] = occupancies.compactMap { occupancy in
            guard let lane = laneById[occupancy.laneId] else { return nil }
            let alpha = headerAlpha(occupancy: occupancy, focusRank: focusRank, fadeRanks: fadeRanks, lastRank: geometry.rankCount - 1)
            guard alpha > 0 else { return nil }
            return RiverLaneHeader(laneIndex: occupancy.laneIndex, laneId: lane.laneId, colorSeed: lane.colorSeed, isViewer: lane.isViewer, alpha: alpha)
        }

        return headers.sorted { a, b in
            if a.laneIndex != b.laneIndex { return a.laneIndex < b.laneIndex }
            if a.alpha != b.alpha { return a.alpha > b.alpha }
            return a.laneId < b.laneId
        }
    }
}
