package me.meeshy.app.feed

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.piece.MediaPieceAction
import me.meeshy.sdk.model.piece.MediaPieceActionLaw
import me.meeshy.sdk.model.piece.MediaPieceOffers
import org.junit.Test

class PostActionMenuTest {

    // Le post d'un AUTRE : tout sauf la suppression, et le signalement en dernier —
    // une action de moderation ne doit jamais preceder les actions ordinaires.
    @Test
    fun `someone else's post offers share, copy, repost, quote, bookmark then report`() {
        val actions = PostActionMenu.actions(PostActionContext(isOwn = false, isBookmarked = false))
        assertThat(actions).containsExactly(
            PostAction.Share,
            PostAction.CopyLink,
            PostAction.CopyText,
            PostAction.Repost,
            PostAction.Quote,
            PostAction.Bookmark,
            PostAction.Report,
        ).inOrder()
    }

    // Citer suit immediatement reposter, pour tout post — parite iOS (le menu de
    // partage offre repost ET quote, cf. PostDetailView.toggleDetailRepost).
    @Test
    fun `quote follows repost for any post`() {
        val actions = PostActionMenu.actions(PostActionContext(isOwn = true, isBookmarked = false))
        assertThat(actions.indexOf(PostAction.Quote))
            .isEqualTo(actions.indexOf(PostAction.Repost) + 1)
    }

    // Son PROPRE post : la suppression remplace le signalement (se signaler
    // soi-meme est sans objet), en derniere position — action destructrice.
    // L'epinglage (pin) — reservee au proprietaire, comme cote iOS — se glisse
    // juste avant, portee ordinaire (pas destructrice).
    @Test
    fun `your own post offers pin then delete instead of report, last`() {
        val actions = PostActionMenu.actions(PostActionContext(isOwn = true, isBookmarked = false))
        assertThat(actions).containsExactly(
            PostAction.Share,
            PostAction.CopyLink,
            PostAction.CopyText,
            PostAction.Repost,
            PostAction.Quote,
            PostAction.Bookmark,
            PostAction.Pin,
            PostAction.Delete,
        ).inOrder()
    }

    // L'etat enregistre bascule l'entree bookmark : jamais les deux a la fois.
    @Test
    fun `a bookmarked post offers unbookmark, never both`() {
        val actions = PostActionMenu.actions(PostActionContext(isOwn = false, isBookmarked = true))
        assertThat(actions).contains(PostAction.Unbookmark)
        assertThat(actions).doesNotContain(PostAction.Bookmark)
    }

    // Le pin est reserve au proprietaire — port fidele d'iOS, qui ne branche
    // `onPin` que sur `isOwnPost` (ProfileUserPostsList.swift/PostDetailViewModel.swift) ;
    // aucune UI iOS n'expose jamais un pin sur le post d'autrui.
    @Test
    fun `someone else's post never offers pin`() {
        val actions = PostActionMenu.actions(PostActionContext(isOwn = false, isBookmarked = false))
        assertThat(actions).doesNotContain(PostAction.Pin)
    }

    // iOS « Copier le texte » (FeedPostCard+Header) : offert pour tout post qui PORTE du texte —
    // copier du vide serait un controle inerte.
    @Test
    fun `copy text follows copy link when the post has text`() {
        val actions = PostActionMenu.actions(PostActionContext(isOwn = false, isBookmarked = false, hasText = true))
        assertThat(actions.indexOf(PostAction.CopyText)).isEqualTo(actions.indexOf(PostAction.CopyLink) + 1)
    }

    @Test
    fun `a post without text never offers copy text`() {
        val actions = PostActionMenu.actions(PostActionContext(isOwn = true, isBookmarked = false, hasText = false))
        assertThat(actions).doesNotContain(PostAction.CopyText)
    }

    // iOS `PostSaveMenuItems` : « Imager » suit l'enregistrement, et seulement sur une oeuvre composee (#14329).
    @Test
    fun `a composed work offers imager right after the bookmark entry`() {
        listOf(false, true).forEach { bookmarked ->
            val actions = PostActionMenu.actions(PostActionContext(isOwn = false, isBookmarked = bookmarked, imageable = true))
            val save = if (bookmarked) PostAction.Unbookmark else PostAction.Bookmark
            assertThat(actions.indexOf(PostAction.Imager)).isEqualTo(actions.indexOf(save) + 1)
        }
    }

    @Test
    fun `a post without a composed work never offers imager`() {
        val actions = PostActionMenu.actions(PostActionContext(isOwn = true, isBookmarked = false))
        assertThat(actions).doesNotContain(PostAction.Imager)
    }

    // #25206 — un geste sur un media est UN geste : la carte le tient de la table des medias, avec son rang et son mot.
    @Test
    fun `the media entries are the gestures of the media table, in its order`() {
        val everything = PostActionContext(isOwn = false, isBookmarked = false, hasSaveableMedia = true, canKeepInKernel = true, imageable = true)
        val gestures = PostActionMenu.actions(everything).mapNotNull { it.media }

        assertThat(gestures).containsExactly(MediaPieceAction.SAVE, MediaPieceAction.KEEP_IN_KERNEL, MediaPieceAction.IMAGER).inOrder()
        assertThat(gestures).isEqualTo(MediaPieceActionLaw.overflow(MediaPieceOffers(save = true, keepInKernel = true, imager = true)))
        assertThat(PostActionMenu.actions(everything.copy(canKeepInKernel = false)).mapNotNull { it.media })
            .doesNotContain(MediaPieceAction.KEEP_IN_KERNEL)
    }
}
