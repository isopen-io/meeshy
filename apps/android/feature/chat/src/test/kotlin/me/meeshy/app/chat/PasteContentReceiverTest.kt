package me.meeshy.app.chat

import android.content.ClipData
import android.net.Uri
import android.view.View
import androidx.core.view.ContentInfoCompat
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Un média collé part au plateau à son adresse, avant toute copie (#26812) ; le refus d'un média trop lourd est celui du plateau. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class PasteContentReceiverTest {
    private val context = ApplicationProvider.getApplicationContext<android.content.Context>()
    private val picked = mutableListOf<Pair<List<Uri>, String?>>()
    private var pastedTexts = 0
    private val receiver = PasteContentReceiver(onPickUris = { uris, mime -> picked += uris to mime }, onPastedText = { pastedTexts++ })

    private fun paste(clip: ClipData) = ContentInfoCompat.Builder(clip, ContentInfoCompat.SOURCE_CLIPBOARD).build()
        .let { it to receiver.onReceiveContent(View(context), it) }

    @Test
    fun `une image reçue devient une pièce sur-le-champ et le champ n'est pas touché`() {
        val gif = Uri.parse("content://keyboard/1")

        val (_, rest) = paste(ClipData("gif", arrayOf("image/gif"), ClipData.Item(gif)))

        assertThat(rest).isNull()
        assertThat(picked).containsExactly(listOf(gif) to "image/gif")
        assertThat(pastedTexts).isEqualTo(0)
    }

    @Test
    fun `plusieurs médias collés partent ensemble, dans l'ordre`() {
        val first = Uri.parse("content://photos/1")
        val second = Uri.parse("content://photos/2")

        paste(ClipData("photos", arrayOf("image/jpeg"), ClipData.Item(first)).apply { addItem(ClipData.Item(second)) })

        assertThat(picked.single().first).containsExactly(first, second).inOrder()
    }

    @Test
    fun `le texte brut est rendu au champ`() {
        val (payload, rest) = paste(ClipData.newPlainText("t", "bonjour"))

        assertThat(rest).isSameInstanceAs(payload)
        assertThat(picked).isEmpty()
        assertThat(pastedTexts).isEqualTo(1)
    }
}
