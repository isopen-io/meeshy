package me.meeshy.ui.component.packs

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class PackExampleArtKindTest {

    @Test
    fun `a served film plays, a served image shows, and no address leaves the drawing to the host`() {
        assertThat(PackExampleArtKind.of("https://gate/api/v1/pack-assets/0123456789abcdef.lottie", isFilm = true)).isEqualTo(PackExampleArtKind.FILM)
        assertThat(PackExampleArtKind.of("https://gate/api/v1/pack-assets/0123456789abcdef.webp", isFilm = false)).isEqualTo(PackExampleArtKind.STILL)
        assertThat(PackExampleArtKind.of(null, isFilm = false)).isEqualTo(PackExampleArtKind.DRAWN)
        assertThat(PackExampleArtKind.of("  ", isFilm = true)).isEqualTo(PackExampleArtKind.DRAWN)
    }
}
