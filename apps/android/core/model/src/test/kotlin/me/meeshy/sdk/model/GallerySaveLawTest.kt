package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class GallerySaveLawTest {

    @Test
    fun aMediaAlreadyInTheGallery_isNeverWritten_unlessACopyWasAskedFor() {
        assertThat(GallerySaveLaw.mustWrite(alreadyInGallery = true, request = GallerySaveRequest.IF_ABSENT)).isFalse()
        assertThat(GallerySaveLaw.mustWrite(alreadyInGallery = true, request = GallerySaveRequest.COPY)).isTrue()
    }

    @Test
    fun aMediaAbsentFromTheGallery_isWrittenWhateverTheRequest() {
        assertThat(GallerySaveLaw.mustWrite(alreadyInGallery = false, request = GallerySaveRequest.IF_ABSENT)).isTrue()
        assertThat(GallerySaveLaw.mustWrite(alreadyInGallery = false, request = GallerySaveRequest.COPY)).isTrue()
    }

    @Test
    fun theUserWhoAsksToSave_isToldWhenTheMediaWasAlreadyInThePhone_byASheetNotAToast() {
        assertThat(GallerySaveLaw.announcement(GallerySaveOrigin.USER, MediaSaveOutcome.ALREADY_PRESENT))
            .isEqualTo(GallerySaveAnnouncement.ALREADY_IN_PHONE)
    }

    @Test
    fun theUserWhoAsksToSave_isToldOfASuccessAndOfAFailure() {
        assertThat(GallerySaveLaw.announcement(GallerySaveOrigin.USER, MediaSaveOutcome.SAVED))
            .isEqualTo(GallerySaveAnnouncement.SAVED)
        assertThat(GallerySaveLaw.announcement(GallerySaveOrigin.USER, MediaSaveOutcome.FAILED))
            .isEqualTo(GallerySaveAnnouncement.FAILED)
    }

    @Test
    fun theAutomaticSave_saysNothing_whateverHappened() {
        MediaSaveOutcome.entries.forEach { outcome ->
            assertThat(GallerySaveLaw.announcement(GallerySaveOrigin.AUTOMATIC, outcome))
                .isEqualTo(GallerySaveAnnouncement.NOTHING)
        }
    }
}
