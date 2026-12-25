package me.meeshy.sdk.mediahub

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class ConversationBackgroundPhotoSourceTest {
    private fun photos() = ConversationBackgroundPhotos(ConversationMediaHubIndex(null))

    @Test
    fun `une pièce inconnue se lit par la route authentifiée qui vérifie l'appartenance`() {
        val source = photos().resolve("c1", "a1", "https://gate.example/api/v1/")
        assertThat(source.authenticated).isTrue()
        assertThat(source.fullUrl).isEqualTo("https://gate.example/api/v1/attachments/a1")
    }

    @Test
    fun `une pièce choisie ici est retenue et lue sans réseau d'identité`() {
        val photos = photos()
        photos.remember("a1", BackgroundPhotoSource("https://t", "https://f"))
        val source = photos.resolve("c1", "a1", "https://gate.example/api/v1")
        assertThat(source.authenticated).isFalse()
        assertThat(source.fullUrl).isEqualTo("https://f")
    }

    @Test
    fun `une adresse connue garde la route de sa pièce, pour le jour où elle échoit`() {
        val photos = photos()
        photos.remember("a1", BackgroundPhotoSource("https://t", "https://f"))
        val known = photos.resolve("c1", "a1", "https://gate.example/api/v1")

        val byRoute = checkNotNull(known.byIdentity)

        assertThat(byRoute.fullUrl).isEqualTo("https://gate.example/api/v1/attachments/a1")
        assertThat(byRoute.authenticated).isTrue()
        assertThat(byRoute.byIdentity).isNull()
        assertThat(BackgroundPhotoSource(null, "https://f").byIdentity).isNull()
    }

    @Test
    fun `l'image fixe d'une vidéo est sa vignette connue, sinon celle que sert la route de la pièce`() {
        val photos = photos()
        photos.remember("v1", BackgroundPhotoSource("https://t", "https://f.mp4"))
        val route = "https://gate.example/api/v1/attachments"

        val known = checkNotNull(photos.resolve("c1", "v1", "https://gate.example/api/v1").still)
        val unknown = checkNotNull(photos.resolve("c1", "v2", "https://gate.example/api/v1/").still)

        assertThat(known.fullUrl).isEqualTo("https://t")
        assertThat(known.authenticated).isFalse()
        assertThat(known.byIdentity?.fullUrl).isEqualTo("$route/v1/thumbnail")
        assertThat(unknown).isEqualTo(BackgroundPhotoSource(null, "$route/v2/thumbnail", authenticated = true, identityUrl = "$route/v2/thumbnail"))
        assertThat(BackgroundPhotoSource(null, "").still).isNull()
    }
}
