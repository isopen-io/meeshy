package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * Behavioural coverage of [AvatarBannerApply] — the optimistic-paint merge SSOT
 * for a freshly uploaded profile image (feature-parity §K). It mirrors
 * [ProfileEditApply]: the targeted field is overwritten and every other field is
 * left exactly as it was, so the local paint matches what the gateway persists and
 * a confirmed delivery never visibly re-paints.
 */
class AvatarBannerApplyTest {

    private fun user() = MeeshyUser(
        id = "u1",
        username = "alice",
        firstName = "Alice",
        avatar = "old-avatar",
        banner = "old-banner",
    )

    @Test
    fun applyingAnAvatarOverwritesOnlyTheAvatar() {
        val result = AvatarBannerApply.apply(user(), ImageUploadTarget.AVATAR, "new-avatar")

        assertThat(result.avatar).isEqualTo("new-avatar")
        assertThat(result.banner).isEqualTo("old-banner")
    }

    @Test
    fun applyingABannerOverwritesOnlyTheBanner() {
        val result = AvatarBannerApply.apply(user(), ImageUploadTarget.BANNER, "new-banner")

        assertThat(result.banner).isEqualTo("new-banner")
        assertThat(result.avatar).isEqualTo("old-avatar")
    }

    @Test
    fun applyingLeavesAllUnrelatedIdentityFieldsUntouched() {
        val result = AvatarBannerApply.apply(user(), ImageUploadTarget.AVATAR, "new-avatar")

        assertThat(result.id).isEqualTo("u1")
        assertThat(result.username).isEqualTo("alice")
        assertThat(result.firstName).isEqualTo("Alice")
    }

    @Test
    fun applyingAnAvatarOntoAUserWithNoPriorAvatarSetsIt() {
        val fresh = MeeshyUser(id = "u2", username = "bob")

        val result = AvatarBannerApply.apply(fresh, ImageUploadTarget.AVATAR, "first-avatar")

        assertThat(result.avatar).isEqualTo("first-avatar")
        assertThat(result.banner).isNull()
    }

    @Test
    fun imageOfReadsTheTargetedImage() {
        assertThat(AvatarBannerApply.imageOf(user(), ImageUploadTarget.AVATAR)).isEqualTo("old-avatar")
        assertThat(AvatarBannerApply.imageOf(user(), ImageUploadTarget.BANNER)).isEqualTo("old-banner")
    }

    @Test
    fun applyingNoImageRemovesOnlyTheTargetedOne() {
        val result = AvatarBannerApply.apply(user(), ImageUploadTarget.AVATAR, null)

        assertThat(result.avatar).isNull()
        assertThat(result.banner).isEqualTo("old-banner")
    }

    @Test
    fun aReadThatLeftBeforeAnImageWasPaintedKeepsThatImageAndAppliesTheRest() {
        val held = AvatarBannerApply.apply(user(), ImageUploadTarget.AVATAR, "just-picked")
        val served = user().copy(firstName = "Alicia", banner = "banner-from-another-device")

        val result = AvatarBannerApply.keepingImagesPaintedSince(atDeparture = user(), held = held, served = served)

        assertThat(result.avatar).isEqualTo("just-picked")
        assertThat(result.banner).isEqualTo("banner-from-another-device")
        assertThat(result.firstName).isEqualTo("Alicia")
    }

    @Test
    fun anImageTheGatewayServedSinceTheDepartureGivesWayToTheAnswer() {
        val atDeparture = user().copy(updatedAt = "2026-12-15T00:00:00.000Z")
        val held = atDeparture.copy(avatar = "served-during-the-read", updatedAt = "2026-12-27T10:00:05.000Z")
        val served = atDeparture.copy(avatar = "served-by-the-read", updatedAt = "2026-12-27T10:00:09.000Z")

        assertThat(AvatarBannerApply.keepingImagesPaintedSince(atDeparture, held, served)).isEqualTo(served)
    }

    @Test
    fun aServedIdentityStandsAloneWithoutAHeldOneOrForAnotherAccount() {
        val held = AvatarBannerApply.apply(user(), ImageUploadTarget.AVATAR, "just-picked")
        val served = user().copy(avatar = "served-avatar")
        val other = served.copy(id = "u2")

        assertThat(AvatarBannerApply.keepingImagesPaintedSince(null, held, served)).isEqualTo(served)
        assertThat(AvatarBannerApply.keepingImagesPaintedSince(user(), null, served)).isEqualTo(served)
        assertThat(AvatarBannerApply.keepingImagesPaintedSince(user(), held, other)).isEqualTo(other)
    }
}
