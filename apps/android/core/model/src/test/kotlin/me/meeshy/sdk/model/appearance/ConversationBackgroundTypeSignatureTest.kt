package me.meeshy.sdk.model.appearance

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * #24350 — sans choix, ou quand le choix ne se peint pas, le fil peint le fond signature de SON type ; le fond Signature
 * animé d'avant ne revient que si ce dessin manque. Miroir de `backdropViewOf` (web, `apps/web/src/lib/appearance/backdrop-view.ts`).
 */
class ConversationBackgroundTypeSignatureTest {

    private val catalog = AppearanceCatalog.decode(AppearanceFixtures.embeddedCatalogText())

    private fun resolve(appearance: ConversationAppearance?, type: String?): ConversationBackgroundResolution =
        ConversationBackgroundResolution.resolve(appearance, isDark = false, catalog = catalog, typeSignature = catalog.conversationDefaultWallpaper(type))

    private fun designKey(resolution: ConversationBackgroundResolution): String? =
        (resolution as? ConversationBackgroundResolution.Designed)?.design?.key

    @Test
    fun `with nothing chosen each type paints its own signature`() {
        mapOf(
            "direct" to "signature-prisme",
            "group" to "signature-bulles",
            "public" to "signature-constellation",
            "global" to "signature-routes",
            "broadcast" to "signature-diffusion",
            "un-type-inconnu" to "signature-prisme",
        ).forEach { (type, key) ->
            assertThat(designKey(resolve(ConversationAppearance.DEFAULT, type))).isEqualTo(key)
            assertThat(designKey(resolve(null, type))).isEqualTo(key)
        }
    }

    @Test
    fun `an unknown chosen design paints the type signature`() {
        val unknown = ConversationAppearance.DEFAULT.withDesign("essentiels", "modele-disparu")
        assertThat(designKey(resolve(unknown, "group"))).isEqualTo("signature-bulles")
        val unknownPack = ConversationAppearance.DEFAULT.withDesign("pack-disparu", "monogramme")
        assertThat(designKey(resolve(unknownPack, "broadcast"))).isEqualTo("signature-diffusion")
    }

    @Test
    fun `a chosen design wins over the type signature`() {
        val chosen = ConversationAppearance.DEFAULT.withDesign("essentiels", "monogramme")
        assertThat(designKey(resolve(chosen, "group"))).isEqualTo("monogramme")
    }

    @Test
    fun `a chosen solid colour wins over the type signature`() {
        val solid = ConversationAppearance.DEFAULT.withSolid("lagon")
        assertThat(resolve(solid, "group")).isInstanceOf(ConversationBackgroundResolution.Solid::class.java)
    }

    @Test
    fun `a chosen photo stays a photo, its failure is the painter's to fall back on`() {
        val photo = ConversationAppearance.DEFAULT.withPhoto("a1")
        assertThat(resolve(photo, "group")).isInstanceOf(ConversationBackgroundResolution.Photo::class.java)
        assertThat(designKey(ConversationBackgroundResolution.signatureOf(catalog.conversationDefaultWallpaper("group")))).isEqualTo("signature-bulles")
    }

    @Test
    fun `without the type design the former Signature comes back`() {
        assertThat(ConversationBackgroundResolution.resolve(ConversationAppearance.DEFAULT, false, catalog, typeSignature = null))
            .isEqualTo(ConversationBackgroundResolution.Signature)
        assertThat(ConversationBackgroundResolution.resolve(ConversationAppearance.DEFAULT, false, AppearanceCatalog.EMPTY, AppearanceCatalog.EMPTY.conversationDefaultWallpaper("group")))
            .isEqualTo(ConversationBackgroundResolution.Signature)
        assertThat(ConversationBackgroundResolution.signatureOf(null)).isEqualTo(ConversationBackgroundResolution.Signature)
    }
}
