package me.meeshy.app.game.photo

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.game.PhotoAlert
import me.meeshy.sdk.model.game.PhotoAlertMemory
import me.meeshy.sdk.model.game.PhotoCatchUpStanding
import org.junit.Test

/**
 * Quand l'invitation à immortaliser se lit et paraît (#20755) : témoins repris de `GamePhotoInvitationSlotTests` (iOS,
 * #20818) et de `photoAlertContextFree` (web, #10174).
 */
@OptIn(ExperimentalCoroutinesApi::class)
class GamePhotoInvitationGateTest {

    private val free = GamePhotoInvitationGate.Context(
        hosted = true, callLive = false, composerOrStoryOpen = false, onboarding = false, momentOnScreen = false,
    )

    private fun invitation(userId: String = "u1", announce: String = "flame:7", propose: String = announce): PendingPhotoInvitation {
        val standing = PhotoCatchUpStanding(flameRecord = 30)
        return PendingPhotoInvitation(
            userId = userId,
            announce = checkNotNull(GamePhotoInvitations.moment(announce, standing)),
            propose = checkNotNull(GamePhotoInvitations.moment(propose, standing)),
            alert = PhotoAlert(announce = announce, propose = propose, reached = listOf(announce)),
        )
    }

    // La lecture

    @Test
    fun `le jeu se lit pour un compte connecte qui permet les celebrations`() {
        assertThat(GamePhotoInvitationGate.reads("u1", offersPhotos = true)).isTrue()
    }

    @Test
    fun `jeu masque ou celebrations coupees ne lisent rien`() {
        assertThat(GamePhotoInvitationGate.reads("u1", offersPhotos = false)).isFalse()
    }

    @Test
    fun `sans compte rien ne se lit`() {
        assertThat(GamePhotoInvitationGate.reads(null, offersPhotos = true)).isFalse()
        assertThat(GamePhotoInvitationGate.reads("", offersPhotos = true)).isFalse()
    }

    // La parution

    @Test
    fun `sur un ecran principal libre l'invitation parait`() {
        val pending = invitation()

        assertThat(GamePhotoInvitationGate.shown(pending, "u1", reads = true, context = free)).isEqualTo(pending)
    }

    @Test
    fun `en appel au composer en story pendant l'onboarding ou sous une celebration elle attend`() {
        val pending = invitation()
        val busy = listOf(
            free.copy(hosted = false),
            free.copy(callLive = true),
            free.copy(composerOrStoryOpen = true),
            free.copy(onboarding = true),
            free.copy(momentOnScreen = true),
        )

        busy.forEach { context ->
            assertThat(GamePhotoInvitationGate.shown(pending, "u1", reads = true, context = context)).isNull()
        }
    }

    @Test
    fun `l'invitation d'un autre compte ne parait jamais`() {
        assertThat(GamePhotoInvitationGate.shown(invitation(userId = "u2"), "u1", reads = true, context = free)).isNull()
    }

    @Test
    fun `quand le jeu ne se lit pas rien ne parait`() {
        assertThat(GamePhotoInvitationGate.shown(invitation(), "u1", reads = false, context = free)).isNull()
    }

    @Test
    fun `la banniere cede a la feuille et ne revient pas une fois effacee`() {
        val pending = invitation()

        assertThat(GamePhotoInvitationGate.banner(pending, sheetOpen = false, fadedId = null)).isEqualTo(pending)
        assertThat(GamePhotoInvitationGate.banner(pending, sheetOpen = true, fadedId = null)).isNull()
        assertThat(GamePhotoInvitationGate.banner(pending, sheetOpen = false, fadedId = pending.id)).isNull()
        assertThat(GamePhotoInvitationGate.banner(null, sheetOpen = false, fadedId = null)).isNull()
    }

    @Test
    fun `la phrase de reprise ne se dit que si l'etape proposee differe de l'annoncee`() {
        assertThat(GamePhotoInvitationGate.resumes(invitation(announce = "flame:7"))).isFalse()
        assertThat(GamePhotoInvitationGate.resumes(invitation(announce = "flame:30", propose = "flame:7"))).isTrue()
    }

    @Test
    fun `la banniere s'efface seule apres huit secondes comme sur le web`() {
        assertThat(GamePhotoInvitationGate.BANNER_MILLIS).isEqualTo(8_000L)
    }

    // La lecture du cache

    private class Recorder {
        val forgotten = mutableListOf<String?>()
        val observed = mutableListOf<Pair<String, String>>()
    }

    @Test
    fun `chaque bloc du cache nourrit la file pour le compte qui lit`() = runTest(UnconfinedTestDispatcher()) {
        val user = MutableStateFlow<String?>("u1")
        val offers = MutableStateFlow(true)
        val game = MutableStateFlow<String?>("bloc-1")
        val recorder = Recorder()

        val job = launch {
            GamePhotoInvitationFeed.follow(user, offers, game, forget = { recorder.forgotten += it }) { id, block ->
                recorder.observed += id to block
            }
        }
        game.value = "bloc-2"
        job.cancel()

        assertThat(recorder.observed).containsExactly("u1" to "bloc-1", "u1" to "bloc-2").inOrder()
        assertThat(recorder.forgotten).containsExactly("u1")
    }

    @Test
    fun `un cache vide ne lit rien`() = runTest(UnconfinedTestDispatcher()) {
        val recorder = Recorder()

        val job = launch {
            GamePhotoInvitationFeed.follow(MutableStateFlow<String?>("u1"), MutableStateFlow(true), MutableStateFlow<String?>(null), forget = {}) { id, block ->
                recorder.observed += id to block
            }
        }
        job.cancel()

        assertThat(recorder.observed).isEmpty()
    }

    @Test
    fun `jeu masque retire l'invitation et cesse de lire le cache`() = runTest(UnconfinedTestDispatcher()) {
        val offers = MutableStateFlow(true)
        val game = MutableStateFlow<String?>("bloc-1")
        val recorder = Recorder()

        val job = launch {
            GamePhotoInvitationFeed.follow(MutableStateFlow<String?>("u1"), offers, game, forget = { recorder.forgotten += it }) { id, block ->
                recorder.observed += id to block
            }
        }
        offers.value = false
        game.value = "bloc-2"
        job.cancel()

        assertThat(recorder.observed).containsExactly("u1" to "bloc-1")
        assertThat(recorder.forgotten).containsExactly("u1", null).inOrder()
    }

    @Test
    fun `un changement de compte retire l'invitation de l'autre et lit pour le nouveau`() = runTest(UnconfinedTestDispatcher()) {
        val user = MutableStateFlow<String?>("u1")
        val game = MutableStateFlow<String?>("bloc-1")
        val recorder = Recorder()

        val job = launch {
            GamePhotoInvitationFeed.follow(user, MutableStateFlow(true), game, forget = { recorder.forgotten += it }) { id, block ->
                recorder.observed += id to block
            }
        }
        user.value = "u2"
        job.cancel()

        assertThat(recorder.forgotten).containsExactly("u1", "u2").inOrder()
        assertThat(recorder.observed).containsExactly("u1" to "bloc-1", "u2" to "bloc-1").inOrder()
    }

    // La file oublie l'autre compte

    private class Memories : PhotoAlertMemoryStoring {
        val stored = mutableMapOf<String, PhotoAlertMemory>()
        override fun memory(userId: String): PhotoAlertMemory = stored[userId] ?: PhotoAlertMemory.Empty
        override fun store(memory: PhotoAlertMemory, userId: String): Boolean {
            stored[userId] = memory
            return true
        }
    }

    private fun invitations(): GamePhotoInvitations {
        val now = 1_792_670_400_000L
        return GamePhotoInvitations(
            memories = Memories(),
            notebook = { FakePhotoNotebook() },
            acknowledge = {},
            now = { now },
            sessionStartedAt = now - 3_600_000L,
        )
    }

    private fun pendingFor(sut: GamePhotoInvitations, userId: String): PendingPhotoInvitation? = runBlocking {
        sut.observe(userId, PhotoCatchUpStanding(flameRecord = 6), photo = null)
        sut.observe(userId, PhotoCatchUpStanding(flameRecord = 7), photo = null)
        sut.pending.value
    }

    @Test
    fun `oublier les autres comptes garde l'invitation du compte qui lit`() {
        val sut = invitations()
        val pending = pendingFor(sut, "u1")

        sut.forget(otherThan = "u1")

        assertThat(pending).isNotNull()
        assertThat(sut.pending.value).isEqualTo(pending)
    }

    @Test
    fun `un autre compte ou la deconnexion retirent l'invitation tenue`() {
        listOf("u2", null).forEach { reader ->
            val sut = invitations()
            assertThat(pendingFor(sut, "u1")).isNotNull()

            sut.forget(otherThan = reader)

            assertThat(sut.pending.value).isNull()
        }
    }
}
