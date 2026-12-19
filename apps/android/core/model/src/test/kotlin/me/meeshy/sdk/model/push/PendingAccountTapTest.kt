package me.meeshy.sdk.model.push

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.json.Json
import org.junit.Test

/**
 * #21303 : la bascule de compte relance le processus (ADR-034) ; la conversation visée survit à la relance et ne
 * s'ouvre QUE sous le compte qu'elle nomme.
 */
class PendingAccountTapTest {

    private val tap = mapOf("type" to "new_message", "conversationId" to "conv-b", "recipientUserId" to "b", "notificationId" to "n1")

    private fun opening(savedAt: Long = 1_000L) = PendingAccountTap.opening(accountId = "b", data = tap, nowMillis = savedAt)

    @Test
    fun `apres la bascule reussie, la conversation visee se rejoue sous le compte qu'elle nomme`() {
        assertThat(opening().replayFor(activeUserId = "b", nowMillis = 2_000L)).isEqualTo(tap)
    }

    @Test
    fun `une bascule ratee ne rejoue rien sous le compte reste actif`() {
        assertThat(opening().replayFor(activeUserId = "a", nowMillis = 2_000L)).isNull()
        assertThat(opening().replayFor(activeUserId = null, nowMillis = 2_000L)).isNull()
    }

    @Test
    fun `une ouverture en attente perimee ne se rejoue plus`() {
        val late = 1_000L + PendingAccountTap.TTL_MILLIS + 1
        assertThat(opening().replayFor(activeUserId = "b", nowMillis = late)).isNull()
    }

    @Test
    fun `une horloge qui recule ne rejoue rien`() {
        assertThat(opening(savedAt = 5_000L).replayFor(activeUserId = "b", nowMillis = 1_000L)).isNull()
    }

    @Test
    fun `une connexion en attente pre-remplit le compte nomme tant que personne n'est connecte`() {
        val pending = PendingAccountTap.signingIn(accountId = "b", nowMillis = 1_000L)

        assertThat(pending.signInAccountFor(activeUserId = null, nowMillis = 2_000L)).isEqualTo("b")
        assertThat(pending.signInAccountFor(activeUserId = "a", nowMillis = 2_000L)).isNull()
        assertThat(pending.replayFor(activeUserId = "b", nowMillis = 2_000L)).isNull()
    }

    @Test
    fun `une ouverture en attente ne pre-remplit aucune connexion`() {
        assertThat(opening().signInAccountFor(activeUserId = null, nowMillis = 2_000L)).isNull()
    }

    @Test
    fun `l'attente survit a son encodage`() {
        val json = Json { ignoreUnknownKeys = true }
        val decoded = json.decodeFromString(PendingAccountTap.serializer(), json.encodeToString(PendingAccountTap.serializer(), opening()))

        assertThat(decoded).isEqualTo(opening())
    }

    @Test
    fun `seules les cles du toucher sont gardees, jamais le contenu de la banniere`() {
        val pending = PendingAccountTap.opening("b", tap + ("body" to "secret") + ("title" to "Ada"), nowMillis = 0L)

        assertThat(pending.data).doesNotContainKey("body")
        assertThat(pending.data).doesNotContainKey("title")
    }
}
