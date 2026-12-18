package me.meeshy.sdk.model.call

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.decodeFromJsonElement

/** Ce que l'appel fait de ses identifiants TURN une fois sa connexion configurée. */
sealed interface TurnCredentialsStart {
    /** Aucun serveur utilisable : `call:request-ice-servers` tout de suite, sans attendre l'échéance. */
    data object RequestNow : TurnCredentialsStart

    /** Le renouvellement s'arme à l'échéance du jeu servi. */
    data class Schedule(val delayMs: Long) : TurnCredentialsStart
}

/** Ce que devient ICE quand des identifiants frais viennent d'être posés — iOS `TurnRefreshIceAction` (#8074). */
enum class TurnRefreshIceAction {
    /** Aucune négociation encore, ICE déjà en cours, ou appel fini : la nouvelle configuration suffit. */
    Inert,

    /** Une reconnexion est en vol : sa relance repart tout de suite avec les identifiants frais. */
    RearmReconnect,

    /** L'appel est établi : une relance ICE discrète re-collecte les relais, la paire en service porte le média. */
    RestartIce,
}

/**
 * Les identifiants TURN d'un appel en cours (#13773) — iOS `CallTurnCredentials` + `CallReliabilityPolicy` +
 * `TurnCredentialRefreshPolicy`. Ils se renouvellent à 80 % de leur durée de vie par `call:request-ice-servers` ;
 * la réponse `call:ice-servers-refreshed` est posée par `setConfiguration` puis réarme l'échéance sur son TTL. Sans
 * réponse en [RETRY_TIMEOUT_MS], la demande repart, [MAX_RETRIES] fois au plus, puis le cycle suivant s'arme au
 * plancher. Le serveur dit le TTL dans l'ACK de `call:initiate` et dans chaque jeu rafraîchi ; l'ACK de
 * `call:join` ne le dit pas, et le défaut de la passerelle ([DEFAULT_TTL_SECONDS]) vaut alors.
 */
object CallTurnCredentialsLaw {
    /** `TURN_CREDENTIAL_TTL` par défaut de la passerelle — iOS `turnDefaultCredentialTTLSeconds`. */
    const val DEFAULT_TTL_SECONDS: Long = 86_400L

    /** iOS `turnMinRefreshDelaySeconds` : un TTL dégénéré arme au plancher, jamais ne désarme. */
    const val MIN_REFRESH_DELAY_MS: Long = 30_000L

    /** iOS `turnRefreshRetryTimeoutSeconds` : la demande n'a pas d'ACK, son silence se garde. */
    const val RETRY_TIMEOUT_MS: Long = 8_000L

    /** iOS `turnRefreshMaxRetries`. */
    const val MAX_RETRIES: Int = 3

    /** iOS `QualityThresholds.turnCredentialMaxLength` : un identifiant plus long ne sert pas, son serveur est écarté. */
    const val MAX_CREDENTIAL_LENGTH: Int = 1_024

    private const val REFRESH_FRACTION_PER_MILLE: Long = 800L

    private val lenientJson = Json { ignoreUnknownKeys = true; isLenient = true }

    /**
     * iOS `VoIPPushManager.parseIceServers` : tout serveur dont `username` ou `credential` dépasse [MAX_CREDENTIAL_LENGTH]
     * est écarté. Un serveur sans aucune adresse l'est aussi : `PeerConnection.IceServer.builder` le refuse en levant,
     * et il ferait tomber l'aperçu puis le lien réel au lieu de les laisser partir sur les autres.
     */
    fun usable(servers: List<SocketIceServer>): List<SocketIceServer> = servers.filter {
        it.urls.isNotEmpty() &&
            (it.username?.length ?: 0) <= MAX_CREDENTIAL_LENGTH && (it.credential?.length ?: 0) <= MAX_CREDENTIAL_LENGTH
    }

    /** Les serveurs que la sonnerie (`call:initiated`) sert : absent, de forme inconnue ou illisible ⇒ jeu vide, jamais une sonnerie perdue. */
    fun fromRing(raw: JsonElement?): List<SocketIceServer> {
        if (raw == null || raw !is JsonArray) return emptyList()
        return usable(runCatching { lenientJson.decodeFromJsonElement<List<SocketIceServer>>(raw) }.getOrElse { emptyList() })
    }

    /** Le jeu du `call:join` s'il sert, sinon celui que la sonnerie avait déjà remis : jamais moins que ce qu'on tient. */
    fun effective(joined: List<SocketIceServer>, heldSinceRing: List<SocketIceServer>): List<SocketIceServer> =
        joined.ifEmpty { heldSinceRing }

    /** L'échéance du renouvellement : 80 % du TTL servi, jamais sous le plancher ; un TTL absent vaut le défaut. */
    fun refreshDelayMs(ttlSeconds: Long?): Long {
        val ttl = ttlSeconds ?: DEFAULT_TTL_SECONDS
        return maxOf(MIN_REFRESH_DELAY_MS, ttl * REFRESH_FRACTION_PER_MILLE)
    }

    /** iOS `armTurnCredentialsAfterConfigure` : un jeu vide (repli STUN seul) demande des identifiants tout de suite. */
    fun afterConfigure(iceServers: List<SocketIceServer>, ttlSeconds: Long? = null): TurnCredentialsStart =
        if (iceServers.isEmpty()) TurnCredentialsStart.RequestNow
        else TurnCredentialsStart.Schedule(refreshDelayMs(ttlSeconds))

    /** Après [attempt] relances sans réponse, la demande repart-elle ? */
    fun shouldRetry(attempt: Int): Boolean = attempt < MAX_RETRIES

    /**
     * iOS `CallManager+Reconnection` (#13801) : chaque NOUVELLE tentative de reconnexion demande des identifiants
     * frais, pour que sa relance ICE re-collecte ses relais avec un jeu loin de son expiration. Une tentative qui se
     * répète (le même `Reconnecting(attempt)`) ne redemande rien.
     */
    fun requestsFreshOn(previous: CallState, next: CallState): Boolean =
        next is CallState.Reconnecting && next != previous

    /** iOS `TurnCredentialRefreshPolicy.iceAction(after:)`. */
    fun iceAction(state: CallState): TurnRefreshIceAction = when (state) {
        is CallState.Reconnecting -> TurnRefreshIceAction.RearmReconnect
        CallState.Connected -> TurnRefreshIceAction.RestartIce
        CallState.Idle, is CallState.Ringing, CallState.Offering, CallState.Connecting, is CallState.Ended ->
            TurnRefreshIceAction.Inert
    }
}
