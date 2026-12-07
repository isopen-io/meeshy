package me.meeshy.sdk.model.relation

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.json.Json
import me.meeshy.sdk.model.PublicProfile
import org.junit.Test

/**
 * La fiche par cercle que la passerelle sert sur `?as=<cercle>&expand=circle` (#18861), lue comme le web (`decodeProfileCircleView`) :
 * un état inconnu se lit FERMÉ, une capacité dont le cercle est illisible est écartée, une charge sans `circle` rend `null`.
 */
class ProfileCircleViewDecodingTest {

    private val json = Json { ignoreUnknownKeys = true; isLenient = true; explicitNulls = false; coerceInputValues = true }

    private fun profile(circle: String?): PublicProfile = json.decodeFromString(
        PublicProfile.serializer(),
        """{"id":"u1","username":"bob","viewAs":"PUBLIC"${circle?.let { ""","circle":$it""" } ?: ""}}""",
    )

    @Test
    fun `une charge sans circle rend null`() {
        assertThat(profile(null).circle).isNull()
    }

    @Test
    fun `les capacités servies gardent leur verdict et leur cercle`() {
        val circle = profile(
            """{"level":"PUBLIC","capabilities":{"messageRequest":{"state":"locked","circle":"PUBLIC","consentRequired":false},
                "presence":{"state":"open","circle":"FRIEND","consentRequired":false}}}""",
        ).circle!!

        assertThat(circle.level).isEqualTo(RelationLevel.PUBLIC)
        assertThat(circle.capabilities["messageRequest"]).isEqualTo(ServedCapability(open = false, circle = RelationLevel.PUBLIC))
        assertThat(circle.capabilities["presence"]).isEqualTo(ServedCapability(open = true, circle = RelationLevel.FRIEND))
    }

    @Test
    fun `un état inconnu se lit fermé et une capacité au cercle illisible est écartée`() {
        val circle = profile(
            """{"level":"FRIEND","capabilities":{"ring":{"state":"maybe","circle":"FRIEND"},"talkie":{"state":"open","circle":"???"}}}""",
        ).circle!!

        assertThat(circle.capabilities["ring"]!!.open).isFalse()
        assertThat(circle.capabilities).doesNotContainKey("talkie")
    }

    @Test
    fun `un niveau de fiche illisible ou une charge mal formée ne sert aucun verdict`() {
        assertThat(profile("""{"level":"???","capabilities":{}}""").circle).isNull()
        assertThat(profile("""{"level":"PUBLIC"}""").circle).isNull()
    }
}
