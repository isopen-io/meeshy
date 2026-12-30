package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import java.util.Date
import java.util.Locale
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ApiConversationPreferences
import me.meeshy.sdk.model.call.CallHeaderNames
import me.meeshy.sdk.model.call.frames.CallFrameCallContext
import org.junit.Test

class CallFrameTextsResolverTest {
    private val day = Date(1_793_000_000_000)

    private fun resolver(conversation: ApiConversation?) =
        CallFrameTextsResolver({ id -> conversation?.takeIf { it.id == id } }, { day }, { Locale.FRANCE })

    @Test
    fun `sans conversation en cache, le cadre ecrit ce que l appel sait deja et la date du jour`() = runTest {
        val texts = resolver(null).texts(CallFrameCallContext("c1", knownGroupTitle = "Famille", isGroupCall = true))
        assertThat(texts.groupName).isEqualTo("Famille")
        assertThat(texts.isGroup).isTrue()
        assertThat(texts.date).isNotEmpty()
        assertThat(texts.accentHex).isNull()
    }

    @Test
    fun `la conversation en cache donne son nom personnel, son type et son accent`() = runTest {
        val group = ApiConversation(
            id = "c1",
            type = "group",
            title = "Équipe",
            userPreferences = listOf(ApiConversationPreferences(customName = "Les copains")),
        )
        val texts = resolver(group).texts(CallFrameCallContext("c1", knownGroupTitle = null, isGroupCall = false))
        assertThat(texts.groupName).isEqualTo("Les copains")
        assertThat(texts.isGroup).isTrue()
        assertThat(texts.accentHex?.primary).startsWith("#")
    }

    @Test
    fun `un tete-a-tete ne porte pas de nom de groupe`() = runTest {
        val direct = ApiConversation(id = "c1", type = "direct", title = "Bob")
        val texts = resolver(direct).texts(CallFrameCallContext("c1", knownGroupTitle = null, isGroupCall = false))
        assertThat(texts.groupName).isNull()
        assertThat(texts.isGroup).isFalse()
    }

    @Test
    fun `sans identifiant de conversation, rien n est lu`() = runTest {
        var reads = 0
        val resolver = CallFrameTextsResolver({ reads++; null }, { day }, { Locale.FRANCE })
        resolver.texts(CallFrameCallContext(null, knownGroupTitle = null, isGroupCall = false))
        assertThat(reads).isEqualTo(0)
    }

    @Test
    fun `la capsule lit le nom donne en duo et le nom du groupe en groupe, dans le cache`() = runTest {
        val direct = ApiConversation(
            id = "c1", type = "direct", title = "Awa Diallo",
            userPreferences = listOf(ApiConversationPreferences(customName = "Maman")),
        )
        assertThat(resolver(direct).headerNames("c1", null).givenName).isEqualTo("Maman")
        val group = ApiConversation(id = "g1", type = "group", title = "Équipe")
        assertThat(resolver(group).headerNames("g1", "Maillage").groupName).isEqualTo("Équipe")
        assertThat(resolver(null).headerNames("g1", "Maillage").groupName).isEqualTo("Maillage")
        assertThat(resolver(null).headerNames(null, null)).isEqualTo(CallHeaderNames(null, null))
    }

    @Test
    fun `un groupe range dans le Kernel sort sans son nom ni sa couleur, dans l en-tete comme sur les photos`() = runTest {
        val names = callNames(kernelLocks())
        val group = ApiConversation(
            id = "ranged", type = "group", title = "Équipe",
            userPreferences = listOf(ApiConversationPreferences(customName = "Les copains")),
        )
        val resolver = CallFrameTextsResolver({ group.takeIf { g -> g.id == it } }, { day }, { Locale.FRANCE }, names)
        assertThat(resolver.headerNames("ranged", "Équipe").groupName).isEqualTo(NEUTRAL)
        val texts = resolver.texts(CallFrameCallContext("ranged", knownGroupTitle = "Équipe", isGroupCall = true))
        assertThat(texts.groupName).isEqualTo(NEUTRAL)
        assertThat(texts.accentHex).isNull()

        val uncached = CallFrameTextsResolver({ null }, { day }, { Locale.FRANCE }, names)
        val context = CallFrameCallContext("ranged", knownGroupTitle = "Équipe", isGroupCall = true)
        assertThat(uncached.texts(context).groupName).isEqualTo(NEUTRAL)
        assertThat(uncached.headerNames("ranged", "Équipe").groupName).isEqualTo(NEUTRAL)
    }

    @Test
    fun `un tete-a-tete range garde le nom de la personne a qui l on parle`() = runTest {
        val direct = ApiConversation(
            id = "ranged", type = "direct", title = "Awa Diallo",
            userPreferences = listOf(ApiConversationPreferences(customName = "Maman")),
        )
        val resolver = CallFrameTextsResolver({ direct }, { day }, { Locale.FRANCE }, callNames(kernelLocks()))
        assertThat(resolver.headerNames("ranged", null).givenName).isEqualTo("Maman")
    }
}
