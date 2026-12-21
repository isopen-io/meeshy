package me.meeshy.sdk.model.poll

/** Le brouillon nettoyé (options vides retirées) et s'il partirait. */
public data class PollDraftVerdict(
    val ready: Boolean,
    val duplicate: Boolean,
    val question: String,
    val options: List<String>,
)

/**
 * LE BROUILLON D'UN SONDAGE (#21277) — ce que la feuille de création tient : une question, de deux à dix options,
 * « Plusieurs réponses » et « Vote anonyme ». Miroir de `pollDraftVerdict` (`apps/web/src/lib/polls/poll-view.ts`) : un
 * brouillon que la passerelle refuserait ne s'envoie pas ([request] rend `null`).
 */
public data class PollDraft(
    val question: String = "",
    val options: List<String> = List(PollLimits.MIN_OPTIONS) { "" },
    val multipleChoice: Boolean = false,
    val anonymous: Boolean = false,
) {
    public val canAddOption: Boolean get() = options.size < PollLimits.MAX_OPTIONS

    public val canRemoveOption: Boolean get() = options.size > PollLimits.MIN_OPTIONS

    public fun withQuestion(value: String): PollDraft = copy(question = value.take(PollLimits.QUESTION_MAX_LENGTH))

    public fun withOption(index: Int, value: String): PollDraft =
        copy(options = options.mapIndexed { at, option -> if (at == index) value.take(PollLimits.OPTION_MAX_LENGTH) else option })

    public fun withOptionAdded(): PollDraft = if (canAddOption) copy(options = options + "") else this

    public fun withoutOption(index: Int): PollDraft =
        if (canRemoveOption) copy(options = options.filterIndexed { at, _ -> at != index }) else this

    /** Question, de 2 à 10 options distinctes à la casse près, bornes de longueur. */
    public fun verdict(): PollDraftVerdict {
        val asked = question.trim()
        val offered = options.map { it.trim() }.filter { it.isNotEmpty() }
        val duplicate = offered.map { it.lowercase() }.toSet().size != offered.size
        val ready = asked.isNotEmpty() &&
            asked.length <= PollLimits.QUESTION_MAX_LENGTH &&
            offered.size in PollLimits.MIN_OPTIONS..PollLimits.MAX_OPTIONS &&
            offered.all { it.length <= PollLimits.OPTION_MAX_LENGTH } &&
            !duplicate
        return PollDraftVerdict(ready = ready, duplicate = duplicate, question = asked, options = offered)
    }

    /** La requête de création, ou `null` quand le brouillon ne partirait pas. [clientMessageId] est tiré UNE fois par feuille. */
    public fun request(clientMessageId: String): PollCreateRequest? {
        val verdict = verdict()
        if (!verdict.ready) return null
        return PollCreateRequest(
            question = verdict.question,
            options = verdict.options,
            multipleChoice = multipleChoice,
            anonymous = anonymous,
            clientMessageId = clientMessageId,
        )
    }
}
