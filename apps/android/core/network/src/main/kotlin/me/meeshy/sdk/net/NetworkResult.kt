package me.meeshy.sdk.net

import me.meeshy.sdk.model.ApiViolation
import me.meeshy.sdk.model.net.MaskedEmailOwner

/** Outcome of a network call — explicit success/failure, no exceptions leaking to callers. */
sealed interface NetworkResult<out T> {
    data class Success<T>(val data: T) : NetworkResult<T>
    data class Failure(val error: ApiError) : NetworkResult<Nothing>

    val isSuccess: Boolean get() = this is Success

    fun getOrNull(): T? = (this as? Success)?.data

    fun <R> map(transform: (T) -> R): NetworkResult<R> = when (this) {
        is Success -> Success(transform(data))
        is Failure -> this
    }
}

/**
 * A refused call, with everything the gateway said about WHY.
 *
 * [code] discriminates the reason, [httpStatus] the transport verdict — and the
 * three keys below QUALIFY the refusal so a caller can put it where it belongs
 * instead of dumping one opaque banner: [fieldName] names the input a typed
 * refusal is about (`EMAIL_TAKEN` → `"email"`), [violations] breaks a
 * `VALIDATION_ERROR` down per input, and [suggestions] carries the free
 * alternates offered alongside a taken handle.
 *
 * All three sit at the ROOT of the error envelope, not under `error` — they are
 * decoded by `ApiResponse` and carried verbatim here. They default to
 * empty/`null` so every existing construction site keeps compiling and every
 * caller that only ever read [message] sees no change.
 */
data class ApiError(
    val message: String,
    val code: String? = null,
    val httpStatus: Int? = null,
    val fieldName: String? = null,
    val suggestions: List<String> = emptyList(),
    val violations: List<ApiViolation> = emptyList(),
    /** Plafond et dépassement d'un refus de quota, quand la passerelle les donne (#14169). */
    val limit: Int? = null,
    val unlinked: Int? = null,
    /** Le détenteur MASQUÉ d'un `EMAIL_TAKEN` : de quoi demander « Est-ce vous ? » sans rien révéler de plus. */
    val emailOwner: MaskedEmailOwner? = null,
    /** L'instant de remise à zéro d'une limite du jour (`DAILY_*_LIMIT`), en millisecondes epoch. */
    val resetAtEpochMillis: Long? = null,
    /** La fin du verrou d'un compte (423 `USER_LOCKED`, #25978), en millisecondes epoch ; `null` quand elle n'est pas servie. */
    val lockedUntilEpochMillis: Long? = null,
    /** Les secondes avant de pouvoir réessayer (`NEWCOMER_SLOW_MODE`, plancher d'une seconde ; limites du jour). */
    val retryAfterSeconds: Int? = null,
    /** Les consentements qu'un 403 demande (null = refus ordinaire). */
    val requiredConsents: List<String>? = null,
    /** Les membres sans appareil chiffré qu'une bascule au bout en bout nomme (`E2EE_PARTICIPANT_WITHOUT_DEVICE`, #20073). */
    val withoutDeviceUserIds: List<String> = emptyList(),
    /** La raison machine qui qualifie un refus (`FLAME_PAUSE_NOT_ALLOWED` → `quarterly-limit`, #20511) ; `null` sinon. */
    val reason: String? = null,
    /**
     * Le `message` de l'enveloppe, tel que la réponse l'a servi (`null` : pas d'enveloppe JSON lisible). [message] préfère
     * `error`, qui pour le « route inconnue » de Fastify ne dit que « Not Found » ; celui-ci garde « Route GET:… not
     * found », qui distingue une passerelle d'avant d'un 404 d'un intermédiaire (#20029).
     */
    val servedMessage: String? = null,
)
