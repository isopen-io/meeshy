package me.meeshy.sdk.conversation

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.encodeToString
import me.meeshy.core.database.entity.MessageEntity
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.net.MeeshyApi
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * #25089 — la colonne `sendState` porte le nom d'un cas de [LocalSendState], donc elle devient illisible dès
 * qu'un build PLUS RÉCENT y grave un cas que celui-ci ne connaît pas (ou qu'un cas est retiré).
 *
 * Le mappeur décode une LISTE ([MessageCacheSource] la projette d'un coup, sans `runCatching` par ligne) : une
 * seule ligne indécodable ne coûtait pas sa bulle mais le FIL ENTIER de la conversation — et l'écran retombait
 * alors sur le réseau pour un contenu qu'il tenait déjà en cache.
 */
@RunWith(RobolectricTestRunner::class)
class MessageUnknownSendStateTest {

    private fun message(id: String) = ApiMessage(
        id = id,
        conversationId = "c1",
        senderId = "u1",
        content = "salut",
    )

    private fun row(id: String, sendState: String?) = MessageEntity(
        id = id,
        conversationId = "c1",
        seq = null,
        payload = MeeshyApi.json.encodeToString(message(id)),
        createdAt = 10L,
        cachedAt = 20L,
        sendState = sendState,
    )

    @Test
    fun `un etat d'envoi que ce build ne connait pas se lit comme synchronise`() {
        assertThat(row("m1", "QUARANTINED").toLocalMessage().sendState).isEqualTo(LocalSendState.SYNCED)
    }

    @Test
    fun `une bulle dont l'etat est inconnu n'emporte plus le fil entier`() {
        val thread = listOf(row("m1", "SENDING"), row("m2", "QUARANTINED"), row("m3", null))

        val read = thread.map { it.toLocalMessage() }

        assertThat(read.map { it.message.id }).containsExactly("m1", "m2", "m3").inOrder()
        assertThat(read.map { it.sendState })
            .containsExactly(LocalSendState.SENDING, LocalSendState.SYNCED, LocalSendState.SYNCED)
            .inOrder()
    }

    @Test
    fun `les etats connus se lisent inchanges`() {
        assertThat(row("m1", "SENDING").toLocalMessage().sendState).isEqualTo(LocalSendState.SENDING)
        assertThat(row("m2", "FAILED").toLocalMessage().sendState).isEqualTo(LocalSendState.FAILED)
        assertThat(row("m3", null).toLocalMessage().sendState).isEqualTo(LocalSendState.SYNCED)
    }

    @Test
    fun `le repli ne reecrit pas la colonne - la valeur reste sur le disque`() {
        val stored = row("m1", "QUARANTINED")

        stored.toLocalMessage()

        assertThat(stored.sendState).isEqualTo("QUARANTINED")
        assertThat(LocalSendState.fromDiskValue("QUARANTINED")).isNull()
        assertThat(LocalSendState.fromDiskValue("FAILED")).isEqualTo(LocalSendState.FAILED)
    }
}
