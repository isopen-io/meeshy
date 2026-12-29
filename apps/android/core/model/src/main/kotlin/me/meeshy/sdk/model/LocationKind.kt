package me.meeshy.sdk.model

import kotlinx.serialization.json.JsonNull

/** La sorte d'un lieu servi avec un message ; toute autre valeur ne prouve rien. */
object LocationKind {
    const val FIXED = "fixed"
    const val LIVE = "live"
}

/**
 * Ce lieu peut être la carte d'un partage en direct, même fini (#26614) : sa fiche `metadata` le dit, ou sa sorte. Sans l'une
 * ni l'autre — `message:new` d'une passerelle qui ne dit pas la sorte —, il compte comme tel jusqu'à la prochaine lecture.
 */
val ApiMessage.mayHoldLivePlace: Boolean
    get() {
        val window = metadata?.get("liveLocation")
        if (locationKind == LocationKind.LIVE || (window != null && window != JsonNull)) return true
        return location != null && metadata == null && locationKind != LocationKind.FIXED
    }
