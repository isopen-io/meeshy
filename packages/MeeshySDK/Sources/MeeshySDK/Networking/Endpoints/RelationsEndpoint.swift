// GÉNÉRÉ — ne pas éditer à la main.
//
// Source : services/gateway/route-manifest.json, via la MÊME dérivation que le
// catalogue TypeScript (packages/shared/api/build-catalog.ts). Régénérer après
// tout changement de route :
//
//   cd packages/shared && npm run ios-endpoints:generate
//
// Les politiques d'authentification et de réessai ne sont PAS ici : ce sont des
// décisions client, écrites à la main en redéfinition de `MeeshyEndpoint`.

import Foundation

public enum RelationsEndpoint: MeeshyEndpoint, Sendable {
    case activity
    case battery
    case batteryAsksByAskIdAnswer(askId: String)
    case bloodBundle
    case byUserId(userId: String)
    case byUserIdActivitySettings(userId: String)
    case byUserIdBattery(userId: String)
    case byUserIdBatteryAsk(userId: String)
    case byUserIdBatteryPull(userId: String)
    case byUserIdBatterySettings(userId: String)
    case byUserIdBloodBundle(userId: String)
    case byUserIdCallAvailabilitySettings(userId: String)
    case byUserIdCheckAsk(userId: String)
    case byUserIdFallSettings(userId: String)
    case byUserIdInactivitySettings(userId: String)
    case byUserIdLevel(userId: String)
    case byUserIdLocationAsk(userId: String)
    case byUserIdLocationHistory(userId: String)
    case byUserIdLocationKnown(userId: String)
    case byUserIdLocationRequest(userId: String)
    case byUserIdMotionSettings(userId: String)
    case byUserIdPhoneCallSettings(userId: String)
    case byUserIdPhoneReachability(userId: String)
    case byUserIdPhoneReachabilitySettings(userId: String)
    case byUserIdRitual(userId: String)
    case byUserIdSettings(userId: String)
    case byUserIdSleepSettings(userId: String)
    case byUserIdSosAck(userId: String)
    case byUserIdUnwellSettings(userId: String)
    case callAvailability
    case checksByAskIdAnswer(askId: String)
    case config
    case distances
    case falls
    case inactivity
    case localTimes
    case locationAsksByAskIdAnswer(askId: String)
    case locations
    case locationsMine
    case motion
    case nowPlaying
    case phoneCalls
    case phoneReachability
    case root
    case sleep
    case sos
    case states
    case summary
    case unwell

    public var path: String {
        switch self {
        case .activity: return "/api/v1/relations/activity"
        case .battery: return "/api/v1/relations/battery"
        case .batteryAsksByAskIdAnswer(let askId): return "/api/v1/relations/battery/asks/\(askId)/answer"
        case .bloodBundle: return "/api/v1/relations/blood-bundle"
        case .byUserId(let userId): return "/api/v1/relations/\(userId)"
        case .byUserIdActivitySettings(let userId): return "/api/v1/relations/\(userId)/activity/settings"
        case .byUserIdBattery(let userId): return "/api/v1/relations/\(userId)/battery"
        case .byUserIdBatteryAsk(let userId): return "/api/v1/relations/\(userId)/battery/ask"
        case .byUserIdBatteryPull(let userId): return "/api/v1/relations/\(userId)/battery/pull"
        case .byUserIdBatterySettings(let userId): return "/api/v1/relations/\(userId)/battery/settings"
        case .byUserIdBloodBundle(let userId): return "/api/v1/relations/\(userId)/blood-bundle"
        case .byUserIdCallAvailabilitySettings(let userId): return "/api/v1/relations/\(userId)/call-availability/settings"
        case .byUserIdCheckAsk(let userId): return "/api/v1/relations/\(userId)/check/ask"
        case .byUserIdFallSettings(let userId): return "/api/v1/relations/\(userId)/fall/settings"
        case .byUserIdInactivitySettings(let userId): return "/api/v1/relations/\(userId)/inactivity/settings"
        case .byUserIdLevel(let userId): return "/api/v1/relations/\(userId)/level"
        case .byUserIdLocationAsk(let userId): return "/api/v1/relations/\(userId)/location/ask"
        case .byUserIdLocationHistory(let userId): return "/api/v1/relations/\(userId)/location/history"
        case .byUserIdLocationKnown(let userId): return "/api/v1/relations/\(userId)/location/known"
        case .byUserIdLocationRequest(let userId): return "/api/v1/relations/\(userId)/location/request"
        case .byUserIdMotionSettings(let userId): return "/api/v1/relations/\(userId)/motion/settings"
        case .byUserIdPhoneCallSettings(let userId): return "/api/v1/relations/\(userId)/phone-call/settings"
        case .byUserIdPhoneReachability(let userId): return "/api/v1/relations/\(userId)/phone-reachability"
        case .byUserIdPhoneReachabilitySettings(let userId): return "/api/v1/relations/\(userId)/phone-reachability/settings"
        case .byUserIdRitual(let userId): return "/api/v1/relations/\(userId)/ritual"
        case .byUserIdSettings(let userId): return "/api/v1/relations/\(userId)/settings"
        case .byUserIdSleepSettings(let userId): return "/api/v1/relations/\(userId)/sleep/settings"
        case .byUserIdSosAck(let userId): return "/api/v1/relations/\(userId)/sos/ack"
        case .byUserIdUnwellSettings(let userId): return "/api/v1/relations/\(userId)/unwell/settings"
        case .callAvailability: return "/api/v1/relations/call-availability"
        case .checksByAskIdAnswer(let askId): return "/api/v1/relations/checks/\(askId)/answer"
        case .config: return "/api/v1/relations/config"
        case .distances: return "/api/v1/relations/distances"
        case .falls: return "/api/v1/relations/falls"
        case .inactivity: return "/api/v1/relations/inactivity"
        case .localTimes: return "/api/v1/relations/local-times"
        case .locationAsksByAskIdAnswer(let askId): return "/api/v1/relations/location/asks/\(askId)/answer"
        case .locations: return "/api/v1/relations/locations"
        case .locationsMine: return "/api/v1/relations/locations/mine"
        case .motion: return "/api/v1/relations/motion"
        case .nowPlaying: return "/api/v1/relations/now-playing"
        case .phoneCalls: return "/api/v1/relations/phone-calls"
        case .phoneReachability: return "/api/v1/relations/phone-reachability"
        case .root: return "/api/v1/relations"
        case .sleep: return "/api/v1/relations/sleep"
        case .sos: return "/api/v1/relations/sos"
        case .states: return "/api/v1/relations/states"
        case .summary: return "/api/v1/relations/summary"
        case .unwell: return "/api/v1/relations/unwell"
        }
    }
}
