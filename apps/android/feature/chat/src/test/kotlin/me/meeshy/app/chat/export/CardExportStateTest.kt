package me.meeshy.app.chat.export

import android.graphics.Bitmap
import android.os.Looper
import com.google.common.truth.Truth.assertThat
import java.io.File
import java.text.DateFormat
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.currentTime
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.imagine.CardClipLength
import me.meeshy.sdk.model.imagine.CardClipWindow
import me.meeshy.sdk.model.imagine.CardFraming
import me.meeshy.sdk.model.imagine.CardFramingMove
import me.meeshy.sdk.model.imagine.CardMediaArrangement
import me.meeshy.sdk.model.imagine.ImagerFacet
import me.meeshy.sdk.model.imagine.ImagerPart
import org.junit.After
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** #25967 — l'atelier peint d'abord ce qu'il a, n'attend que ce qu'il doit, et chaque geste mène au réglage qu'il vise. */
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class CardExportStateTest {

    /** Même raison que [CardThumbnailPicturesTest] (#15815). */
    @After
    fun settleMainLooper() {
        shadowOf(Looper.getMainLooper()).idle()
    }

    private class MemoryStore : CardPreferenceStore {
        private val values = mutableMapOf<String, String>()
        override fun string(key: String): String? = values[key]
        override fun putString(key: String, value: String) { values[key] = value }
    }

    private fun photo(id: String) = CardMedia(id, CardMediaKind.IMAGE, "https://cdn.test/$id.jpg", aspect = 1.0)
    private val pixels: Bitmap get() = Bitmap.createBitmap(4, 4, Bitmap.Config.ARGB_8888)

    private fun state(text: String = "Bonjour", media: List<CardMedia> = emptyList(), sound: CardSound? = null) = CardExportState(
        ComposedCardSource("m1", CardSubject(quoted = null, reply = CardPart(author = "Awa", text = text), sentAtMillis = 0L, media = media, sound = sound), sealed = false),
        CardViewer("me", "Moi", "moi"), conversationTitle = null, store = MemoryStore(),
        dateFormat = DateFormat.getDateInstance(), timeFormat = DateFormat.getTimeInstance(), initialFormat = CardFormat.initial,
    )

    private fun CardExportState.card() = cardOf(checkNotNull(subject))
    private fun CardExportState.shown() = facetShown(factsOf(card()))

    private suspend fun CardExportState.load(held: Map<String, Bitmap> = emptyMap(), arriving: Map<String, Bitmap> = emptyMap()) =
        loadPictures(checkNotNull(subject).pictured, inMemory = { held }, each = { wanted, onPicture ->
            wanted.forEach { media -> arriving[media.id]?.let { onPicture(media.id, it) } }
        })

    @Test
    fun `the first painting may leave before any picture arrives`() = runTest {
        val state = state(media = listOf(photo("p1")))
        assertThat(state.seeded).isFalse()

        state.loadPictures(checkNotNull(state.subject).pictured, inMemory = { emptyMap() }, each = { _, _ ->
            assertThat(state.seeded).isTrue()
            state.renderPreview()
            assertThat(state.rendered).isNotNull()
            assertThat(state.ready).isFalse()
        })

        assertThat(state.ready).isTrue()
    }

    @Test
    fun `a picture held in memory is not asked for again`() = runTest {
        val state = state(media = listOf(photo("p1"), photo("p2")))
        val asked = mutableListOf<String>()

        state.loadPictures(checkNotNull(state.subject).pictured, inMemory = { mapOf("p1" to pixels) }, each = { wanted, _ -> asked += wanted.map { it.id } })

        assertThat(asked).containsExactly("p2")
        assertThat(state.pictures.keys).containsExactly("p1")
    }

    private suspend fun TestScope.waitedBefore(state: CardExportState): Long {
        state.load()
        state.renderPreview()
        val from = currentTime
        assertThat(state.awaitSendable()).isTrue()
        return currentTime - from
    }

    @Test
    fun `an export waits two seconds for the preview of an address, no more`() = runTest {
        assertThat(waitedBefore(state("À lire https://exemple.test/article"))).isEqualTo(2_000L)
    }

    @Test
    fun `an export without an address, or whose address answered, leaves at once`() = runTest {
        assertThat(waitedBefore(state("Bonjour"))).isEqualTo(0L)
        assertThat(waitedBefore(state("À lire https://exemple.test/article").apply { answerLink(null, null) })).isEqualTo(0L)
    }

    @Test
    fun `the text of a preview does not end the wait for its image`() = runTest {
        val state = state("À lire https://exemple.test/article")
        state.answerLink(CardLinkPreview("Titre", null, null), picture = null, settled = false)
        assertThat(waitedBefore(state)).isEqualTo(2_000L)
    }

    @Test
    fun `touching a part of the card opens the facet that rules it`() {
        val state = state(media = listOf(photo("p1"), photo("p2")))

        state.pick(CardPartId.REPLY, state.card())
        assertThat(state.shown()).isEqualTo(ImagerFacet.TYPEFACE)
        assertThat(state.focus).isEqualTo(CardPartId.REPLY)

        state.open(ImagerFacet.PALETTE)
        assertThat(state.shown()).isEqualTo(ImagerFacet.PALETTE)
        assertThat(state.focus).isNull()
    }

    @Test
    fun `the last part of the body stays`() {
        val state = state("Bonjour", media = listOf(photo("p1")))

        state.togglePart(state.card(), ImagerPart.MEDIA)
        assertThat(state.card().visible).containsExactly(ImagerPart.TEXT)
        state.togglePart(state.card(), ImagerPart.TEXT)
        assertThat(state.card().visible).containsExactly(ImagerPart.TEXT)
    }

    @Test
    fun `tapping a visual withdraws it from a mosaic and shows it alone in single`() {
        val state = state(media = listOf(photo("p1"), photo("p2")))
        state.format = state.format.copy(mediaArrangement = CardMediaArrangement.MOSAIC)

        state.tapVisual(state.card(), "p1")
        assertThat(state.card().visuals.filter { it.kept }.map { it.media.id }).containsExactly("p2")
        state.tapVisual(state.card(), "p1")

        state.format = state.format.copy(mediaArrangement = CardMediaArrangement.SINGLE)
        state.tapVisual(state.card(), "p2")
        assertThat(state.card().featured).isEqualTo("p2")
    }

    @Test
    fun `a framing repaints the card in place and reaches the thumbnails`() = runTest {
        val state = state(media = listOf(photo("p1")))
        state.load(held = mapOf("p1" to Bitmap.createBitmap(400, 200, Bitmap.Config.ARGB_8888)))
        state.renderPreview()
        val before = state.thumbContext(state.neutralModel)

        state.reframe("p1") { _, _, _ -> CardFramingMove(CardFraming(zoom = 2.0, focusX = 0.5, focusY = 0.5), hitEdge = false) }

        assertThat(state.livesFraming).isTrue()
        assertThat(state.ready).isFalse()
        assertThat(state.thumbContext(state.neutralModel)).isNotEqualTo(before)
        state.renderPreview()
        assertThat(state.livesFraming).isFalse()
        assertThat(state.ready).isTrue()
    }

    @Test
    fun `choosing another backdrop recentres it and an unreadable one leaves the card as it was`() {
        val state = state()
        val media = CardMedia(CardBackdrop.MEDIA_ID, CardMediaKind.IMAGE, "content://photo/1")
        state.dressBackdrop(media, pixels)
        state.choices = state.choices.framed(CardBackdrop.MEDIA_ID, CardFraming(zoom = 2.0, focusX = 0.5, focusY = 0.5))

        state.dressBackdrop(media.copy(url = "content://photo/2"), picture = null)
        assertThat(state.backdropFailed).isTrue()
        assertThat(state.backdrop?.media?.url).isEqualTo("content://photo/1")

        state.dressBackdrop(media.copy(url = "content://photo/2"), pixels)
        assertThat(state.backdropFailed).isFalse()
        assertThat(state.choices.framingOf(CardBackdrop.MEDIA_ID)).isEqualTo(CardFraming.CENTERED)

        state.removeBackdrop()
        assertThat(state.painted).isEmpty()
    }

    private val film = CardMedia("v1", CardMediaKind.VIDEO, "https://cdn.test/v1.mp4", aspect = 1.0, durationSeconds = 40.0)
    private val voice = CardSound("a1", "https://cdn.test/a1.m4a", durationSeconds = 90.0)
    private val local = CardLocalMedia(File("/tmp/a1.m4a"), seconds = 60.0)

    @Test
    fun `asking for a moving output opens its excerpt, all of it to begin with`() {
        val state = state(media = listOf(film))
        state.chooseOutput(CardOutputKind.VIDEO, state.card())

        assertThat(state.shown()).isEqualTo(ImagerFacet.CLIP)
        assertThat(state.movingOf(state.card()).excerpt?.length).isEqualTo(CardClipLength.ALL)

        state.chooseOutput(CardOutputKind.GIF, state.card())
        assertThat(state.movingOf(state.card()).excerpt?.window).isEqualTo(CardClipWindow(0.0, 6.0))
    }

    @Test
    fun `each output keeps the excerpt chosen for it`() {
        val state = state(sound = voice)
        state.chooseOutput(CardOutputKind.VIDEO, state.card())
        val moving = state.movingOf(state.card())
        state.motion.choose(moving, CardClipChoice(length = CardClipLength.S15))

        state.chooseOutput(CardOutputKind.IMAGE, state.card())
        assertThat(state.movingOf(state.card()).animates).isFalse()
        state.chooseOutput(CardOutputKind.VIDEO, state.card())
        assertThat(state.movingOf(state.card()).excerpt?.window).isEqualTo(CardClipWindow(0.0, 15.0))
    }

    @Test
    fun `an output the card no longer offers falls back to the image`() {
        val state = state(media = listOf(film, photo("p1")))
        state.chooseOutput(CardOutputKind.GIF, state.card())
        state.tapVisual(state.card(), "v1")
        assertThat(state.movingOf(state.card()).output).isEqualTo(CardOutputKind.IMAGE)
    }

    @Test
    fun `a moving card leaves once its file has arrived, and the file says how long it lasts`() = runTest {
        val state = state(sound = voice)
        state.load()
        state.chooseOutput(CardOutputKind.VIDEO, state.card())
        state.renderPreview()
        assertThat(state.ready).isFalse()

        state.motion.hold(checkNotNull(voice.url), local)
        state.renderPreview()
        assertThat(state.ready).isTrue()

        val asked = mutableListOf<CardClipWindow>()
        val job = checkNotNull(state.motionJob { media, window -> asked += window; media.file })
        assertThat(asked).containsExactly(CardClipWindow(0.0, 60.0))
        assertThat(job.plan.duration).isEqualTo(60.0)
        assertThat(job.input.clip).isEqualTo(CardClipWindow(0.0, 60.0))
        assertThat(job.audio).isEqualTo(local.file)
    }

    @Test
    fun `a sound over a chosen video plays its excerpt while the backdrop loops`() = runTest {
        val state = state(sound = voice)
        state.dressBackdrop(CardMedia(CardBackdrop.MEDIA_ID, CardMediaKind.VIDEO, "content://film/1"), pixels)
        state.chooseOutput(CardOutputKind.VIDEO, state.card())
        assertThat(state.shown()).isEqualTo(ImagerFacet.CLIP)
        assertThat(state.movingOf(state.card()).needed.map { it.id }).containsExactly("a1", CardBackdrop.MEDIA_ID)

        state.motion.hold(checkNotNull(voice.url), local)
        state.motion.hold("content://film/1", CardLocalMedia(File("/tmp/film.mp4"), seconds = 4.0))
        val job = checkNotNull(state.motionJob { media, _ -> media.file })
        assertThat(job.plan.duration).isEqualTo(60.0)
        assertThat(job.video).isNull()
        assertThat(job.backdrop?.id).isEqualTo(CardBackdrop.MEDIA_ID)
        assertThat(job.audio).isEqualTo(local.file)
    }

    @Test
    fun `a file that cannot be read makes no video, and a silent film makes one without sound`() = runTest {
        val sounded = state(sound = voice)
        sounded.chooseOutput(CardOutputKind.VIDEO, sounded.card())
        sounded.motion.hold(checkNotNull(voice.url), null)
        assertThat(sounded.motionJob { media, _ -> media.file }).isNull()

        val filmed = state(media = listOf(film))
        filmed.chooseOutput(CardOutputKind.VIDEO, filmed.card())
        filmed.motion.hold(film.url, local)
        val job = checkNotNull(filmed.motionJob { _, _ -> null })
        assertThat(job.video?.id).isEqualTo("v1")
        assertThat(job.audio).isNull()
    }
}
