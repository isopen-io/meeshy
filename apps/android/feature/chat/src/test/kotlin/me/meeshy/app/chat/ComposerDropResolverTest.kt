package me.meeshy.app.chat

import android.content.ClipData
import android.net.Uri
import com.google.common.truth.Truth.assertThat
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * Le tri d'un dépôt (#26812) : rien n'est copié ici. Le nom d'origine, le refus d'un dossier et celui d'un fichier de zéro
 * octet se prouvent où la copie se fait : `AttachmentIngestorTest` et `ComposerTrayControllerTest`.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ComposerDropResolverTest {

    private fun clip(first: ClipData.Item, vararg others: ClipData.Item) =
        ClipData("dépôt", arrayOf("*/*"), first).apply { others.forEach(::addItem) }

    @Test
    fun `chaque fichier déposé est remis à son adresse, dans l'ordre du dépôt`() {
        val pdf = Uri.parse("content://files/rapport%20final.pdf")
        val photo = Uri.parse("content://files/photo.jpg")

        val drop = ComposerDropResolver.resolve(clip(ClipData.Item(pdf), ClipData.Item(photo)))

        assertThat(drop).isEqualTo(ComposerDrop(uris = listOf(pdf, photo), texts = emptyList(), unreadable = 0))
    }

    @Test
    fun `un texte déposé reste du texte`() {
        assertThat(ComposerDropResolver.resolve(clip(ClipData.Item("bonjour"))).texts).containsExactly("bonjour")
    }

    @Test
    fun `un élément sans adresse ni texte se compte comme illisible, les autres arrivent`() {
        val photo = Uri.parse("content://files/photo.jpg")

        val drop = ComposerDropResolver.resolve(clip(ClipData.Item(""), ClipData.Item(photo)))

        assertThat(drop.unreadable).isEqualTo(1)
        assertThat(drop.uris).containsExactly(photo)
    }
}
