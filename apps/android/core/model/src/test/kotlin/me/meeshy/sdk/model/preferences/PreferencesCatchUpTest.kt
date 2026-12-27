package me.meeshy.sdk.model.preferences

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Test

/** Une lecture conditionnelle pour sept catégories, sans qu'un 304 cache un écart (#26646). */
class PreferencesCatchUpTest {

    private val law = PreferencesCatchUpLaw
    private val held = law.categories.associateWith { law.imprint("bloc $it") }
    private val served = JsonObject(law.categories.associateWith { JsonPrimitive("servi $it") })

    private fun validator() = law.next("me", "\"v1\"", served, law.categories.toSet(), held)

    @Test
    fun `une reponse posee en entier rejoue son validateur tant que l'appareil tient les memes blocs`() {
        assertThat(law.ifNoneMatch(validator(), "me", held)).isEqualTo("\"v1\"")
    }

    @Test
    fun `un bloc modifie ici depuis fait relire le corps entier`() {
        val edited = held + ("audio" to law.imprint("autre"))

        assertThat(law.ifNoneMatch(validator(), "me", edited)).isNull()
        assertThat(law.ifNoneMatch(validator(), "me", held)).isNotNull()
    }

    @Test
    fun `le validateur d'un compte ne sert jamais a un autre`() {
        assertThat(law.ifNoneMatch(validator(), "other", held)).isNull()
        assertThat(law.ifNoneMatch(null, "me", held)).isNull()
    }

    @Test
    fun `une ecriture en attente ou un geste fait pendant l'aller-retour gardent la valeur locale`() {
        val now = held + ("privacy" to law.imprint("geste"))

        val foldable = law.foldable(served, atDeparture = held, now = now, owed = setOf("audio"))

        assertThat(foldable.keys).containsExactly("message", "notification", "video", "document", "application")
    }

    @Test
    fun `une categorie inconnue de cette version est ignoree et ne perime rien`() {
        val newer = JsonObject(served + ("hologram" to JsonPrimitive("futur")))

        assertThat(law.foldable(newer, held, held, emptySet()).keys).containsExactlyElementsIn(law.categories)
        assertThat(law.next("me", "\"v2\"", newer, law.categories.toSet(), held)?.etag).isEqualTo("\"v2\"")
    }

    @Test
    fun `une reponse posee en partie ou sans ETag ne laisse aucun validateur`() {
        assertThat(law.next("me", "\"v1\"", served, law.categories.toSet() - "audio", held)).isNull()
        assertThat(law.next("me", null, served, law.categories.toSet(), held)).isNull()
    }

    @Test
    fun `le validateur se relit apres un redemarrage, un jeton illisible n'en est pas un`() {
        assertThat(law.decode(law.encode(validator()))).isEqualTo(validator())
        assertThat(law.decode(law.encode(null))).isNull()
        assertThat(law.decode("{")).isNull()
        assertThat(law.decode(null)).isNull()
    }
}
