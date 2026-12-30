package me.meeshy.sdk.outbox

import me.meeshy.sdk.model.feedback.DailyGestureLimit
import me.meeshy.sdk.model.outbox.DeletionRefusal
import me.meeshy.sdk.net.ApiError
import java.io.IOException

/**
 * Classe un échec d'envoi en [SendResult] (miroir de `OutboxFlusher.isPermanentServerRejection`,
 * `isSessionExpiry` et `isNetworkTransportError` côté iOS) :
 *
 * - 400 / 403 / 404 / 410 / 413 / 415 / 422, la limite quotidienne de gestes : [SendResult.PermanentFailure] dès le premier essai ;
 * - 401 : [SendResult.Deferred], la session se renouvelle, aucun essai n'est compté ;
 * - IOException de transport (connexion, DNS, délai, itinérance) : [SendResult.TransportFailure], aucun essai compté ;
 * - 408 / 429 / 503 / 5xx / 409 et le reste : [SendResult.TransientFailure], budget de [OutboxRepository.MAX_ATTEMPTS].
 *
 * Un geste idempotent qui lit un 404 de la passerelle ou un 410 comme « déjà fait » (supprimer un commentaire, archiver une
 * conversation…) le décide dans son sender, avant ce classeur. Pas la suppression pour tous d'un message (`DELETE_MESSAGE`,
 * #19047, #22341) : pour un message qu'elle a déjà supprimé, la passerelle de production (et celle de `dev` avant #22475)
 * répond `sendNotFound(reply, 'Message non trouvé')` SANS code — lu `HTTP_404`, donc retenté comme le 404 d'un proxy, puis
 * épuisé sur une raison qui ne dit rien du message —, et celle de `dev` depuis #22475 répond `404 MESSAGE_NOT_FOUND`, un refus
 * définitif dont la raison garde le statut et le code. [deletionRefusal] relit cette raison quand la ligne s'épuise, par le code
 * et jamais par le statut seul : le client reste juste contre les deux passerelles (#9223).
 */
public object SendFailureClassifier {

    public const val SESSION_EXPIRED_REASON: String = "session-expired"

    private val PERMANENT_STATUSES = setOf(400, 403, 404, 410, 413, 415, 422)

    /** How a definitive refusal names its status in the reason it leaves ([deletionRefusal] reads it back). */
    private const val REFUSED_PREFIX = "Refused: HTTP "

    /** Refused for good wherever the answer comes from: a proxy that finds the body too large refuses it again. */
    private val PERMANENT_WHEREVER_ANSWERED = setOf(413, 415)
    private const val NETWORK_CODE = "NETWORK"

    public fun classify(error: ApiError): SendResult {
        val status = error.httpStatus
        return when {
            DailyGestureLimit.from(error.code, null) != null ->
                SendResult.PermanentFailure("$REFUSED_PREFIX${status ?: 429} ${error.code}")
            status == 401 -> SendResult.Deferred(SESSION_EXPIRED_REASON)
            status != null && status in PERMANENT_STATUSES && (status in PERMANENT_WHEREVER_ANSWERED || answeredByGateway(error, status)) ->
                SendResult.PermanentFailure("$REFUSED_PREFIX$status ${error.code.orEmpty()}".trim())
            status == null && error.code == NETWORK_CODE -> SendResult.TransportFailure
            else -> SendResult.TransientFailure
        }
    }

    /**
     * #22341 (ADR-039) — what the refusal of a deletion for everyone said of its message, read back from the reason the exhausted
     * row keeps (`OutboxEntity.lastError`): a refusal of the gateway as [classify] wrote it, or the signal channel's (#13790),
     * served only once the gateway found the message. [DeletionRefusal.of] (`:core:model`) decides what each one proves; any
     * other reason — a budget spent on the codeless 404 of the production gateway, a proxy, a row withheld on the device — says nothing.
     */
    public fun deletionRefusal(reason: String?): DeletionRefusal = when (reason) {
        OutboxPlaintextAdmission.REASON_SIGNAL_CHANNEL_REQUIRED -> DeletionRefusal.of(SignalChannelRefusal.STATUS, SignalChannelRefusal.CODE)
        else -> refusedStatusAndCode(reason)?.let { (status, code) -> DeletionRefusal.of(status, code) } ?: DeletionRefusal.SILENT
    }

    /** #19047 — whether the gateway itself said the target is gone (`MESSAGE_NOT_FOUND`): [deletionRefusal]'s proof of deletion. */
    public fun refusedAsGone(reason: String?): Boolean = deletionRefusal(reason) == DeletionRefusal.GONE

    /** Le statut et le code d'un refus définitif, relus de la raison que [classify] a laissée ; `null` pour toute autre raison. */
    internal fun refusedStatusAndCode(reason: String?): Pair<Int, String>? {
        val refusal = reason?.takeIf { it.startsWith(REFUSED_PREFIX) }?.removePrefix(REFUSED_PREFIX) ?: return null
        val status = refusal.substringBefore(' ').toIntOrNull() ?: return null
        return status to refusal.substringAfter(' ', "").trim()
    }

    public fun classify(failure: Throwable): SendResult = when (failure) {
        is IOException -> SendResult.TransportFailure
        else -> SendResult.TransientFailure
    }

    /**
     * Le même statut sans enveloppe de la passerelle (code synthétique `HTTP_<n>`) ne vient pas d'elle : le 404 de Traefik pendant
     * qu'elle redémarre en est un, et l'épuiser perdrait un geste que le serveur aurait accepté.
     */
    private fun answeredByGateway(error: ApiError, status: Int): Boolean = error.code != "HTTP_$status"
}
