package me.meeshy.sdk.model.relation

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.ApiNotification
import me.meeshy.sdk.model.NotificationState
import org.junit.Test

class CircleAttentionTest {
    private fun link(id: String, level: RelationLevel, eligibleFor: RelationLevel? = null) =
        RelationLink(userId = id, effectiveLevel = level, grantedByMe = level, eligibleFor = eligibleFor)

    private fun signals(
        requested: List<RelationLevel?> = emptyList(),
        links: List<RelationLink> = emptyList(),
        awaiting: Set<String> = emptySet(),
        unreadAcquaintance: Boolean = false,
    ) = CircleAttention.signals(requested, links, awaiting, unreadAcquaintance)

    private fun notification(type: String, isRead: Boolean) =
        ApiNotification(id = "n-$type-$isRead", type = type, state = NotificationState(isRead = isRead))

    @Test
    fun `rien ne m'attend, aucun signal`() {
        assertThat(signals()).isEmpty()
        assertThat(signals(links = listOf(link("u1", RelationLevel.FRIEND), link("u2", RelationLevel.BLOOD)))).isEmpty()
    }

    @Test
    fun `une demande d'ami recue signale Ami`() {
        assertThat(signals(requested = listOf(RelationLevel.FRIEND)))
            .containsExactly(CircleSignal(RelationLevel.FRIEND, CircleSignalCause.REQUEST))
    }

    @Test
    fun `une demande qu'on ne sait pas lire reste une demande d'ami`() {
        assertThat(signals(requested = listOf(null)).map { it.level }).containsExactly(RelationLevel.FRIEND)
        assertThat(signals(requested = listOf(RelationLevel.ACQUAINTANCE)).map { it.level }).containsExactly(RelationLevel.FRIEND)
    }

    @Test
    fun `une demande de montee recue signale son niveau`() {
        assertThat(signals(requested = listOf(RelationLevel.CLOSE)))
            .containsExactly(CircleSignal(RelationLevel.CLOSE, CircleSignalCause.REQUEST))
        assertThat(signals(requested = listOf(RelationLevel.BLOOD)))
            .containsExactly(CircleSignal(RelationLevel.BLOOD, CircleSignalCause.REQUEST))
    }

    @Test
    fun `un lien eligible au Proche ou au Sang signale ce niveau`() {
        val links = listOf(
            link("u1", RelationLevel.FRIEND, eligibleFor = RelationLevel.CLOSE),
            link("u2", RelationLevel.CLOSE, eligibleFor = RelationLevel.BLOOD),
        )

        assertThat(signals(links = links)).containsExactly(
            CircleSignal(RelationLevel.BLOOD, CircleSignalCause.ELIGIBLE),
            CircleSignal(RelationLevel.CLOSE, CircleSignalCause.ELIGIBLE),
        ).inOrder()
    }

    @Test
    fun `un lien qui ne peut pas monter ne signale rien`() {
        val links = listOf(
            link("u1", RelationLevel.FRIEND, eligibleFor = RelationLevel.BLOOD),
            link("u2", RelationLevel.ACQUAINTANCE, eligibleFor = RelationLevel.FRIEND),
            link("u3", RelationLevel.ACQUAINTANCE),
            link("u4", RelationLevel.BLOOD, eligibleFor = RelationLevel.BLOOD),
        )

        assertThat(signals(links = links)).isEmpty()
    }

    @Test
    fun `un lien eligible dont j'ai deja envoye la demande ne signale plus`() {
        val links = listOf(link("u1", RelationLevel.FRIEND, eligibleFor = RelationLevel.CLOSE))

        assertThat(signals(links = links, awaiting = setOf("u1"))).isEmpty()
    }

    @Test
    fun `une promotion en Connaissance non lue signale Connaissance`() {
        assertThat(signals(unreadAcquaintance = true))
            .containsExactly(CircleSignal(RelationLevel.ACQUAINTANCE, CircleSignalCause.PROMOTION))
    }

    @Test
    fun `les signaux vont du niveau le plus eleve au plus bas, un par niveau, la demande avant l'eligibilite`() {
        val shown = signals(
            requested = listOf(RelationLevel.FRIEND, RelationLevel.CLOSE, RelationLevel.FRIEND, RelationLevel.CLOSE),
            links = listOf(
                link("u1", RelationLevel.FRIEND, eligibleFor = RelationLevel.CLOSE),
                link("u2", RelationLevel.CLOSE, eligibleFor = RelationLevel.BLOOD),
                link("u3", RelationLevel.CLOSE, eligibleFor = RelationLevel.BLOOD),
            ),
            unreadAcquaintance = true,
        )

        assertThat(shown).containsExactly(
            CircleSignal(RelationLevel.BLOOD, CircleSignalCause.ELIGIBLE),
            CircleSignal(RelationLevel.CLOSE, CircleSignalCause.REQUEST),
            CircleSignal(RelationLevel.FRIEND, CircleSignalCause.REQUEST),
            CircleSignal(RelationLevel.ACQUAINTANCE, CircleSignalCause.PROMOTION),
        ).inOrder()
    }

    @Test
    fun `la pastille tourne d'un signal au suivant et revient au premier`() {
        val three = signals(requested = listOf(RelationLevel.BLOOD, RelationLevel.CLOSE, RelationLevel.FRIEND))

        assertThat((0..4).map { CircleAttention.shown(three, it)?.level }).containsExactly(
            RelationLevel.BLOOD,
            RelationLevel.CLOSE,
            RelationLevel.FRIEND,
            RelationLevel.BLOOD,
            RelationLevel.CLOSE,
        ).inOrder()
        assertThat(CircleAttention.shown(three, -1)?.level).isEqualTo(RelationLevel.FRIEND)
    }

    @Test
    fun `un seul signal ne tourne pas, aucun signal ne montre rien`() {
        val one = signals(requested = listOf(RelationLevel.FRIEND))

        assertThat(CircleAttention.rotates(one)).isFalse()
        assertThat(CircleAttention.shown(one, 7)?.level).isEqualTo(RelationLevel.FRIEND)
        assertThat(CircleAttention.rotates(emptyList())).isFalse()
        assertThat(CircleAttention.shown(emptyList(), 3)).isNull()
        assertThat(CircleAttention.rotates(signals(requested = listOf(RelationLevel.FRIEND, RelationLevel.BLOOD)))).isTrue()
        assertThat(CircleAttention.ROTATION_MILLIS).isEqualTo(3_000L)
    }

    @Test
    fun `le cran vise par une demande se lit comme partout - absent vaut Ami, illisible ne vaut rien`() {
        assertThat(CircleAttention.requestedLevels(listOf(null, "CLOSE", "BLOOD", "???")))
            .containsExactly(RelationLevel.FRIEND, RelationLevel.CLOSE, RelationLevel.BLOOD, null)
            .inOrder()
    }

    @Test
    fun `seule une promotion en Connaissance NON LUE compte`() {
        assertThat(CircleAttention.hasUnreadAcquaintance(emptyList())).isFalse()
        assertThat(CircleAttention.hasUnreadAcquaintance(listOf(notification("relation_acquaintance", isRead = true)))).isFalse()
        assertThat(CircleAttention.hasUnreadAcquaintance(listOf(notification("friend_request", isRead = false)))).isFalse()
        assertThat(
            CircleAttention.hasUnreadAcquaintance(
                listOf(notification("friend_request", isRead = false), notification("relation_acquaintance", isRead = false)),
            ),
        ).isTrue()
    }
}
