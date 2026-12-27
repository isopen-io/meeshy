import Foundation

/// LES ÉTATS DE MES PROCHES EN UNE RÉPONSE (#26659) — miroir de `packages/shared/types/relation-states.ts`, le contrat de
/// `GET /relations/states?kinds=battery,sleep,…`. Le nom d'un état EST le segment de sa route unitaire
/// (`GET /relations/<nom>`). Le SOS a aussi un bloc ; il n'a pas de lecteur sur iOS, donc pas de cas ici.
public enum RelationStateKind: String, CaseIterable, Sendable, CodingKey {
    case activity
    case battery
    case callAvailability = "call-availability"
    case distances
    case falls
    case inactivity
    case localTimes = "local-times"
    case motion
    case nowPlaying = "now-playing"
    case phoneCalls = "phone-calls"
    case phoneReachability = "phone-reachability"
    case sleep
    case unwell

    /// La fonction de cercle qui garde cet état : son niveau minimal est celui en dessous duquel aucun lien ne le sert.
    public var feature: RelationFeature {
        switch self {
        case .activity: return .healthActivity
        case .battery: return .deviceBattery
        case .callAvailability: return .presenceCallAvailability
        case .distances: return .locationLive
        case .falls: return .healthFall
        case .inactivity: return .safetyInactivity
        case .localTimes: return .deviceLocalTime
        case .motion: return .deviceMotion
        case .nowPlaying: return .listeningCategory
        case .phoneCalls: return .deviceCall
        case .phoneReachability: return .deviceUnreachable
        case .sleep: return .deviceSleep
        case .unwell: return .healthUnwell
        }
    }

    public var minimumLevel: RelationLevel { feature.minimumLevel }
}

/// Le `data` de `GET /relations/states` : chaque bloc est EXACTEMENT celui de sa route unitaire. Un bloc `nil` veut dire
/// « pas de réponse » (refusé, limité, en panne) : on garde ce qu'on tient et on relit la route unitaire. Un bloc vide
/// veut dire « personne ».
public struct RelationStatesSnapshot: Decodable, Sendable {
    public let activity: [DailyActivityState]?
    public let battery: [BatteryReaderState]?
    public let callAvailability: [CallAvailabilityState]?
    public let distances: [BloodDistanceState]?
    public let falls: [FallState]?
    public let inactivity: [InactivityAlertState]?
    public let localTimes: [LocalTimeState]?
    public let motion: [MotionState]?
    public let nowPlaying: [NowPlayingChanged]?
    public let phoneCalls: [PhoneCallState]?
    public let phoneReachability: [PhoneReachabilityState]?
    public let sleep: [SleepState]?
    public let unwell: [UnwellState]?

    private enum CodingKeys: String, CodingKey { case states }

    public init(from decoder: Decoder) throws {
        let blocks = try decoder.container(keyedBy: CodingKeys.self)
            .nestedContainer(keyedBy: RelationStateKind.self, forKey: .states)
        activity = Self.block(DailyActivitySnapshot.self, .activity, in: blocks)?.items
        battery = Self.block(BatterySnapshot.self, .battery, in: blocks)?.items
        callAvailability = Self.block(CallAvailabilitySnapshot.self, .callAvailability, in: blocks)?.items
        distances = Self.block(BloodDistanceSnapshot.self, .distances, in: blocks)?.items
        falls = Self.block(FallSnapshot.self, .falls, in: blocks)?.items
        inactivity = Self.block(InactivitySnapshot.self, .inactivity, in: blocks)?.items
        localTimes = Self.block(LocalTimeSnapshot.self, .localTimes, in: blocks)?.items
        motion = Self.block(MotionSnapshot.self, .motion, in: blocks)?.items
        nowPlaying = Self.block(NowPlayingSnapshot.self, .nowPlaying, in: blocks)?.items
        phoneCalls = Self.block(PhoneCallSnapshot.self, .phoneCalls, in: blocks)?.items
        phoneReachability = Self.block(PhoneReachabilitySnapshot.self, .phoneReachability, in: blocks)?.items
        sleep = Self.block(SleepSnapshot.self, .sleep, in: blocks)?.items
        unwell = Self.block(UnwellSnapshot.self, .unwell, in: blocks)?.items
    }

    private static func block<Block: Decodable>(
        _ type: Block.Type, _ kind: RelationStateKind, in blocks: KeyedDecodingContainer<RelationStateKind>
    ) -> Block? {
        (try? blocks.decodeIfPresent(type, forKey: kind)) ?? nil
    }
}
