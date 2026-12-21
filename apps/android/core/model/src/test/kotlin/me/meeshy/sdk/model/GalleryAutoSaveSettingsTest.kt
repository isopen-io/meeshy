package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class GalleryAutoSaveSettingsTest {

    @Test
    fun theAutomaticSave_isOffByDefault_forEveryType() {
        val settings = GalleryAutoSaveSettings()
        assertThat(settings.photos).isFalse()
        assertThat(settings.videos).isFalse()
        assertThat(settings.allows(MediaKind.IMAGE)).isFalse()
        assertThat(settings.allows(MediaKind.VIDEO)).isFalse()
    }

    @Test
    fun eachTypeHasItsOwnSwitch() {
        val photosOnly = GalleryAutoSaveSettings(photos = true)
        assertThat(photosOnly.allows(MediaKind.IMAGE)).isTrue()
        assertThat(photosOnly.allows(MediaKind.VIDEO)).isFalse()

        val videosOnly = GalleryAutoSaveSettings(videos = true)
        assertThat(videosOnly.allows(MediaKind.IMAGE)).isFalse()
        assertThat(videosOnly.allows(MediaKind.VIDEO)).isTrue()
    }

    @Test
    fun aKindThatIsNeitherPhotoNorVideo_isNeverSavedAutomatically() {
        val all = GalleryAutoSaveSettings(photos = true, videos = true)
        assertThat(all.allows(MediaKind.AUDIO)).isFalse()
        assertThat(all.allows(MediaKind.AUDIO_TRANSLATION)).isFalse()
    }

    @Test
    fun withKind_setsExactlyTheChosenType() {
        val settings = GalleryAutoSaveSettings().withKind(MediaKind.VIDEO, true)
        assertThat(settings).isEqualTo(GalleryAutoSaveSettings(photos = false, videos = true))
        assertThat(settings.withKind(MediaKind.IMAGE, true)).isEqualTo(GalleryAutoSaveSettings(photos = true, videos = true))
        assertThat(settings.withKind(MediaKind.AUDIO, true)).isEqualTo(settings)
    }

    @Test
    fun beforeAnyChoice_theFormerSingleSwitchSeedsBothTypes_afterwardsTheChoiceWins() {
        assertThat(GalleryAutoSaveSettings.resolve(stored = null, formerSwitch = true))
            .isEqualTo(GalleryAutoSaveSettings(photos = true, videos = true))
        assertThat(GalleryAutoSaveSettings.resolve(stored = null, formerSwitch = false))
            .isEqualTo(GalleryAutoSaveSettings())
        val chosen = GalleryAutoSaveSettings(photos = true, videos = false)
        assertThat(GalleryAutoSaveSettings.resolve(stored = chosen, formerSwitch = true)).isEqualTo(chosen)
    }

    @Test
    fun theServerSwitchOfThePrivacyScreen_staysTheMaster_andItFollowsTheTypes() {
        val photosOnly = GalleryAutoSaveSettings(photos = true)
        assertThat(photosOnly.isActive(MediaKind.IMAGE, master = true)).isTrue()
        assertThat(photosOnly.isActive(MediaKind.IMAGE, master = false)).isFalse()
        assertThat(photosOnly.isActive(MediaKind.VIDEO, master = true)).isFalse()

        assertThat(GalleryAutoSaveSettings().serverSwitch).isFalse()
        assertThat(photosOnly.serverSwitch).isTrue()
        assertThat(GalleryAutoSaveSettings(videos = true).serverSwitch).isTrue()
    }
}
