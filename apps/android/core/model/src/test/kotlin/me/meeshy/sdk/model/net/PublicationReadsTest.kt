package me.meeshy.sdk.model.net

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.ApiRepostOf
import me.meeshy.sdk.model.ReferenceAccess
import org.junit.Test

/** #26655 — rouvrir une publication dans les cinq minutes ne la relit pas, tant que rien n'a pu la changer sans se dire. */
class PublicationReadsTest {
    private var now = 1_000L
    private var span: Any? = Any()
    private var reader: Any? = listOf("me", "fr")
    private val reads = PublicationReads({ span }, { reader }, { now })
    private val post = ApiPost(id = "p1", referenceAccess = ReferenceAccess.NONE)

    private fun read(served: ApiPost = post, during: () -> Unit = {}) {
        val reading = reads.begin("p1")
        during()
        reads.settle(reading, served)
    }

    @Test
    fun `une publication jamais lue, ou dont la lecture n'a pas abouti, se lit`() {
        assertThat(reads.isFresh("p1")).isFalse()
        reads.begin("p1")
        assertThat(reads.isFresh("p1")).isFalse()
    }

    @Test
    fun `lue il y a moins de cinq minutes sous la meme connexion, elle ne se relit pas, et au dela si`() {
        read()
        now += 5 * 60_000L - 1
        assertThat(reads.isFresh("p1")).isTrue()
        now += 1
        assertThat(reads.isFresh("p1")).isFalse()
    }

    private val cancels = mapOf<String, () -> Unit>(
        "une coupure" to { span = null },
        "une coupure suivie d'un retour" to { span = Any() },
        "un changement de langues" to { reader = listOf("me", "es") },
        "un changement de compte" to { reader = listOf("other", "fr") },
        "un evenement de changement ou de retrait" to { reads.forget("p1") },
        "la fermeture du compte" to { reads.clear() },
    )

    @Test
    fun `ce qui a pu la changer annule la lecture, apres elle comme pendant l'aller-retour`() {
        cancels.forEach { (why, happens) ->
            span = Any()
            reader = listOf("me", "fr")
            read()
            happens()
            assertWithMessage("$why, après").that(reads.isFresh("p1")).isFalse()
            span = Any()
            reader = listOf("me", "fr")
            read(during = happens)
            assertWithMessage("$why, pendant").that(reads.isFresh("p1")).isFalse()
        }
    }

    @Test
    fun `lue sans connexion, elle se relit une fois la connexion revenue`() {
        span = null
        read()
        span = Any()
        assertThat(reads.isFresh("p1")).isFalse()
    }

    @Test
    fun `protegee, copiee d'une source ephemere ou qui s'eteint, elle se relit a chaque ouverture`() {
        listOf(
            post.copy(referenceAccess = ReferenceAccess.GRANTED),
            post.copy(copiesEphemeralSource = true),
            post.copy(expiresAt = "2026-12-28T20:00:00Z"),
            post.copy(repostOf = ApiRepostOf(id = "p0", expiresAt = "2026-12-28T20:00:00Z")),
        ).forEach { guarded ->
            read(guarded)
            assertWithMessage(guarded.toString()).that(reads.isFresh("p1")).isFalse()
        }
    }

    @Test
    fun `une lecture partie avant une plus recente ne la remplace pas`() {
        val late = reads.begin("p1")
        reads.begin("p1")
        reads.settle(late, post)
        assertThat(reads.isFresh("p1")).isFalse()
    }
}
