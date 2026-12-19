package me.meeshy.sdk.model.push

import me.meeshy.sdk.model.call.IncomingCallContext
import me.meeshy.sdk.model.call.IncomingCallPushRoute
import me.meeshy.sdk.model.call.IncomingCallPushRouter

/**
 * Ce que la bannière d'un AUTRE compte enregistré peut être (#21303) : une information qu'on touche pour passer sur ce
 * compte. Elle ne sonne pas (un appel ou son arrêt), ne retire aucune bannière (révocation) et n'existe que si son
 * toucher mène quelque part dans ce compte — un push silencieux (relevé, sonde) n'a rien à montrer.
 */
public object OtherAccountBanner {
    private const val REVOCATION_TYPE = "notification_revoked"

    public fun shows(data: Map<String, String>): Boolean {
        if (data["type"] == REVOCATION_TYPE) return false
        if (IncomingCallPushRouter.route(data, IncomingCallContext(nowMillis = 0L)) != IncomingCallPushRoute.NotACallPush) return false
        val payload = PushPayload.decode(data)
        return PushTapDestination.resolve(payload, data["route"]) != PushTapDestination.None
    }
}
