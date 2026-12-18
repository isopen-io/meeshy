package me.meeshy.sdk.model.call

/**
 * Les routes qu'une connexion d'appel peut prendre (iOS `CallIceTransport`, #11296) : toutes, ou le relais TURN
 * seul, auquel cas le correspondant ne voit que l'adresse du relais Meeshy.
 */
enum class CallIceTransport { All, RelayOnly }

/**
 * « Masquer mon adresse IP » pendant les appels (#22325, iOS `CallAddressPrivacySetting`). Réglage de l'APPAREIL, coupé
 * par défaut : l'adresse à cacher est celle de ce téléphone, et il s'applique avant même qu'un compte soit chargé.
 *
 * Fail-closed : en mode masqué, seuls les serveurs TURN servent et l'absence de TURN refuse l'appel ([RelayRequired])
 * plutôt que de révéler l'adresse. Le repli sur des STUN publics ne s'applique donc jamais en mode masqué.
 */
object CallAddressPrivacy {
    const val PREFERENCE_KEY: String = "me.meeshy.calls.hideIPAddress"

    fun transport(hidesAddress: Boolean): CallIceTransport =
        if (hidesAddress) CallIceTransport.RelayOnly else CallIceTransport.All

    /** Les serveurs que le pair a le droit d'utiliser : tous, ou — en mode masqué — leurs seules adresses `turn:` / `turns:`. */
    fun usable(servers: List<SocketIceServer>, transport: CallIceTransport): List<SocketIceServer> = when (transport) {
        CallIceTransport.All -> servers
        CallIceTransport.RelayOnly -> servers.mapNotNull { server ->
            val relays = server.urls.filter(::isRelayUrl)
            if (relays.isEmpty()) null else server.copy(urls = relays)
        }
    }

    /** `true` quand le mode masqué n'a aucun relais pour porter l'appel. */
    fun isRefused(servers: List<SocketIceServer>, transport: CallIceTransport): Boolean =
        transport == CallIceTransport.RelayOnly && usable(servers, transport).isEmpty()

    private fun isRelayUrl(url: String): Boolean =
        url.startsWith("turn:", ignoreCase = true) || url.startsWith("turns:", ignoreCase = true)
}
