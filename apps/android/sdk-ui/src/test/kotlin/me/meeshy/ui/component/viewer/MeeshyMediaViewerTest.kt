package me.meeshy.ui.component.viewer

import me.meeshy.ui.component.kernel.LocalKernelKeep
import androidx.compose.runtime.CompositionLocalProvider
import me.meeshy.core.kernel.keep.KernelKeeping
import me.meeshy.core.kernel.keep.KernelKeepRequest
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.MutableStateFlow
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.GalleryAttribution
import me.meeshy.sdk.model.GalleryPage
import me.meeshy.sdk.model.GalleryPageKind
import me.meeshy.sdk.model.KernelLinkMark
import me.meeshy.sdk.model.SocialMediaGallery
import me.meeshy.ui.component.video.VIDEO_SCRUB_TRACK_TAG
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class MeeshyMediaViewerTest {

    @get:Rule
    val compose = createComposeRule()

    private fun page(id: String, kind: GalleryPageKind, caption: String? = null, author: String = "Ana", postMediaId: String? = id) =
        GalleryPage(
            id = id, kind = kind, url = "https://m/$id", thumbnailUrl = "https://m/$id-t", caption = caption, alt = null,
            attribution = GalleryAttribution(name = author, avatarUrl = null, createdAtIso = null),
            postMediaId = postMediaId,
        )

    private val gallery = SocialMediaGallery(
        listOf(
            page("a", GalleryPageKind.IMAGE),
            page("scene:p#0", GalleryPageKind.SCENE, caption = "Ouverture", postMediaId = "a"),
            page("m", GalleryPageKind.VIDEO, author = "Bob", postMediaId = null),
        ),
    )

    @Test
    fun `la pellicule liste toutes les pages et souligne la page active`() {
        compose.setContent {
            MeeshyTheme { MediaFilmstrip(pages = gallery.pages, current = 1, accent = MeeshyPalette.White, onSelect = {}) }
        }
        compose.onNodeWithContentDescription("Media 2 of 3").assertIsSelected()
        compose.onNodeWithContentDescription("Media 1 of 3").assertIsNotSelected()
        compose.onNodeWithContentDescription("Media 3 of 3").assertIsNotSelected()
    }

    @Test
    fun `une page scene monte l'emplacement branchable avec sa legende et son auteur`() {
        compose.setContent {
            MeeshyTheme {
                MediaViewerContent(
                    gallery = gallery,
                    initialIndex = 1,
                    accent = MeeshyPalette.White,
                    onDismiss = {},
                    scenePage = { _, _ -> Box(Modifier.fillMaxSize().testTag("scene-slot")) },
                )
            }
        }
        compose.onNodeWithTag("scene-slot").assertIsDisplayed()
        compose.onNodeWithText("Ouverture").assertIsDisplayed()
        compose.onNodeWithText("Ana", substring = true).assertIsDisplayed()
    }

    @Test
    fun `le bouton commenter ce media emet la page seulement quand elle se cite`() {
        val emitted = mutableListOf<String?>()
        compose.setContent {
            MeeshyTheme {
                MediaViewerContent(
                    gallery = gallery,
                    initialIndex = 0,
                    accent = MeeshyPalette.White,
                    onDismiss = {},
                    canCommentMedia = { it.postMediaId != null },
                    onCommentMedia = { emitted += it.postMediaId },
                )
            }
        }
        compose.onNodeWithContentDescription("Reply").performClick()
        assertThat(emitted).containsExactly("a")
    }

    @Test
    fun `sans receveur, aucun bouton commenter`() {
        compose.setContent {
            MeeshyTheme { MediaViewerContent(gallery = gallery, initialIndex = 0, accent = MeeshyPalette.White, onDismiss = {}) }
        }
        compose.onNodeWithContentDescription("Reply").assertDoesNotExist()
    }

    @Test
    fun `une page video porte sa piste, son bouton de son et un bouton central qui met en pause`() {
        compose.setContent {
            MeeshyTheme { MediaViewerContent(gallery = gallery, initialIndex = 2, accent = MeeshyPalette.White, onDismiss = {}) }
        }
        compose.waitForIdle()

        compose.onNodeWithTag(VIDEO_SCRUB_TRACK_TAG).assertExists()
        compose.onNodeWithContentDescription("Mute the video").assertExists()
        compose.onNodeWithContentDescription("Pause").performSemanticsAction(SemanticsActions.OnClick)
        compose.waitForIdle()
        compose.onNodeWithContentDescription("Play").assertExists()
    }

    @Test
    fun `une page image ne porte ni piste ni bouton de son`() {
        compose.setContent {
            MeeshyTheme { MediaViewerContent(gallery = gallery, initialIndex = 0, accent = MeeshyPalette.White, onDismiss = {}) }
        }
        compose.onNodeWithTag(VIDEO_SCRUB_TRACK_TAG).assertDoesNotExist()
        compose.onNodeWithContentDescription("Mute the video").assertDoesNotExist()
    }

    private class RecordingKeep(available: Boolean = true) : KernelKeeping {
        override val isAvailable: StateFlow<Boolean> = MutableStateFlow(available).asStateFlow()
        override val isPreparing: StateFlow<Boolean> = MutableStateFlow(false).asStateFlow()
        override val servesKept: StateFlow<Boolean> = MutableStateFlow(available).asStateFlow()
        val marked = mutableListOf<KernelLinkMark>()
        override fun keep(requests: List<KernelKeepRequest>) = error("une publication ne se copie jamais")
        override fun keep(mark: KernelLinkMark) { marked += mark }
    }

    @Test
    fun `le menu garde le lien de la publication dans le Kernel puis ferme`() {
        val keeping = RecordingKeep()
        val post = KernelLinkMark.publication("p", "POST", "Ana", null)!!
        var closed = 0
        compose.setContent {
            MeeshyTheme {
                CompositionLocalProvider(LocalKernelKeep provides keeping) {
                    MediaViewerContent(
                        gallery = gallery, initialIndex = 0, accent = MeeshyPalette.White, onDismiss = { closed++ },
                        kernelMark = { page -> post.takeIf { page.postMediaId != null } },
                    )
                }
            }
        }
        compose.onNodeWithContentDescription("More").performClick()
        compose.onNodeWithText("Add to Kernel").performClick()
        compose.waitForIdle()
        assertThat(keeping.marked).containsExactly(post)
        assertThat(closed).isEqualTo(1)
    }

    @Test
    fun `une page sans lien de publication n offre pas le Kernel`() {
        compose.setContent {
            MeeshyTheme {
                CompositionLocalProvider(LocalKernelKeep provides RecordingKeep()) {
                    MediaViewerContent(gallery = gallery, initialIndex = 0, accent = MeeshyPalette.White, onDismiss = {})
                }
            }
        }
        compose.onNodeWithContentDescription("More").performClick()
        compose.onNodeWithText("Add to Kernel").assertDoesNotExist()
    }
}
