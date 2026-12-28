package me.meeshy.sdk.model.net

import me.meeshy.sdk.model.CommunityAdditionBudget
import java.time.Instant
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.time.format.DateTimeParseException

/**
 * Les DÉCISIONS de réessai du pipeline HTTP, sans état et sans réseau — miroir de
 * `APIRetryPolicy` (iOS, `APIRequestPipeline.swift`). La couche réseau ne fait
 * qu'enchaîner ces réponses ; elles s'éprouvent donc sans serveur.
 *
 * L'échelle couvre un redéploiement de la passerelle (#26657) : elle se vide en 20 s en répondant `503` avec
 * `Retry-After: 5`, puis le nouveau conteneur démarre. 5, 10 puis 20 s, avec une gigue pour que les appareils ne
 * reviennent pas tous au même instant. Un `503` SIGNÉ sans consigne d'attente vient d'une passerelle debout : 2 puis 4 s.
 * Au-delà d'une minute demandée, aucun rejeu n'aboutirait : le refus remonte tout de suite et se dit (#26688).
 *
 * [attempt] compte les réessais DÉJÀ faits : 0 devant la première réponse, 3 devant
 * la quatrième, qui remonte telle quelle à l'appelant.
 */
public object RetryDecision {

    public const val MAX_ATTEMPTS: Int = 3
    public const val RETRY_AFTER_CEILING_MILLIS: Long = 30_000L

    /** Au-delà, on ne rejoue pas : personne n'attend plus d'une minute devant un écran muet. */
    public const val LONGEST_ACCEPTED_RETRY_AFTER_MILLIS: Long = 60_000L

    /** L'attente avant chacun des [MAX_ATTEMPTS] rejeux. */
    private val LADDER_MILLIS: List<Long> = listOf(5_000L, 10_000L, 20_000L)

    /** Un verrou se libère en un instant, une fonction absente se dit vite (`SOS_BUSY`, `KERNEL_UNAVAILABLE`). */
    private val SIGNED_REFUSAL_LADDER_MILLIS: List<Long> = listOf(2_000L, 4_000L)

    /** Le code d'une passerelle qui se vide : signé, mais elle s'en va — l'échelle entière. */
    private const val DRAINING_CODE: String = "SERVICE_SHUTTING_DOWN"

    /** La gigue s'AJOUTE à l'attente : personne ne revient avant l'heure que la passerelle a dite. */
    private const val JITTER_SHARE: Double = 0.2

    public val RETRYABLE_STATUS_CODES: Set<Int> = setOf(429, 503)

    /**
     * Une limite QUOTIDIENNE de gestes tient jusqu'à `resetAt`, le mode lent des
     * nouveaux comptes et le plafond des personnes choisies sans lien ([OnlyUnlinkedRefusal])
     * se DISENT à l'auteur : aucun ne se rejoue en silence. Le budget d'ajouts d'une communauté
     * ([CommunityAdditionBudget], #20664) non plus : son `Retry-After` se compte en minutes.
     */
    public val NEVER_REPLAYED_429_CODES: Set<String> = setOf(
        "DAILY_COMMENT_LIMIT",
        "DAILY_REACTION_LIMIT",
        "NEWCOMER_SLOW_MODE",
        OnlyUnlinkedRefusal.CODE,
        CommunityAdditionBudget.REFUSAL_CODE,
    )

    /**
     * Le budget de `GET /users/identities` (#23280) : son 429 tient jusqu'à la fin de la journée et son 503 dit un Redis
     * muet. Aucun ne se rejoue : le client relit sa liste sans `identity-ref`, servie entière (#23296).
     */
    public val NEVER_REPLAYED_IDENTITY_BUDGET_CODES: Set<String> = setOf(
        "IDENTITY_LOOKUP_BUDGET_EXCEEDED",
        "IDENTITY_LOOKUP_BUDGET_UNAVAILABLE",
    )

    public fun shouldRetry(
        statusCode: Int,
        attempt: Int,
        policy: EndpointRetryPolicy,
        refusalCode: String? = null,
    ): Boolean =
        policy == EndpointRetryPolicy.STANDARD &&
            statusCode in RETRYABLE_STATUS_CODES &&
            attempt < MAX_ATTEMPTS &&
            !isToldAsIs(statusCode, refusalCode)

    private fun isToldAsIs(statusCode: Int, refusalCode: String?): Boolean =
        (statusCode == 429 && refusalCode in NEVER_REPLAYED_429_CODES) || refusalCode in NEVER_REPLAYED_IDENTITY_BUDGET_CODES

    /**
     * Délai avant le prochain essai, en millisecondes, ou `null` quand on ne rejoue pas : le barreau de l'échelle, ou
     * `Retry-After` (entier, décimal ou date HTTP, plafonné à 30 s) quand il demande plus ; `null` aussi quand il demande plus
     * d'une minute. [jitter], de 0 à 1, y ajoute jusqu'à un cinquième.
     */
    public fun delayMillis(
        statusCode: Int,
        attempt: Int,
        retryAfter: String?,
        nowEpochMillis: Long,
        jitter: Double = 0.0,
        refusalCode: String? = null,
    ): Long? {
        if (statusCode !in RETRYABLE_STATUS_CODES) return null
        val isSigned = statusCode == 503 && retryAfter == null && refusalCode != null && refusalCode != DRAINING_CODE
        val step = (if (isSigned) SIGNED_REFUSAL_LADDER_MILLIS else LADDER_MILLIS).getOrNull(attempt) ?: return null
        val served = servedWaitMillis(retryAfter, nowEpochMillis)
        if (served > LONGEST_ACCEPTED_RETRY_AFTER_MILLIS) return null
        val wait = maxOf(step, served.coerceAtMost(RETRY_AFTER_CEILING_MILLIS))
        return wait + (wait * JITTER_SHARE * jitter.coerceIn(0.0, 1.0)).toLong()
    }

    /**
     * Combien de temps TOUTE la passerelle demande qu'on la laisse, ou `null` : un rattrapage de fond attend ce délai avant de
     * partir, l'écran non. Un refus propre à un geste ([NEVER_REPLAYED_429_CODES]) ou de plus d'une minute n'arrête personne d'autre.
     */
    public fun holdMillis(statusCode: Int, retryAfter: String?, nowEpochMillis: Long, refusalCode: String? = null): Long? {
        if (statusCode !in RETRYABLE_STATUS_CODES || isToldAsIs(statusCode, refusalCode)) return null
        val served = servedWaitMillis(retryAfter, nowEpochMillis)
        if (served !in 1..LONGEST_ACCEPTED_RETRY_AFTER_MILLIS) return null
        return served.coerceAtMost(RETRY_AFTER_CEILING_MILLIS)
    }

    private fun servedWaitMillis(retryAfter: String?, nowEpochMillis: Long): Long =
        retryAfter?.trim()?.let { parseRetryAfterMillis(it, nowEpochMillis) } ?: 0L

    private fun parseRetryAfterMillis(raw: String, nowEpochMillis: Long): Long? {
        raw.toDoubleOrNull()?.let { seconds ->
            return if (seconds < 0.0 || seconds.isNaN() || seconds.isInfinite()) null else (seconds * 1_000.0).toLong()
        }
        return parseHttpDate(raw)?.let { it.toEpochMilli() - nowEpochMillis }
    }

    private fun parseHttpDate(raw: String): Instant? =
        try {
            ZonedDateTime.parse(raw, DateTimeFormatter.RFC_1123_DATE_TIME).toInstant()
        } catch (_: DateTimeParseException) {
            null
        }
}
