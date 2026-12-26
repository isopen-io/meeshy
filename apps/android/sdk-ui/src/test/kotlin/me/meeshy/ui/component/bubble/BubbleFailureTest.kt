package me.meeshy.ui.component.bubble

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class BubbleFailureTest {

    @Test
    fun `#16053 un refus du droit de piece jointe se dit sur la bulle et se renvoie a la main`() {
        val failure = BubbleFailure.of(content(isAttachmentRightRefused = true))

        assertThat(failure).isEqualTo(BubbleFailure.ATTACHMENT_RIGHT)
        assertThat(failure.removes).isFalse()
        assertThat(failure.explains).isTrue()
    }

    @Test
    fun `#26549 une piece du Kernel coupee en route se dit sur la bulle et se renvoie a la main`() {
        val failure = BubbleFailure.of(content(isOnlineOnly = true))

        assertThat(failure).isEqualTo(BubbleFailure.ONLINE_ONLY)
        assertThat(failure.removes).isFalse()
        assertThat(failure.explains).isTrue()
    }

    @Test
    fun `#26580 une piece que le serveur n a pas prise parle du serveur et se renvoie a la main`() {
        val failure = BubbleFailure.of(content(isServerUnavailable = true))

        assertThat(failure).isEqualTo(BubbleFailure.SERVER_UNAVAILABLE)
        assertThat(failure.removes).isFalse()
        assertThat(failure.explains).isTrue()
    }

    @Test
    fun `#26580 une piece que le serveur refuse dit pourquoi et se retire, sans jamais proposer de la renvoyer`() {
        val refused = BubbleFailure.of(content(isMediaRefused = true))
        val tooLarge = BubbleFailure.of(content(isMediaTooLarge = true))

        assertThat(listOf(refused, tooLarge)).containsExactly(BubbleFailure.MEDIA_REFUSED, BubbleFailure.MEDIA_TOO_LARGE).inOrder()
        assertThat(refused.removes && tooLarge.removes).isTrue()
        assertThat(refused.explains && tooLarge.explains).isTrue()
    }

    @Test
    fun `un lieu non retirable et un media perdu se retirent, un echec ordinaire se renvoie`() {
        assertThat(BubbleFailure.of(content(isLocationRefused = true)).removes).isTrue()
        assertThat(BubbleFailure.of(content(isMediaLost = true)).removes).isTrue()
        assertThat(BubbleFailure.of(content())).isEqualTo(BubbleFailure.RETRY)
        assertThat(BubbleFailure.RETRY.explains).isFalse()
    }
}

private fun content(
    isAttachmentRightRefused: Boolean = false,
    isLocationRefused: Boolean = false,
    isMediaLost: Boolean = false,
    isOnlineOnly: Boolean = false,
    isServerUnavailable: Boolean = false,
    isMediaRefused: Boolean = false,
    isMediaTooLarge: Boolean = false,
) = BubbleContent(
    messageId = "m",
    text = "salut",
    isOutgoing = true,
    isTranslated = false,
    originalText = null,
    senderName = null,
    showSenderName = false,
    isEdited = false,
    isDeleted = false,
    createdAtIso = null,
    isLocationRefused = isLocationRefused,
    isMediaLost = isMediaLost,
    isAttachmentRightRefused = isAttachmentRightRefused,
    isOnlineOnly = isOnlineOnly,
    isServerUnavailable = isServerUnavailable,
    isMediaRefused = isMediaRefused,
    isMediaTooLarge = isMediaTooLarge,
)
