// GÉNÉRÉ — ne pas éditer à la main.
//
// Source : services/gateway/route-manifest.json, via la MÊME dérivation que le
// catalogue TypeScript (packages/shared/api/build-catalog.ts). Régénérer après
// tout changement de route :
//
//   cd packages/shared && npm run android-endpoints:generate
//
// Les chemins sont relatifs au préfixe d'API (/api/v1/) ; les emplacements {nom}
// sont résolus par @Path. Les routes hors /api/v1 gardent leur chemin complet.

package me.meeshy.sdk.net.routes

public object ApiRoutesRelations {
    public const val ACTIVITY: String = "relations/activity"
    public const val BATTERY: String = "relations/battery"
    public const val BATTERY_ASKS_BY_ASK_ID_ANSWER: String = "relations/battery/asks/{askId}/answer"
    public const val BLOOD_BUNDLE: String = "relations/blood-bundle"
    public const val BY_USER_ID: String = "relations/{userId}"
    public const val BY_USER_ID_ACTIVITY_SETTINGS: String = "relations/{userId}/activity/settings"
    public const val BY_USER_ID_BATTERY: String = "relations/{userId}/battery"
    public const val BY_USER_ID_BATTERY_ASK: String = "relations/{userId}/battery/ask"
    public const val BY_USER_ID_BATTERY_PULL: String = "relations/{userId}/battery/pull"
    public const val BY_USER_ID_BATTERY_SETTINGS: String = "relations/{userId}/battery/settings"
    public const val BY_USER_ID_BLOOD_BUNDLE: String = "relations/{userId}/blood-bundle"
    public const val BY_USER_ID_CALL_AVAILABILITY_SETTINGS: String = "relations/{userId}/call-availability/settings"
    public const val BY_USER_ID_CHECK_ASK: String = "relations/{userId}/check/ask"
    public const val BY_USER_ID_FALL_SETTINGS: String = "relations/{userId}/fall/settings"
    public const val BY_USER_ID_INACTIVITY_SETTINGS: String = "relations/{userId}/inactivity/settings"
    public const val BY_USER_ID_LEVEL: String = "relations/{userId}/level"
    public const val BY_USER_ID_LOCATION_ASK: String = "relations/{userId}/location/ask"
    public const val BY_USER_ID_LOCATION_HISTORY: String = "relations/{userId}/location/history"
    public const val BY_USER_ID_LOCATION_KNOWN: String = "relations/{userId}/location/known"
    public const val BY_USER_ID_LOCATION_REQUEST: String = "relations/{userId}/location/request"
    public const val BY_USER_ID_MOTION_SETTINGS: String = "relations/{userId}/motion/settings"
    public const val BY_USER_ID_PHONE_CALL_SETTINGS: String = "relations/{userId}/phone-call/settings"
    public const val BY_USER_ID_PHONE_REACHABILITY: String = "relations/{userId}/phone-reachability"
    public const val BY_USER_ID_PHONE_REACHABILITY_SETTINGS: String = "relations/{userId}/phone-reachability/settings"
    public const val BY_USER_ID_RITUAL: String = "relations/{userId}/ritual"
    public const val BY_USER_ID_SETTINGS: String = "relations/{userId}/settings"
    public const val BY_USER_ID_SLEEP_SETTINGS: String = "relations/{userId}/sleep/settings"
    public const val BY_USER_ID_SOS_ACK: String = "relations/{userId}/sos/ack"
    public const val BY_USER_ID_UNWELL_SETTINGS: String = "relations/{userId}/unwell/settings"
    public const val CALL_AVAILABILITY: String = "relations/call-availability"
    public const val CHECKS_BY_ASK_ID_ANSWER: String = "relations/checks/{askId}/answer"
    public const val CONFIG: String = "relations/config"
    public const val DISTANCES: String = "relations/distances"
    public const val FALLS: String = "relations/falls"
    public const val INACTIVITY: String = "relations/inactivity"
    public const val LOCAL_TIMES: String = "relations/local-times"
    public const val LOCATION_ASKS_BY_ASK_ID_ANSWER: String = "relations/location/asks/{askId}/answer"
    public const val LOCATIONS: String = "relations/locations"
    public const val LOCATIONS_MINE: String = "relations/locations/mine"
    public const val MOTION: String = "relations/motion"
    public const val NOW_PLAYING: String = "relations/now-playing"
    public const val PHONE_CALLS: String = "relations/phone-calls"
    public const val PHONE_REACHABILITY: String = "relations/phone-reachability"
    public const val ROOT: String = "relations"
    public const val SLEEP: String = "relations/sleep"
    public const val SOS: String = "relations/sos"
    public const val STATES: String = "relations/states"
    public const val SUMMARY: String = "relations/summary"
    public const val UNWELL: String = "relations/unwell"
}
