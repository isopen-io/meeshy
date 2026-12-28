import Foundation

/// MES RÉGLAGES DE PARTAGE EN UNE RÉPONSE (#26646) — miroir de `packages/shared/types/grouped-settings.ts`, le contrat de
/// `GET /me/device/settings?domains=battery,sleep,…`. Le SOS a aussi un bloc ; il n'a pas de lecteur sur iOS, donc pas de
/// cas ici.
enum DeviceSettingsDomain: String, CaseIterable, Sendable, CodingKey {
    case activity
    case battery
    case call
    case callAvailability = "call-availability"
    case fall
    case motion
    case reachability
    case sleep
    case timeZone = "time-zone"
    case unwell
    case wellness

    /// La route qui sert ce réglage seul : son `data` est EXACTEMENT le bloc de la réponse groupée.
    var unitRoute: MeEndpoint {
        switch self {
        case .activity: return .deviceActivitySettings
        case .battery: return .deviceBatterySettings
        case .call: return .deviceCallSettings
        case .callAvailability: return .callAvailability
        case .fall: return .healthFallSettings
        case .motion: return .deviceMotionSettings
        case .reachability: return .deviceReachabilitySettings
        case .sleep: return .deviceSleepSettings
        case .timeZone: return .deviceTimeZoneSettings
        case .unwell: return .healthUnwellSettings
        case .wellness: return .wellnessSettings
        }
    }
}

/// Le `data` de `GET /me/device/settings`. Un bloc `nil` veut dire « pas de réponse » (limité, en panne, illisible), jamais
/// « éteint » : son lecteur relit la route unitaire.
struct DeviceSettingsSnapshot: Decodable, Sendable {
    let activity: DailyActivityConsentSettings?
    let battery: BatteryEmitterSettings?
    let call: PhoneCallEmitterSettings?
    let callAvailability: CallAvailabilityMine?
    let fall: FallConsentSettings?
    let motion: MotionEmitterSettings?
    let reachability: PhoneReachabilityEmitterSettings?
    let sleep: SleepConsentSettings?
    let timeZone: LocalTimeEmitterSettings?
    let unwell: UnwellConsentSettings?
    let wellness: InactivityCheckSettings?

    private enum CodingKeys: String, CodingKey { case domains }

    init(from decoder: Decoder) throws {
        let blocks = try? decoder.container(keyedBy: CodingKeys.self)
            .nestedContainer(keyedBy: DeviceSettingsDomain.self, forKey: .domains)
        activity = Self.block(.activity, in: blocks)
        battery = Self.block(.battery, in: blocks)
        call = Self.block(.call, in: blocks)
        callAvailability = Self.block(.callAvailability, in: blocks)
        fall = Self.block(.fall, in: blocks)
        motion = Self.block(.motion, in: blocks)
        reachability = Self.block(.reachability, in: blocks)
        sleep = Self.block(.sleep, in: blocks)
        timeZone = Self.block(.timeZone, in: blocks)
        unwell = Self.block(.unwell, in: blocks)
        wellness = Self.block(.wellness, in: blocks)
    }

    private static func block<Block: Decodable>(
        _ domain: DeviceSettingsDomain, in blocks: KeyedDecodingContainer<DeviceSettingsDomain>?
    ) -> Block? {
        try? blocks?.decodeIfPresent(Block.self, forKey: domain)
    }
}
