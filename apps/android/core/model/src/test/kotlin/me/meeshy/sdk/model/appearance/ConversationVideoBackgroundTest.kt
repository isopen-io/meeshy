package me.meeshy.sdk.model.appearance

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.Test

/** Une vidéo en fond (#26356) se lit, se règle, s'écrit et se peint comme une photo ; le fond commun passe après le mien. */
class ConversationVideoBackgroundTest {

    private val catalog = AppearanceCatalog.decode(AppearanceFixtures.embeddedCatalogText())
    private val wire = """{"v":1,"background":{"kind":"video","attachmentId":"v1","veil":0.35,"blur":4},"accent":null,"animate":true}"""
    private val mine = ConversationAppearance.read(Json.parseToJsonElement(wire))
    private val shared = ConversationBackground.Video("commun", 0.2, 0)

    private fun painted(appearance: ConversationAppearance?, shared: ConversationBackground?) =
        ConversationBackgroundResolution.resolve(appearance, isDark = false, catalog = catalog, typeSignature = catalog.conversationDefaultWallpaper("group"), shared = shared)

    @Test
    fun `une video personnelle se lit et se reecrit a l identique`() {
        assertThat(mine.background).isEqualTo(ConversationBackground.Video("v1", 0.35, 4))
        assertThat(mine.toWire()).isEqualTo(Json.parseToJsonElement(wire).jsonObject)
    }

    @Test
    fun `changer l accent ne perd pas une video posee depuis un autre appareil`() {
        assertThat(mine.withAccent("lagon").background).isEqualTo(mine.background)
    }

    @Test
    fun `le voile et le flou d une video se reglent comme ceux d une photo`() {
        assertThat(mine.withPhotoVeil(0.52).background).isEqualTo(ConversationBackground.Video("v1", 0.5, 4))
        assertThat(mine.withPhotoBlur(40).background).isEqualTo(ConversationBackground.Video("v1", 0.35, ConversationBackground.PHOTO_BLUR_MAX))
    }

    @Test
    fun `sans choix personnel le fil peint le fond commun`() {
        assertThat(painted(ConversationAppearance.DEFAULT, shared)).isEqualTo(ConversationBackgroundResolution.Video("commun", 0.2, 0))
        assertThat(painted(null, ConversationBackground.Solid("lagon"))).isInstanceOf(ConversationBackgroundResolution.Solid::class.java)
    }

    @Test
    fun `mon choix passe avant le fond commun`() {
        assertThat(painted(mine, ConversationBackground.Solid("lagon"))).isEqualTo(ConversationBackgroundResolution.Video("v1", 0.35, 4))
    }

    @Test
    fun `sans choix ni fond commun le fil peint le fond du type`() {
        val resolution = painted(ConversationAppearance.DEFAULT, null) as ConversationBackgroundResolution.Designed
        assertThat(resolution.design.key).isEqualTo("signature-bulles")
    }

    @Test
    fun `l apercu suit le voile et le flou d une video`() {
        assertThat(ConversationBackgroundResolution.Video("v1", 0.2, 4).previewing(veilDraft = 0.55, blurDraft = 12.4f))
            .isEqualTo(ConversationBackgroundResolution.Video("v1", 0.55, 12))
    }

    @Test
    fun `une video disparue se juge comme une photo disparue`() {
        val current = ConversationBackgroundResolution.Video("v1", 0.2, 4)
        assertThat(ConversationBackgroundPhotoVerdict.settles("v1", current)).isTrue()
        assertThat(ConversationBackgroundPhotoVerdict.settles("v2", current)).isFalse()
    }

    @Test
    fun `la video tourne, sauf si le lecteur, la batterie ou le forfait demande une image fixe`() {
        fun plays(reduceMotion: Boolean = false, powerSaver: Boolean = false, dataSaver: Boolean = false) =
            ConversationBackgroundResolution.playsVideo(reduceMotion, powerSaver, dataSaver)

        assertThat(plays()).isTrue()
        assertThat(plays(reduceMotion = true)).isFalse()
        assertThat(plays(powerSaver = true)).isFalse()
        assertThat(plays(dataSaver = true)).isFalse()
    }

    @Test
    fun `regler le voile ou le flou garde le meme contenu a l ecran, changer de fond en montre un autre`() {
        val video = ConversationBackgroundResolution.Video("v1", 0.2, 4)

        assertThat(video.previewing(veilDraft = 0.55, blurDraft = 12f).contentKey).isEqualTo(video.contentKey)
        assertThat(ConversationBackgroundResolution.Video("v2", 0.2, 4).contentKey).isNotEqualTo(video.contentKey)
        assertThat(ConversationBackgroundResolution.Solid("#112233").contentKey).isNotEqualTo(ConversationBackgroundResolution.Solid("#445566").contentKey)
        assertThat(ConversationBackgroundResolution.Signature.contentKey).isNotEqualTo(video.contentKey)
    }
}
