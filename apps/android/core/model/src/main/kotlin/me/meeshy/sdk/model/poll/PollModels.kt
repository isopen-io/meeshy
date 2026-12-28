package me.meeshy.sdk.model.poll

import kotlinx.serialization.Serializable

/**
 * LE SONDAGE DANS UN MESSAGE (#12638, #21277) — miroir de `packages/shared/types/poll.ts` et de `poll-limits.ts`.
 *
 * Un sondage est un message de type `poll` dont le texte est la QUESTION : elle voyage, se traduit et s'aperçoit comme
 * tout message. Ses options, ses décomptes et son échéance vivent à côté, clés par `messageId`, et le serveur seul les
 * écrit. Dans une conversation chiffrée de bout en bout, tout geste est refusé ([PollErrorCodes.E2EE_UNSUPPORTED]).
 */
public object PollLimits {
    public const val MIN_OPTIONS: Int = 2
    public const val MAX_OPTIONS: Int = 10
    public const val QUESTION_MAX_LENGTH: Int = 300
    public const val OPTION_MAX_LENGTH: Int = 100
}

/** `POLL_ERROR_CODES` de la passerelle, tels que `code` les porte dans l'enveloppe d'un refus. */
public object PollErrorCodes {
    public const val E2EE_UNSUPPORTED: String = "POLL_E2EE_UNSUPPORTED"
    public const val NOT_FOUND: String = "POLL_NOT_FOUND"
    public const val CLOSED: String = "POLL_CLOSED"
    public const val INVALID_CHOICE: String = "POLL_INVALID_CHOICE"
    public const val NOT_CREATOR: String = "POLL_NOT_CREATOR"
    public const val CLOSES_AT_PAST: String = "POLL_CLOSES_AT_PAST"
}

/** Une option et son décompte. [voterParticipantIds] est ABSENT d'un sondage anonyme : la clé n'existe pas. */
@Serializable
public data class PollOptionResult(
    val id: String,
    val text: String,
    val votes: Int,
    val voterParticipantIds: List<String>? = null,
)

/**
 * Les résultats d'un sondage (`PollViewerResults`) : ce que rendent les cinq routes, et ce que poussent `poll:voted` et
 * `poll:closed`. Une diffusion ne porte jamais [myOptionIds] : il y est vide, et le choix du lecteur reste le sien
 * ([PollView.pushed]).
 */
@Serializable
public data class PollResults(
    val pollId: String,
    val messageId: String,
    val conversationId: String,
    val question: String,
    val multipleChoice: Boolean,
    val anonymous: Boolean,
    val closesAt: String? = null,
    val closedAt: String? = null,
    val totalVoters: Int,
    val options: List<PollOptionResult>,
    val myOptionIds: List<String> = emptyList(),
)

/**
 * `POST /conversations/:id/polls` — le schéma de la passerelle est STRICT : aucune clé de plus, et une langue absente
 * ne s'écrit pas (le décodeur de l'app n'écrit pas les nuls).
 */
@Serializable
public data class PollCreateRequest(
    val question: String,
    val options: List<String>,
    val multipleChoice: Boolean,
    val anonymous: Boolean,
    val clientMessageId: String,
    val originalLanguage: String? = null,
)

/** La réponse de la création : le sondage, à côté du message que le fil reçoit par `message:new`. */
@Serializable
public data class PollCreated(val poll: PollResults)

/** `PUT /conversations/:id/messages/:messageId/poll/vote` — pose ou remplace SON vote. */
@Serializable
public data class PollVoteRequest(val optionIds: List<String>)

/** Ce que rend la lecture d'un sondage. */
public sealed interface PollReading {
    public data class Served(val poll: PollResults) : PollReading

    /** Le réseau n'a pas répondu. */
    public data object Offline : PollReading

    /** Le serveur a répondu, sans servir ce sondage. */
    public data object Refused : PollReading
}

/** Ce qu'un vote est devenu, tel que la bulle le dit. */
public enum class PollVoteOutcome { DONE, CLOSED, OFFLINE, FAILED }

/** Ce qu'une création est devenue, telle que la feuille le dit. */
public enum class PollCreateOutcome { SENT, REFUSED, OFFLINE }
