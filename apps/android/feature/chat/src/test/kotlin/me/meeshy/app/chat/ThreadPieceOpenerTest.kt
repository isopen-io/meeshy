package me.meeshy.app.chat

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.ContentExitLaw
import me.meeshy.sdk.model.MessageExitOffer
import me.meeshy.ui.component.bubble.BubbleBlurRevealSpec
import me.meeshy.ui.component.bubble.BubbleContent
import me.meeshy.ui.component.bubble.BubbleFile
import org.junit.Test

class ThreadPieceOpenerTest {
    private fun bubble(
        isViewOnce: Boolean = false,
        isViewOnceOpenedByMe: Boolean = false,
        isBlurred: Boolean = false,
        isDeleted: Boolean = false,
        exitOffer: MessageExitOffer = MessageExitOffer.Unrestricted,
    ) = BubbleContent(
        messageId = "m1",
        text = "",
        isOutgoing = false,
        isTranslated = false,
        originalText = null,
        senderName = null,
        senderAvatarUrl = null,
        showSenderName = false,
        isEdited = false,
        isDeleted = isDeleted,
        createdAtIso = null,
        isViewOnce = isViewOnce,
        isViewOnceOpenedByMe = isViewOnceOpenedByMe,
        isBlurred = isBlurred,
        exitOffer = exitOffer,
        blurReveal = if (isViewOnce || isBlurred) BubbleBlurRevealSpec(isViewOnce = isViewOnce) else null,
    )

    private fun video(isProtected: Boolean = false, isSealed: Boolean = false, url: String? = "https://gate.meeshy.me/v.mp4") =
        BubbleFile(attachmentId = "a1", name = "v.mp4", url = url, isVideo = true, isProtected = isProtected, isSealed = isSealed)

    private val document = BubbleFile(attachmentId = "a2", name = "cv.pdf", url = "https://gate.meeshy.me/cv.pdf")

    @Test
    fun `une video du fil s'ouvre dans le lecteur integre, en clair`() {
        assertThat(ThreadPieceOpener.of(bubble(), video()))
            .isEqualTo(
                ThreadPieceOpening.Video("https://gate.meeshy.me/v.mp4", secure = false, mayLeave = true, messageId = "m1", attachmentId = "a1"),
            )
    }

    @Test
    fun `un autre fichier garde l'ouverture externe`() {
        assertThat(ThreadPieceOpener.of(bubble(), document)).isEqualTo(ThreadPieceOpening.ExternalFile)
    }

    @Test
    fun `une video protegee s'ouvre dans la couche securisee`() {
        assertThat((ThreadPieceOpener.of(bubble(isBlurred = true), video(isProtected = true)) as ThreadPieceOpening.Video).secure).isTrue()
        assertThat((ThreadPieceOpener.of(bubble(), video(isProtected = true)) as ThreadPieceOpening.Video).secure).isTrue()
    }

    @Test
    fun `une video que la loi de capture retient s'ouvre dans la couche securisee`() {
        val flame = MessageExitOffer(ContentExitLaw.ViewOnce, holdsBlur = false, isEncrypted = false)
        assertThat((ThreadPieceOpener.of(bubble(exitOffer = flame), video()) as ThreadPieceOpening.Video).secure).isTrue()
    }

    @Test
    fun `une video a vue unique ne s'ouvre pas tant qu'Android ne consomme pas la vue`() {
        assertThat(ThreadPieceOpener.of(bubble(isViewOnce = true), video(isProtected = true)))
            .isEqualTo(ThreadPieceOpening.Nothing)
        assertThat(ThreadPieceOpener.of(bubble(isViewOnce = true, isViewOnceOpenedByMe = true), video(isProtected = true)))
            .isEqualTo(ThreadPieceOpening.Nothing)
    }

    @Test
    fun `une piece scellee, sans adresse, supprimee ou un fichier protege n'ouvrent rien`() {
        assertThat(ThreadPieceOpener.of(bubble(), video(isSealed = true))).isEqualTo(ThreadPieceOpening.Nothing)
        assertThat(ThreadPieceOpener.of(bubble(), video(url = null))).isEqualTo(ThreadPieceOpening.Nothing)
        assertThat(ThreadPieceOpener.of(bubble(isDeleted = true), video())).isEqualTo(ThreadPieceOpening.Nothing)
        assertThat(ThreadPieceOpener.of(bubble(), document.copy(isProtected = true))).isEqualTo(ThreadPieceOpening.Nothing)
    }

    @Test
    fun `une video protegee ou deja sur l'appareil n'offre aucune sortie`() {
        assertThat((ThreadPieceOpener.of(bubble(), video(isProtected = true)) as ThreadPieceOpening.Video).mayLeave).isFalse()
        assertThat((ThreadPieceOpener.of(bubble(), video(url = "file:///data/v.mp4")) as ThreadPieceOpening.Video).mayLeave).isFalse()
    }

    /** #13047 — un document e2ee ouvert sur l'appareil va aux visionneuses de Meeshy, protégé ; jamais à une autre application. */
    @Test
    fun `un document chiffre ouvert sur l'appareil se lit dans Meeshy, sans sortie`() {
        val opened = document.copy(url = "content://test/t", mimeType = "application/pdf", isProtected = true, opensInMeeshy = true)

        val request = (ThreadPieceOpener.of(bubble(), opened) as ThreadPieceOpening.Document).request

        assertThat(request.isProtected).isTrue()
        assertThat(request.localUri).isEqualTo("content://test/t")
        assertThat(request.fileName).isEqualTo("cv.pdf")
        assertThat(request.contactScope.mayResolveOnServer).isFalse()
        assertThat(ThreadPieceOpener.of(bubble(isViewOnce = true), opened)).isEqualTo(ThreadPieceOpening.Nothing)
        assertThat(ThreadPieceOpener.of(bubble(isBlurred = true), opened)).isEqualTo(ThreadPieceOpening.Nothing)
        assertThat(ThreadPieceOpener.of(bubble(isDeleted = true), opened)).isEqualTo(ThreadPieceOpening.Nothing)
    }
}
