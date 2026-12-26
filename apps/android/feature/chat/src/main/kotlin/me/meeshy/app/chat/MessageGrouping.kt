package me.meeshy.app.chat

import java.time.ZoneId
import me.meeshy.sdk.model.reading.grouping.GroupingTurn
import me.meeshy.sdk.model.reading.grouping.MessageGroupingLaw

/**
 * The minimal projection of a message needed to decide consecutive-sender
 * grouping: its [id], the [senderId] that authored it, whether it is one of the
 * viewer's own outgoing messages, the parsed send time in epoch millis
 * ([createdAtMillis] is null when the timestamp is missing/unparsable), and
 * [isSystem] — whether this is a system message (e.g. a join/leave notice)
 * rather than a genuine turn at talk.
 *
 * [isSystem] is orthogonal to [isOutgoing]: a join notice can concern the
 * viewer themself (`isOutgoing = true`, e.g. "You joined the conversation")
 * while still being a system message, never a spoken turn.
 */
data class MessageGroupInput(
    val id: String,
    val senderId: String?,
    val isOutgoing: Boolean,
    val createdAtMillis: Long?,
    val isSystem: Boolean = false,
)

/**
 * Where a message sits inside its consecutive-sender run: the first message of a
 * run shows the sender header and a top gap, the last closes the run with a
 * bottom gap, and messages inside a run render tightly stacked (WhatsApp/iMessage
 * style). A message that is both first and last is [isStandalone].
 */
data class MessageGroupPosition(
    val isFirstInGroup: Boolean,
    val isLastInGroup: Boolean,
) {
    /** True when the message forms a run of one — its own first and last. */
    val isStandalone: Boolean get() = isFirstInGroup && isLastInGroup
}

/**
 * Clusters an ascending message list into consecutive-sender runs. La loi est UNE, et elle vit dans
 * [MessageGroupingLaw] (miroir de `packages/shared/utils/message-grouping.ts`, vecteurs communs
 * `message-grouping.vectors.json` rejoués par le web, iOS, la Rivière et Android) ; cet objet ne fait que
 * dire à la loi QUI parle (l'identité du lecteur) et dans quel fuseau tombe minuit.
 *
 * Two adjacent messages belong to the same run when ALL hold:
 *  - **Neither is a system message.** A system message (e.g. a join/leave
 *    notice) is never a turn at talk: it always forms its own standalone group
 *    and never continues a neighbour's run, either as predecessor or successor.
 *    This matters because a join notice is written with the arriver as its
 *    author — grouping on sender id alone would fold the newcomer's first real
 *    bubble into their own join notice's run, and the bubble would lose avatar,
 *    name, and timestamp all at once.
 *  - **Same author.** Two outgoing messages share the single "self" identity
 *    ([GroupingTurn.VIEWER_AUTHOR]) ; two incoming messages match only on equal, non-empty
 *    [MessageGroupInput.senderId]. An incoming message with a null or empty sender id never groups
 *    (it can't be proven to share an author), and an outgoing/incoming pair never groups.
 *  - **Same calendar day.** Comme iOS (`MessageDayGrouping.continues`), une
 *    suite ne traverse jamais minuit dans le fuseau [zone].
 *  - **Moins de trois minutes** depuis le message PRÉCÉDENT (#25144, décision porteur 2026-12-20) : un
 *    silence de 3 minutes rompt la suite, à 180 000 ms pile aussi (borne exclue). La fenêtre se mesure de
 *    voisin à voisin, jamais depuis la tête ; un écart négatif (horloge du téléphone en avance) ne rompt pas.
 *
 * Quand l'une des dates manque, les tests du jour et de la fenêtre sont sautés : le message suit la
 * suite précédente au lieu d'en ouvrir une fausse.
 *
 * Le consommateur pose l'identité de l'auteur (avatar, nom, @pseudo) dans le pied de la
 * DERNIÈRE bulle ([MessageGroupPosition.isLastInGroup], iOS `showIdentityBar`) et
 * l'espacement sur premier/dernier : l'identité et la suite visuelle ne divergent jamais.
 */
object MessageGrouping {

    fun positions(
        messages: List<MessageGroupInput>,
        zone: ZoneId = ZoneId.systemDefault(),
    ): Map<String, MessageGroupPosition> {
        if (messages.isEmpty()) return emptyMap()
        val boundaries = MessageGroupingLaw.groupBoundaries(messages.map(::turnOf), zone)
        return messages.mapIndexed { index, message ->
            message.id to MessageGroupPosition(
                isFirstInGroup = boundaries.heads[index],
                isLastInGroup = boundaries.tails[index],
            )
        }.toMap()
    }

    private fun turnOf(message: MessageGroupInput): GroupingTurn = GroupingTurn.of(
        senderId = message.senderId,
        isOutgoing = message.isOutgoing,
        isSystem = message.isSystem,
        atMillis = message.createdAtMillis,
    )
}
