package me.meeshy.app.chat.appearance

import android.graphics.Bitmap
import android.graphics.drawable.BitmapDrawable
import android.view.View
import android.view.ViewGroup
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.unit.dp
import androidx.media3.common.Player
import coil.Coil
import coil.ImageLoader
import coil.decode.DataSource
import coil.intercept.Interceptor
import coil.network.HttpException
import coil.request.ErrorResult
import coil.request.ImageResult
import coil.request.SuccessResult
import com.google.common.truth.Truth.assertThat
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.flowOf
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import me.meeshy.sdk.mediahub.BackgroundPhotoSource
import me.meeshy.sdk.model.appearance.AppearanceCatalog
import me.meeshy.sdk.model.appearance.ConversationAppearance
import me.meeshy.sdk.model.appearance.ConversationBackground
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.lottie.BundledPackFileReader
import me.meeshy.ui.component.lottie.LottieLayerSource
import me.meeshy.ui.component.lottie.LottiePlaybackModeKey
import me.meeshy.ui.component.lottie.ProvideLottieLayerSource
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * #26356 — la photo ou la vidéo peinte sous le fil : un seul lecteur, muet, monté quand le film est sur l'appareil ; son
 * image fixe sinon ; le fond du type quand la pièce n'est plus là, jamais pour une vignette absente. Le type `direct` prend
 * ici un fond ANIMÉ du catalogue : sa couche se reconnaît sans lire un pixel.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34])
class ConversationFileBackgroundLayerTest {

    @get:Rule
    val rule = createAndroidComposeRule<ComponentActivity>()

    private val assets = repositoryFile("sdk-core/src/main/assets")
    private val catalog = AppearanceCatalog.decode(
        JsonObject(
            (Json.parseToJsonElement(File(assets, "appearance-catalog.json").readText()) as JsonObject) +
                ("conversationDefaults" to Json.parseToJsonElement("""{"pack":"animes","byType":{"direct":"bulles-legeres"}}""")),
        ).toString(),
    )
    private val lottie = LottieLayerSource(
        reader = BundledPackFileReader(dispatcher = Dispatchers.Unconfined) { path -> File(assets, path).inputStream() },
        dispatcher = Dispatchers.Unconfined,
    )

    @After
    fun resetImages() = Coil.reset()

    /** Ce que la passerelle répond à une image demandée : l'image, ou un 404 pour une adresse [refused]. */
    private class Answers(private vararg val refused: String) : Interceptor {
        val asked = CopyOnWriteArrayList<String>()

        override suspend fun intercept(chain: Interceptor.Chain): ImageResult {
            val address = chain.request.data.toString()
            asked += address
            if (address !in refused) {
                val picture = BitmapDrawable(chain.request.context.resources, Bitmap.createBitmap(4, 4, Bitmap.Config.ARGB_8888))
                return SuccessResult(picture, chain.request, DataSource.NETWORK)
            }
            val refusal = Response.Builder().request(Request.Builder().url(address).build())
                .protocol(Protocol.HTTP_1_1).code(404).message("Not Found").build()
            return ErrorResult(null, chain.request, HttpException(refusal))
        }
    }

    private class Films(private val film: BackgroundFilm?, private val gone: Boolean = false, saver: Boolean = false) : BackgroundFilms {
        override val dataSaver: Flow<Boolean> = MutableStateFlow(saver)
        override fun film(attachmentId: String, source: BackgroundPhotoSource): Flow<BackgroundFilm> = film?.let(::flowOf) ?: emptyFlow()
        override suspend fun isGone(attachmentId: String): Boolean = gone
    }

    private fun show(
        background: ConversationBackground,
        answers: Answers = Answers(),
        films: BackgroundFilms? = null,
        reduceMotion: Boolean = false,
        source: BackgroundPhotoSource = BackgroundPhotoSource(null, ROUTE, authenticated = true, identityUrl = ROUTE),
    ) {
        Coil.setImageLoader(ImageLoader.Builder(rule.activity).components { add(answers) }.build())
        val host = ConversationAppearanceHost(
            "#6366F1", ConversationAppearance(background = background), catalog, { source }, { emptyMap() }, false,
            conversationType = "direct",
            films = films,
        )
        rule.setContent {
            CompositionLocalProvider(LocalReduceMotion provides reduceMotion) {
                ProvideLottieLayerSource(lottie) { Box(Modifier.size(120.dp, 200.dp)) { ConversationBackgroundLayer(host) } }
            }
        }
        rule.waitForIdle()
    }

    private fun waitFor(condition: () -> Boolean) = rule.waitUntil(10_000) { rule.waitForIdle(); condition() }

    private fun paintsTypeBackground(): Boolean =
        rule.onAllNodes(SemanticsMatcher.keyIsDefined(LottiePlaybackModeKey), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()

    /** Les lecteurs montés dans la fenêtre ; la vue de Media3 n'est pas une dépendance de compilation de ce module. */
    private fun players(): List<Player> = views(rule.activity.window.decorView)
        .filter { it.javaClass.simpleName == "PlayerView" }
        .mapNotNull { it.javaClass.getMethod("getPlayer").invoke(it) as Player? }
        .toList()

    private fun onlyPlayer(): Player {
        waitFor { players().size == 1 }
        return players().single()
    }

    private fun views(view: View): Sequence<View> = sequenceOf(view) +
        ((view as? ViewGroup)?.let { group -> (0 until group.childCount).asSequence().flatMap { views(group.getChildAt(it)) } } ?: emptySequence())

    @Test
    fun `une video arrivee sur l appareil se lit en muet, dans un seul lecteur`() {
        show(VIDEO, films = Films(BackgroundFilm.Ready(ROUTE)))

        val player = onlyPlayer()
        waitFor { player.playWhenReady }
        assertThat(player.volume).isEqualTo(0f)
        assertThat(player.repeatMode).isEqualTo(Player.REPEAT_MODE_ONE)
    }

    @Test
    fun `sous Reduire les animations la video reste sur une image`() {
        show(VIDEO, films = Films(BackgroundFilm.Ready(ROUTE)), reduceMotion = true)

        val player = onlyPlayer()
        rule.waitForIdle()
        assertThat(player.playWhenReady).isFalse()
    }

    @Test
    fun `en economie de donnees la video reste sur une image`() {
        show(VIDEO, films = Films(BackgroundFilm.Ready(ROUTE), saver = true))

        val player = onlyPlayer()
        rule.waitForIdle()
        assertThat(player.playWhenReady).isFalse()
    }

    @Test
    fun `tant que le film n est pas la, la vignette de la piece tient la place`() {
        val answers = Answers()
        show(VIDEO, answers, Films(film = null))

        waitFor { answers.asked.isNotEmpty() }
        assertThat(answers.asked).containsExactly("$ROUTE/thumbnail")
        assertThat(players()).isEmpty()
        assertThat(paintsTypeBackground()).isFalse()
    }

    @Test
    fun `sans source de film, l apercu des reglages ne monte aucun lecteur`() {
        show(VIDEO, films = null)

        assertThat(players()).isEmpty()
        assertThat(paintsTypeBackground()).isFalse()
    }

    @Test
    fun `une video dont la piece n est plus la rend le fond du type`() {
        show(VIDEO, films = Films(BackgroundFilm.Gone), reduceMotion = true)

        waitFor { paintsTypeBackground() }
        assertThat(players()).isEmpty()
    }

    @Test
    fun `une vignette absente ne dit pas que la piece a disparu`() {
        val answers = Answers("$ROUTE/thumbnail")
        show(VIDEO, answers, Films(film = null, gone = false), reduceMotion = true)

        waitFor { answers.asked.isNotEmpty() }
        rule.waitForIdle()
        assertThat(paintsTypeBackground()).isFalse()
    }

    @Test
    fun `une vignette absente d une piece disparue rend le fond du type`() {
        show(VIDEO, Answers("$ROUTE/thumbnail"), Films(film = null, gone = true), reduceMotion = true)

        waitFor { paintsTypeBackground() }
    }

    @Test
    fun `une photo dont l adresse a echu se redemande une fois par la route de sa piece`() {
        val answers = Answers(KNOWN)
        show(PHOTO, answers, reduceMotion = true, source = BackgroundPhotoSource(null, KNOWN, identityUrl = ROUTE))

        waitFor { answers.asked.size == 2 }
        rule.waitForIdle()
        assertThat(answers.asked).containsExactly(KNOWN, ROUTE).inOrder()
        assertThat(paintsTypeBackground()).isFalse()
    }

    @Test
    fun `une photo refusee par la route de sa piece rend le fond du type`() {
        val answers = Answers(KNOWN, ROUTE)
        show(PHOTO, answers, reduceMotion = true, source = BackgroundPhotoSource(null, KNOWN, identityUrl = ROUTE))

        waitFor { paintsTypeBackground() }
        assertThat(answers.asked).containsExactly(KNOWN, ROUTE).inOrder()
    }

    private companion object {
        const val ROUTE = "https://gate.example/api/v1/attachments/v1"
        const val KNOWN = "https://gate.example/api/v1/attachments/signed/abc"
        val VIDEO = ConversationBackground.Video("v1", 0.2, 0)
        val PHOTO = ConversationBackground.Photo("v1", 0.2, 0)

        fun repositoryFile(relative: String): File {
            val candidates = generateSequence(File(".").absoluteFile) { it.parentFile }.take(8).flatMap {
                sequenceOf(File(it, relative), File(it, "apps/android/$relative"))
            }
            return checkNotNull(candidates.firstOrNull { it.exists() }) { "$relative introuvable depuis ${File(".").absolutePath}" }
        }
    }
}
