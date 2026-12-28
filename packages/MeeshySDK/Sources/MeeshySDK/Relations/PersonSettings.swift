import Foundation

/// MES RÉGLAGES POUR UNE PERSONNE EN UNE RÉPONSE (#26646) — miroir de `RELATION_SETTINGS_DOMAINS`
/// (`packages/shared/types/grouped-settings.ts`), le contrat de `GET /relations/:userId/settings?include=battery,sleep,…`.
/// `blood-location` a aussi un bloc ; il n'a pas de lecteur sur iOS, donc pas de cas ici.
enum PersonSettingsDomain: String, CaseIterable, Sendable, CodingKey {
    case activity
    case battery
    case callAvailability = "call-availability"
    case fall
    case inactivity
    case motion
    case phoneCall = "phone-call"
    case phoneReachability = "phone-reachability"
    case sleep
    case unwell

    /// La route qui sert ce réglage seul : son `data` est EXACTEMENT le bloc de la réponse groupée.
    func unitRoute(userId: String) -> RelationsEndpoint {
        switch self {
        case .activity: return .byUserIdActivitySettings(userId: userId)
        case .battery: return .byUserIdBatterySettings(userId: userId)
        case .callAvailability: return .byUserIdCallAvailabilitySettings(userId: userId)
        case .fall: return .byUserIdFallSettings(userId: userId)
        case .inactivity: return .byUserIdInactivitySettings(userId: userId)
        case .motion: return .byUserIdMotionSettings(userId: userId)
        case .phoneCall: return .byUserIdPhoneCallSettings(userId: userId)
        case .phoneReachability: return .byUserIdPhoneReachabilitySettings(userId: userId)
        case .sleep: return .byUserIdSleepSettings(userId: userId)
        case .unwell: return .byUserIdUnwellSettings(userId: userId)
        }
    }
}

/// Les blocs de `domains`. Un bloc `nil` veut dire « pas de réponse » (refusé, limité, en panne, illisible), jamais
/// « éteint » : son lecteur relit la route unitaire.
struct PersonSettingsBlocks: Decodable, Sendable {
    let activity: DailyActivityPersonSettings?
    let battery: BatteryPersonSettings?
    let callAvailability: CallAvailabilityPersonSettings?
    let fall: FallPersonSettings?
    let inactivity: InactivityPersonSettings?
    let motion: MotionPersonSettings?
    let phoneCall: PhoneCallPersonSettings?
    let phoneReachability: PhoneReachabilityPersonSettings?
    let sleep: SleepPersonSettings?
    let unwell: UnwellPersonSettings?

    init(from decoder: Decoder) throws {
        let blocks = try decoder.container(keyedBy: PersonSettingsDomain.self)
        activity = blocks.groupedBlock(.activity)
        battery = blocks.groupedBlock(.battery)
        callAvailability = blocks.groupedBlock(.callAvailability)
        fall = blocks.groupedBlock(.fall)
        inactivity = blocks.groupedBlock(.inactivity)
        motion = blocks.groupedBlock(.motion)
        phoneCall = blocks.groupedBlock(.phoneCall)
        phoneReachability = blocks.groupedBlock(.phoneReachability)
        sleep = blocks.groupedBlock(.sleep)
        unwell = blocks.groupedBlock(.unwell)
    }
}

/// Le `data` de `GET /relations/:userId/settings` : les réglages de réception et de partage, puis `domains`.
struct PersonSettingsSnapshot: Decodable, Sendable {
    /// `nil` : illisible, jamais « éteint ».
    let settings: RelationPersonSettings?
    let blocks: PersonSettingsBlocks?
    /// Faux devant une passerelle plus ancienne : elle ignore `include`, et sert ses réglages sans la clé `domains`.
    let isGrouped: Bool

    private enum CodingKeys: String, CodingKey { case domains }

    init(from decoder: Decoder) throws {
        let answer = try decoder.container(keyedBy: CodingKeys.self)
        settings = try? RelationPersonSettings(from: decoder)
        blocks = answer.groupedBlock(.domains)
        isGrouped = answer.contains(.domains)
    }
}
