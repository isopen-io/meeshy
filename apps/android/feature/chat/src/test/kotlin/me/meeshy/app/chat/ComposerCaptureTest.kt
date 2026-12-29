package me.meeshy.app.chat

import android.net.Uri
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.joinAll
import kotlinx.coroutines.runBlocking
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/** Entre la prise et la retouche (#26812) : l'attente se voit, un média illisible se dit, renoncer ne laisse rien. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ComposerCaptureTest {
    @get:Rule val folder = TemporaryFolder()

    private val picked = mutableListOf<String>()
    private val staged = mutableListOf<Uri>()
    private val tray: suspend (List<Uri>) -> Unit = { staged += it }
    private var unreadable = 0
    private val job = Job()

    private val decoded = CompletableDeferred<ChatRetouchPending?>()

    private fun capture(toTray: Boolean) = ComposerCapture(
        context = RuntimeEnvironment.getApplication(),
        scope = CoroutineScope(Dispatchers.Unconfined + job),
        stage = { tray.takeIf { toTray } },
        pick = { _, name, _ -> picked += name },
        sayUnreadable = { unreadable++ },
        decode = { decoded.await() },
    )

    private fun settle() = runBlocking { job.children.toList().joinAll() }

    private val gone = Uri.parse("file:///nowhere/photo.jpg")

    @Test
    fun `a capture nobody can read is said, and no retouch opens`() = runBlocking {
        val capture = capture(toTray = false)

        capture.receive(gone, isVideo = false)

        assertThat(unreadable).isEqualTo(1)
        assertThat(picked).isEmpty()
        assertThat(capture.photo).isNull()
        assertThat(capture.opening).isFalse()
    }

    @Test
    fun `with a tray, an unreadable capture goes there and the tray names the failure`() = runBlocking {
        capture(toTray = true).receive(gone, isVideo = false)

        assertThat(staged).containsExactly(gone)
        assertThat(unreadable).isEqualTo(0)
    }

    @Test
    fun `among several media, the unreadable one is said and the others arrive`() {
        val photo = folder.newFile("photo.jpg").apply { writeBytes(byteArrayOf(1, 2, 3)) }

        capture(toTray = false).join(listOf(gone, Uri.fromFile(photo)))
        settle()

        assertThat(unreadable).isEqualTo(1)
        assertThat(picked).containsExactly("photo.jpg")
    }

    @Test
    fun `editing shows the wait at once, then sends as is what does not decode`() {
        val capture = capture(toTray = false)
        val copy = folder.newFile("copy.heic").apply { writeBytes(ByteArray(64)) }

        capture.edit(PickedAttachment(file = copy, fileName = "copy.heic", mimeType = "image/heic"))
        assertThat(capture.opening).isTrue()
        decoded.complete(null)
        settle()

        assertThat(capture.opening).isFalse()
        assertThat(picked).containsExactly("copy.heic")
        assertThat(copy.exists()).isTrue()
    }

    @Test
    fun `giving up while the photo is being prepared opens nothing and keeps no copy`() {
        val capture = capture(toTray = false)
        val copy = folder.newFile("copy.jpg").apply { writeBytes(ByteArray(64)) }

        capture.edit(PickedAttachment(file = copy, fileName = "copy.jpg", mimeType = "image/jpeg"))
        capture.cancelOpening()
        assertThat(capture.opening).isFalse()
        decoded.complete(null)
        settle()

        assertThat(capture.photo).isNull()
        assertThat(picked).isEmpty()
        assertThat(copy.exists()).isFalse()
    }
}
