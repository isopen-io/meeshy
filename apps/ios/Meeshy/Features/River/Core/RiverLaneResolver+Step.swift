import Foundation
import MeeshySDK

nonisolated extension RiverLaneResolver {
    // MARK: - resolveRiverStep

    public struct RiverCursor: Sendable, Equatable {
        public let laneIndex: Int
        public let rank: Int

        public init(laneIndex: Int, rank: Int) {
            self.laneIndex = laneIndex
            self.rank = rank
        }
    }

    public enum RiverStepDirection: String, Sendable, Equatable {
        case left
        case right
        case up
        case down
    }

    /// `.moved` — le curseur a bougé. `.edge` — bord de l'axe dans cette
    /// direction, le curseur ne bouge pas (la peau y colle son rebond).
    /// `.empty` — il n'y a rien à parcourir : la loi rend le curseur reçu
    /// plutôt que d'en inventer un.
    public enum RiverStepReason: String, Sendable, Equatable {
        case moved
        case edge
        case empty
    }

    public struct RiverStep: Sendable, Equatable {
        public let cursor: RiverCursor
        public let reason: RiverStepReason
    }

    public struct ResolveRiverStepInput: Sendable {
        public let geometry: RiverGeometry
        public let cursor: RiverCursor
        public let direction: RiverStepDirection

        public init(geometry: RiverGeometry, cursor: RiverCursor, direction: RiverStepDirection) {
            self.geometry = geometry
            self.cursor = cursor
            self.direction = direction
        }
    }

    private static func bubbleRanksOf(_ lane: RiverLane) -> [Int] {
        lane.spans
            .flatMap(\.nodes)
            .filter { $0.kind == .bubble }
            .map(\.rank)
            .sorted()
    }

    /// Où atterrir en changeant de couloir : sur la bulle la PLUS PROCHE
    /// parmi celles du segment vivant à cette hauteur — donc jamais hors de
    /// l'instant en cours. À égalité de distance, la plus ANCIENNE : traverser
    /// ne doit jamais faire sauter le lecteur en avant dans un temps qu'il
    /// n'a pas lu. Un segment sans bulle (branche reparue pour recevoir une
    /// réponse) garde la hauteur d'où l'on vient.
    private static func landingRank(lane: RiverLane, rank: Int) -> Int {
        let span = spanCovering(lane, rank)
        let ranks = (span?.nodes ?? []).filter { $0.kind == .bubble }.map(\.rank)
        guard let first = ranks.first else { return rank }

        return ranks.reduce(first) { best, candidate in
            abs(candidate - rank) < abs(best - rank) ? candidate : best
        }
    }

    /// Un pas sur l'un des deux axes.
    ///  - **horizontal** (`.left`/`.right`) : la branche vivante suivante
    ///    dans cette direction, les mortes enjambées, sans quitter l'instant.
    ///  - **vertical** (`.up`/`.down`) : la bulle suivante DE LA MÊME
    ///    PERSONNE, par-dessus la mort de sa branche — « Suivre Mia ».
    ///
    /// SÉRIALISÉE, la rivière EST le fil : il n'y a plus d'axe horizontal
    /// (`.edge` de part et d'autre), et l'axe vertical redevient le TEMPS —
    /// la bulle suivante, quel qu'en soit l'auteur.
    public static func resolveRiverStep(_ input: ResolveRiverStepInput) -> RiverStep {
        let geometry = input.geometry
        let cursor = input.cursor
        let direction = input.direction

        func stay(_ reason: RiverStepReason) -> RiverStep {
            RiverStep(cursor: cursor, reason: reason)
        }

        if geometry.layout == .serialized {
            if geometry.rankCount == 0 || cursor.laneIndex != 0 { return stay(.empty) }
            if direction == .left || direction == .right { return stay(.edge) }

            let nextRank = direction == .down ? cursor.rank + 1 : cursor.rank - 1
            guard nextRank >= 0 && nextRank < geometry.rankCount else { return stay(.edge) }
            return RiverStep(cursor: RiverCursor(laneIndex: 0, rank: nextRank), reason: .moved)
        }

        guard let lane = resolveRiverLaneAt(geometry, laneIndex: cursor.laneIndex, rank: cursor.rank) else {
            return stay(.empty)
        }

        if direction == .left || direction == .right {
            let living = resolveRiverLivingLanes(geometry, rank: cursor.rank)
            // `.right` prend le PREMIER couloir plus loin rencontré dans
            // l'ordre de naissance ; `.left` le DERNIER couloir plus proche
            // du lecteur — miroir exact de `reachable.reverse()[0]` côté TS
            // (l'ordre de `living` n'est PAS trié par colonne croissante dès
            // que des colonnes se partagent, cf. `resolveRiverLivingLanes`).
            let nextIndex: Int? = direction == .right
                ? living.first { $0 > cursor.laneIndex }
                : living.filter { $0 < cursor.laneIndex }.last

            guard let nextIndex, let nextLane = resolveRiverLaneAt(geometry, laneIndex: nextIndex, rank: cursor.rank) else {
                return stay(.edge)
            }

            return RiverStep(
                cursor: RiverCursor(laneIndex: nextLane.laneIndex, rank: landingRank(lane: nextLane, rank: cursor.rank)),
                reason: .moved
            )
        }

        let ranks = bubbleRanksOf(lane)
        let nextRank: Int? = direction == .down
            ? ranks.first { $0 > cursor.rank }
            : ranks.reversed().first { $0 < cursor.rank }

        guard let nextRank else { return stay(.edge) }
        return RiverStep(cursor: RiverCursor(laneIndex: cursor.laneIndex, rank: nextRank), reason: .moved)
    }
}
