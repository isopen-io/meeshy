package me.meeshy.app.chat.appearance

import com.google.common.truth.Truth.assertThat
import java.io.File
import me.meeshy.sdk.mediahub.BackgroundPhotoSource
import me.meeshy.sdk.model.appearance.AppearanceCatalog
import me.meeshy.sdk.model.appearance.ConversationAppearance
import me.meeshy.sdk.model.appearance.ConversationBackgroundPlan
import me.meeshy.sdk.model.appearance.ConversationBackgroundResolution
import org.junit.Test

/** #24350 — le fil peint le fond signature du type de SA conversation ; le Signature animé d'avant n'est qu'un repli. */
class ConversationAppearanceHostTypeSignatureTest {

    private val catalog = AppearanceCatalog.decode(repositoryFile("sdk-core/src/main/assets/appearance-catalog.json").readText())

    private fun host(
        appearance: ConversationAppearance = ConversationAppearance.DEFAULT,
        type: String? = "direct",
        catalog: AppearanceCatalog? = this.catalog,
    ) = ConversationAppearanceHost("#6366F1", appearance, catalog, { BackgroundPhotoSource(null, "") }, { emptyMap() }, false, conversationType = type)

    private fun painted(host: ConversationAppearanceHost): String? = (host.resolution as? ConversationBackgroundResolution.Designed)?.design?.key

    @Test
    fun `each type paints its own signature with nothing chosen`() {
        assertThat(painted(host(type = "direct"))).isEqualTo("signature-prisme")
        assertThat(painted(host(type = "group"))).isEqualTo("signature-bulles")
        assertThat(painted(host(type = "public"))).isEqualTo("signature-constellation")
        assertThat(painted(host(type = "global"))).isEqualTo("signature-routes")
        assertThat(painted(host(type = "broadcast"))).isEqualTo("signature-diffusion")
        assertThat(painted(host(type = "inconnu"))).isEqualTo("signature-prisme")
    }

    @Test
    fun `an unknown chosen design paints the type signature, a known one wins`() {
        assertThat(painted(host(ConversationAppearance.DEFAULT.withDesign("essentiels", "disparu"), "group"))).isEqualTo("signature-bulles")
        assertThat(painted(host(ConversationAppearance.DEFAULT.withDesign("essentiels", "monogramme"), "group"))).isEqualTo("monogramme")
    }

    @Test
    fun `a chosen solid colour wins over the type signature`() {
        assertThat(host(ConversationAppearance.DEFAULT.withSolid("lagon"), "group").resolution)
            .isInstanceOf(ConversationBackgroundResolution.Solid::class.java)
    }

    @Test
    fun `a photo that cannot be shown falls back on the type signature`() {
        val photo = host(ConversationAppearance.DEFAULT.withPhoto("a1"), "broadcast")
        assertThat(photo.resolution).isInstanceOf(ConversationBackgroundResolution.Photo::class.java)
        assertThat((photo.fallbackResolution as ConversationBackgroundResolution.Designed).design.key).isEqualTo("signature-diffusion")
    }

    @Test
    fun `before the conversation or the catalog is read, the former Signature stays`() {
        assertThat(host(type = null).resolution).isEqualTo(ConversationBackgroundResolution.Signature)
        assertThat(host(catalog = null).resolution).isEqualTo(ConversationBackgroundResolution.Signature)
        assertThat(host(type = null).fallbackResolution).isEqualTo(ConversationBackgroundResolution.Signature)
    }

    @Test
    fun `the type survives the Signature the thread attaches`() {
        val signature = SignatureBackground(ConversationBackgroundPlan.of("group", null, 4, emptyList()), "#6366F1", "#8B5CF6")
        assertThat(painted(host(type = "group").withSignature(signature))).isEqualTo("signature-bulles")
    }

    private fun repositoryFile(relative: String): File {
        val candidates = generateSequence(File(".").absoluteFile) { it.parentFile }.take(8).flatMap {
            sequenceOf(File(it, relative), File(it, "apps/android/$relative"))
        }
        return checkNotNull(candidates.firstOrNull { it.exists() }) { "$relative introuvable depuis ${File(".").absolutePath}" }
    }
}
