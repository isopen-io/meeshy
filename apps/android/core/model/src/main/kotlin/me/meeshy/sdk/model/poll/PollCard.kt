package me.meeshy.sdk.model.poll

/** Une option telle que la carte la rend : son texte, son décompte, sa part et si c'est le choix du lecteur. */
public data class PollOptionRow(
    val id: String,
    val text: String,
    val votes: Int,
    val percent: Int,
    val mine: Boolean,
)

/** Ce que la carte et la feuille des résultats montrent d'un sondage servi. */
public data class PollCardFace(
    val messageId: String,
    val question: String,
    val open: Boolean,
    val multipleChoice: Boolean,
    val anonymous: Boolean,
    val totalVoters: Int,
    val rows: List<PollOptionRow>,
)

public sealed interface PollCardState {
    /** Rien en cache, la lecture est en vol. */
    public data object Loading : PollCardState

    /** Rien en cache, et la lecture a manqué. */
    public data object Unavailable : PollCardState

    public data class Shown(val face: PollCardFace) : PollCardState
}

/**
 * LA CARTE D'UN SONDAGE DANS LE FIL (#21277) — miroir de `poll-card.tsx` (`apps/web`). Cache d'abord : un sondage connu
 * se montre toujours, « Chargement » ne se dit que sur un cache vide, « Indisponible » que si la lecture a manqué.
 */
public object PollCard {

    public fun stateOf(poll: PollResults?, missed: Boolean, nowMillis: Long): PollCardState = when {
        poll != null -> PollCardState.Shown(face(poll, nowMillis))
        missed -> PollCardState.Unavailable
        else -> PollCardState.Loading
    }

    public fun face(poll: PollResults, nowMillis: Long): PollCardFace = PollCardFace(
        messageId = poll.messageId,
        question = poll.question,
        open = PollView.isOpen(poll, nowMillis),
        multipleChoice = poll.multipleChoice,
        anonymous = poll.anonymous,
        totalVoters = poll.totalVoters,
        rows = poll.options.map { option ->
            PollOptionRow(
                id = option.id,
                text = option.text,
                votes = option.votes,
                percent = PollView.share(option.votes, poll.totalVoters),
                mine = option.id in poll.myOptionIds,
            )
        },
    )

    /** Le choix que le toucher d'une option envoie ; `null` quand rien ne doit partir (sondage clos, option inconnue). */
    public fun choiceOnTap(poll: PollResults, optionId: String, nowMillis: Long): List<String>? {
        if (!PollView.isOpen(poll, nowMillis)) return null
        if (poll.options.none { it.id == optionId }) return null
        return PollView.toggleChoice(poll.myOptionIds, optionId, poll.multipleChoice)
    }
}
