package me.meeshy.sdk.media

import com.google.common.truth.Truth.assertThat
import java.io.ByteArrayInputStream
import java.io.File
import me.meeshy.sdk.model.mediacache.MediaCacheCategory
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** La source unique des médias déjà sur l'appareil, que lisent « Enregistrer » et « Ajouter au Kernel » (#24642). */
class LocalMediaCachesTest {
    @get:Rule
    val folder = TemporaryFolder()

    private val bytes = ByteArray(200_000) { (it % 251).toByte() }

    private fun holding(length: Long = bytes.size.toLong(), release: () -> Unit = {}) =
        CachedMediaSource { _, _ -> CachedMedia(ByteArrayInputStream(bytes), length, release) }

    @Test
    fun `the announced kind names the cache, then the extension, then an image`() {
        assertThat(LocalMediaCaches.categoryOf("https://a/x.bin", "audio/*")).isEqualTo(MediaCacheCategory.AUDIO)
        assertThat(LocalMediaCaches.categoryOf("https://a/x.bin", "video/mp4")).isEqualTo(MediaCacheCategory.VIDEO)
        assertThat(LocalMediaCaches.categoryOf("https://a/voix.m4a?v=2", null)).isEqualTo(MediaCacheCategory.AUDIO)
        assertThat(LocalMediaCaches.categoryOf("https://a/clip.mp4#t=1", "application/octet-stream")).isEqualTo(MediaCacheCategory.VIDEO)
        assertThat(LocalMediaCaches.categoryOf("https://a/sans-extension", null)).isEqualTo(MediaCacheCategory.IMAGES)
    }

    @Test
    fun `a known file that is neither picture, video nor sound is a document`() {
        assertThat(LocalMediaCaches.categoryOf("https://a/contrat.pdf", "application/pdf")).isEqualTo(MediaCacheCategory.DOCUMENTS)
        assertThat(LocalMediaCaches.categoryOf("https://a/contrat.pdf", null)).isEqualTo(MediaCacheCategory.DOCUMENTS)
        assertThat(LocalMediaCaches.categoryOf("https://a/archive", "application/octet-stream")).isEqualTo(MediaCacheCategory.DOCUMENTS)
        assertThat(LocalMediaCaches.categoryOf("https://a/photo.jpg", "application/octet-stream")).isEqualTo(MediaCacheCategory.IMAGES)
    }

    @Test
    fun `a cached media is copied whole, then given back to its cache`() {
        var released = 0
        val target = File(folder.root, "copy")

        assertThat(holding { released++ }.copyInto("https://a/x.jpg", null, target)).isTrue()
        assertThat(target.readBytes()).isEqualTo(bytes)
        assertThat(released).isEqualTo(1)
    }

    @Test
    fun `a media absent, empty or shorter than its length is not a copy`() {
        val target = File(folder.root, "copy")

        assertThat(CachedMediaSource { _, _ -> null }.copyInto("https://a/x.jpg", null, target)).isFalse()
        assertThat(CachedMediaSource { _, _ -> CachedMedia(ByteArrayInputStream(ByteArray(0)), 0) }.copyInto("https://a/x", null, target)).isFalse()
        assertThat(holding(length = bytes.size + 1L).copyInto("https://a/x.jpg", null, target)).isFalse()
    }
}
