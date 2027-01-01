package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class ReelPlayerLawsTest {

    @Test
    fun `un toucher sur le contenu chrome efface rend le chrome et ne touche pas la lecture`() {
        assertThat(ReelContentTap.outcome(chromeHidden = true, hasPlayableMedia = true))
            .isEqualTo(ReelContentTap.Outcome.RESTORE_CHROME)
    }

    @Test
    fun `un toucher sur un reel jouable bascule lecture et pause`() {
        assertThat(ReelContentTap.outcome(chromeHidden = false, hasPlayableMedia = true))
            .isEqualTo(ReelContentTap.Outcome.TOGGLE_PLAYBACK)
    }

    @Test
    fun `un toucher sur un reel sans piste ne fait rien`() {
        assertThat(ReelContentTap.outcome(chromeHidden = false, hasPlayableMedia = false))
            .isEqualTo(ReelContentTap.Outcome.NONE)
    }

    @Test
    fun `la fraction de la barre reste dans l intervalle et ignore une largeur nulle`() {
        assertThat(ReelScrub.fraction(x = 50f, width = 200f)).isEqualTo(0.25f)
        assertThat(ReelScrub.fraction(x = -10f, width = 200f)).isEqualTo(0f)
        assertThat(ReelScrub.fraction(x = 999f, width = 200f)).isEqualTo(1f)
        assertThat(ReelScrub.fraction(x = 50f, width = 0f)).isEqualTo(0f)
    }

    @Test
    fun `la position de saut suit la fraction et reste nulle sans duree`() {
        assertThat(ReelScrub.seekMs(fraction = 0.5f, durationMs = 20_000)).isEqualTo(10_000L)
        assertThat(ReelScrub.seekMs(fraction = 0.5f, durationMs = 0)).isNull()
        assertThat(ReelScrub.seekMs(fraction = 2f, durationMs = 1_000)).isEqualTo(1_000L)
    }

    @Test
    fun `la progression est bornee et nulle sans duree connue`() {
        assertThat(ReelScrub.progress(positionMs = 5_000, durationMs = 20_000)).isEqualTo(0.25f)
        assertThat(ReelScrub.progress(positionMs = 30_000, durationMs = 20_000)).isEqualTo(1f)
        assertThat(ReelScrub.progress(positionMs = 5_000, durationMs = -1)).isEqualTo(0f)
    }

    @Test
    fun `le menu d un reel d autrui propose ouvrir copier partager et signaler`() {
        assertThat(ReelMenu.actions(isOwn = false, hasText = true))
            .containsExactly(
                ReelMenu.Action.OPEN, ReelMenu.Action.COPY_TEXT, ReelMenu.Action.SHARE, ReelMenu.Action.REPORT,
            ).inOrder()
    }

    @Test
    fun `le menu de son propre reel propose epingler et supprimer, jamais signaler`() {
        assertThat(ReelMenu.actions(isOwn = true, hasText = true))
            .containsExactly(
                ReelMenu.Action.OPEN, ReelMenu.Action.COPY_TEXT, ReelMenu.Action.SHARE,
                ReelMenu.Action.PIN, ReelMenu.Action.DELETE,
            ).inOrder()
    }

    @Test
    fun `un reel qui se rend en video offre l export juste apres partager, un reel d images seules ne l offre pas`() {
        assertThat(ReelMenu.actions(isOwn = false, hasText = true, exportable = true))
            .containsExactly(
                ReelMenu.Action.OPEN, ReelMenu.Action.COPY_TEXT, ReelMenu.Action.SHARE, ReelMenu.Action.EXPORT, ReelMenu.Action.REPORT,
            ).inOrder()
        assertThat(ReelMenu.actions(isOwn = true, hasText = false, exportable = true))
            .containsExactly(
                ReelMenu.Action.OPEN, ReelMenu.Action.SHARE, ReelMenu.Action.EXPORT, ReelMenu.Action.PIN, ReelMenu.Action.DELETE,
            ).inOrder()
        assertThat(ReelMenu.actions(isOwn = false, hasText = true, exportable = false)).doesNotContain(ReelMenu.Action.EXPORT)
    }

    @Test
    fun `sans texte il n y a rien a copier`() {
        assertThat(ReelMenu.actions(isOwn = false, hasText = false)).doesNotContain(ReelMenu.Action.COPY_TEXT)
    }

    @Test
    fun `the moderation reads the views of a reel and narrows its visibility, never on its own`() {
        fun menu(own: Boolean, role: String?, visibility: String?) =
            ReelMenu.actions(isOwn = own, hasText = false, viewerRole = role, visibility = visibility)
        assertThat(menu(own = false, role = "MODERATOR", visibility = "PUBLIC").takeLast(3))
            .containsExactly(ReelMenu.Action.REPORT, ReelMenu.Action.VIEWS, ReelMenu.Action.CHANGE_VISIBILITY).inOrder()
        assertThat(menu(own = false, role = "ADMIN", visibility = "PRIVATE").last()).isEqualTo(ReelMenu.Action.VIEWS)
        listOf(menu(own = true, role = "BIGBOSS", visibility = "PUBLIC"), menu(own = false, role = "USER", visibility = "PUBLIC"))
            .forEach { assertThat(it).containsNoneOf(ReelMenu.Action.VIEWS, ReelMenu.Action.CHANGE_VISIBILITY) }
    }

    @Test
    fun `Modifier suit Epingler pour son propre reel quand l edition est possible`() {
        assertThat(ReelMenu.actions(isOwn = true, hasText = false, canEdit = true))
            .containsExactly(ReelMenu.Action.OPEN, ReelMenu.Action.SHARE, ReelMenu.Action.PIN, ReelMenu.Action.EDIT, ReelMenu.Action.DELETE).inOrder()
        assertThat(ReelMenu.actions(isOwn = false, hasText = false, canEdit = true)).doesNotContain(ReelMenu.Action.EDIT)
    }

    @Test
    fun `garder dans le Kernel suit l export et n existe que si le reel peut etre garde`() {
        val menu = ReelMenu.actions(isOwn = false, hasText = true, exportable = true, canKeepInKernel = true)
        assertThat(menu.indexOf(ReelMenu.Action.KEEP_IN_KERNEL)).isEqualTo(menu.indexOf(ReelMenu.Action.EXPORT) + 1)
        assertThat(ReelMenu.actions(isOwn = false, hasText = true, exportable = true)).doesNotContain(ReelMenu.Action.KEEP_IN_KERNEL)
    }

    @Test
    fun `autoriser la garde du rendu ne s offre que sur son propre reel, avant la suppression`() {
        val mine = ReelMenu.actions(isOwn = true, hasText = false, canAllowKeeping = true)
        assertThat(mine.takeLast(2)).containsExactly(ReelMenu.Action.ALLOW_KEEPING, ReelMenu.Action.DELETE).inOrder()
        assertThat(ReelMenu.actions(isOwn = true, hasText = false)).doesNotContain(ReelMenu.Action.ALLOW_KEEPING)
        assertThat(ReelMenu.actions(isOwn = false, hasText = false, canAllowKeeping = true)).doesNotContain(ReelMenu.Action.ALLOW_KEEPING)
    }
}
