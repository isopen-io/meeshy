package me.meeshy.sdk.model.presence

import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ApiParticipant
import me.meeshy.sdk.model.displayedAvatar
import me.meeshy.sdk.model.interlocutor
import me.meeshy.sdk.model.isDirect
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale

/** Un membre que 👀 peut nommer. */
public data class PeekMember(val userId: String, val name: String, val avatarUrl: String? = null)

/**
 * La conversation dont on demande « qui épie ? » (#26295) : ce qu'il faut pour nommer les épieurs sans rien demander au
 * réseau. [peerUserId] n'est connu que d'un direct ; un direct sans pair élu se montre comme un groupe.
 */
public data class ConversationPeekSubject(
    val conversationId: String,
    val name: String,
    val avatarUrl: String? = null,
    val peerUserId: String? = null,
    val members: List<PeekMember> = emptyList(),
) {
    public fun member(userId: String): PeekMember? = members.firstOrNull { it.userId == userId }

    public fun nameOf(userId: String): String? = member(userId)?.name

    public companion object {
        /** [title] : le nom que la surface d'origine montre déjà ; le pair d'un direct garde le sien s'il est servi. */
        public fun of(conversation: ApiConversation, title: String, readerId: String?): ConversationPeekSubject {
            val peer = conversation.interlocutor(readerId)
            return ConversationPeekSubject(
                conversationId = conversation.id,
                name = title.ifBlank { peer?.name.orEmpty() },
                avatarUrl = conversation.displayedAvatar(readerId),
                peerUserId = peer?.userId.takeIf { conversation.isDirect },
                members = conversation.participants.mapNotNull { it.asPeekMember() },
            )
        }

        private fun ApiParticipant.asPeekMember(): PeekMember? {
            val account = userId ?: return null
            return peekName?.let { PeekMember(account, it, avatar?.takeIf(String::isNotBlank)) }
        }
    }
}

/** Le nom servi d'un participant : le nom choisi, sinon le pseudo ; `null` si le fil ne sert ni l'un ni l'autre. */
public val ApiParticipant.peekName: String?
    get() = displayName?.takeIf(String::isNotBlank) ?: username?.takeIf(String::isNotBlank)

/** Ce que l'en-tête dit sous le nom : un nom, deux noms, ou le nombre dès qu'un nom manque ou qu'ils sont trois. */
public sealed interface PeekLine {
    public data class One(val name: String) : PeekLine

    public data class Two(val first: String, val second: String) : PeekLine

    public data class Count(val count: Int) : PeekLine

    public companion object {
        public fun of(peekers: Set<String>, nameOf: (String) -> String?): PeekLine? {
            if (peekers.isEmpty()) return null
            val names = peekers.takeIf { it.size <= 2 }.orEmpty().mapNotNull { id -> nameOf(id)?.takeIf(String::isNotBlank) }
            return when {
                names.size != peekers.size -> Count(peekers.size)
                names.size == 1 -> One(names.single())
                else -> Two(names.first(), names.last())
            }
        }
    }
}

/** L'heure d'un épiage : `HH:mm` comme les bulles ; la date s'y ajoute quand la session a passé minuit. */
public object PeekClock {
    private val CLOCK: DateTimeFormatter = DateTimeFormatter.ofPattern("HH:mm", Locale.ROOT)

    public fun label(atMillis: Long, nowMillis: Long, zone: ZoneId = ZoneId.systemDefault(), locale: Locale = Locale.getDefault()): String {
        val at = Instant.ofEpochMilli(atMillis).atZone(zone)
        val clock = at.format(CLOCK)
        if (at.toLocalDate() == Instant.ofEpochMilli(nowMillis).atZone(zone).toLocalDate()) return clock
        return "${at.format(DateTimeFormatter.ofLocalizedDate(FormatStyle.SHORT).withLocale(locale))} $clock"
    }
}
