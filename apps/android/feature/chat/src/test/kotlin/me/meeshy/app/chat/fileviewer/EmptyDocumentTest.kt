package me.meeshy.app.chat.fileviewer

import android.content.ContentResolver
import android.content.Context
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.provider.DocumentsContract
import io.mockk.every
import io.mockk.mockk
import io.mockk.mockkStatic
import io.mockk.unmockkStatic
import io.mockk.verify
import java.io.FileNotFoundException
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Le document que le sélecteur vient de créer ne reste pas vide (#24442) ; un fichier que l'utilisateur avait déjà n'est jamais effacé. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class EmptyDocumentTest {

    private val resolver = mockk<ContentResolver>()
    private val context = mockk<Context> { every { contentResolver } returns resolver }
    private val document = mockk<Uri>()

    @Before
    fun setUp() {
        mockkStatic(DocumentsContract::class)
        every { DocumentsContract.deleteDocument(any(), any()) } returns true
    }

    @After
    fun tearDown() = unmockkStatic(DocumentsContract::class)

    private fun weighs(bytes: Long) {
        every { resolver.openFileDescriptor(document, "r") } returns mockk<ParcelFileDescriptor>(relaxed = true) { every { statSize } returns bytes }
    }

    private fun erased(times: Int) {
        runBlocking { FileViewerIo.deleteIfEmpty(context, document) }
        verify(exactly = times) { DocumentsContract.deleteDocument(resolver, document) }
    }

    @Test
    fun `un document vide s'efface`() {
        weighs(0L)
        erased(1)
    }

    @Test
    fun `un document qui a un contenu, ou dont le poids est inconnu, reste`() {
        weighs(12L)
        erased(0)
        weighs(-1L)
        erased(0)
    }

    @Test
    fun `un document qui ne se lit plus ne fait rien échouer`() {
        every { resolver.openFileDescriptor(document, "r") } throws FileNotFoundException()
        erased(0)
    }
}
