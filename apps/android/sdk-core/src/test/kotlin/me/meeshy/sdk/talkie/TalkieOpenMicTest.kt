package me.meeshy.sdk.talkie

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import org.junit.Test

/** #20583 — le lecteur des voix reçues sait quand mon micro talkie est ouvert. */
class TalkieOpenMicTest {

    private class Capture(private val opens: Boolean = true, private val seen: () -> Boolean = { false }) : TalkieCapturing {
        var openWhenStarting = false
        override suspend fun start(onFrame: (data: ByteArray, durationMs: Double) -> Unit): Boolean {
            openWhenStarting = seen()
            return opens
        }
        override suspend fun stop() = Unit
    }

    private class Broken : TalkieCapturing {
        override suspend fun start(onFrame: (data: ByteArray, durationMs: Double) -> Unit): Boolean = error("micro perdu")
        override suspend fun stop(): Unit = error("arret perdu")
    }

    @Test
    fun `le micro est dit ouvert avant sa premiere trame, puis ferme a l'arret`() = runTest {
        val mic = TalkieOpenMic()
        val capture = Capture(seen = { mic.open.value })
        val marked = mic.marking(capture)

        assertThat(marked.start { _, _ -> }).isTrue()
        assertThat(capture.openWhenStarting).isTrue()
        assertThat(mic.open.value).isTrue()

        marked.stop()
        assertThat(mic.open.value).isFalse()
    }

    @Test
    fun `un micro refuse ne reste jamais dit ouvert`() = runTest {
        val mic = TalkieOpenMic()
        assertThat(mic.marking(Capture(opens = false)).start { _, _ -> }).isFalse()
        assertThat(mic.open.value).isFalse()
    }

    @Test
    fun `un micro qui casse a l'ouverture ou a l'arret ne laisse pas la voix recue muette`() = runTest {
        val mic = TalkieOpenMic()
        runCatching { mic.marking(Broken()).start { _, _ -> } }
        assertThat(mic.open.value).isFalse()
        runCatching { mic.marking(Broken()).stop() }
        assertThat(mic.open.value).isFalse()
    }
}
