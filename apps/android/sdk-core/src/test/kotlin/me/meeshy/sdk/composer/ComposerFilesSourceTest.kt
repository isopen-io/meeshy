package me.meeshy.sdk.composer

import com.google.common.truth.Truth.assertThat
import java.io.File
import kotlinx.coroutines.runBlocking
import me.meeshy.core.database.entity.MessageEntity
import me.meeshy.sdk.attachment.AttachmentAddress
import me.meeshy.sdk.media.MediaFileDownloader
import me.meeshy.sdk.model.composer.ShareableFile
import me.meeshy.sdk.model.mediahub.ConversationMediaKind
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** La lecture et la copie des fichiers déjà passés par Meeshy (#23090), miroir de `ComposerFilesShelfTests`. */
class ComposerFilesSourceTest {
    @get:Rule val folder = TemporaryFolder()

    private val server = MockWebServer().apply { start() }
    private val root by lazy { File(folder.root, "composer-files") }
    private var kept: File? = null
    private var answer: AttachmentAddress = AttachmentAddress.Fresh("/neuve/contrat.pdf")

    @After
    fun stop() = server.shutdown()

    private val contrat = ShareableFile(
        "att", "c1", "lea", "Léa", "Contrat.pdf", "application/pdf", "/api/v1/attachments/file/att", 4, ConversationMediaKind.DOCUMENT, 0L,
    )

    private fun signed(deadline: Long) = contrat.copy(fileUrl = "/api/v1/attachments/signed/att.part.$deadline.mac/Contrat.pdf")

    private fun copy(file: ShareableFile = contrat): ComposerFileCopy = runBlocking {
        ComposerFileCopier(
            root = root,
            cached = { kept },
            address = { answer },
            resolve = { server.url(it).toString() },
            downloader = MediaFileDownloader(OkHttpClient()),
            now = { 1_796_000_000_000L },
        ).copy(file)
    }

    private fun leftovers() = root.walkTopDown().filter { it.isFile }.toList()

    @Test
    fun `la copie vient de l'adresse redemandée, sous le nom d'origine`() {
        server.enqueue(MockResponse().setBody("data"))
        val file = (copy(signed(1_795_990_000)) as ComposerFileCopy.Ready).file
        assertThat(file.name).isEqualTo("Contrat.pdf")
        assertThat(file.readText()).isEqualTo("data")
        assertThat(server.takeRequest().path).isEqualTo("/neuve/contrat.pdf")
    }

    @Test
    fun `deux copies du même fichier ne s'écrasent pas`() {
        repeat(2) { server.enqueue(MockResponse().setBody("v$it")) }
        val first = (copy() as ComposerFileCopy.Ready).file
        val second = (copy() as ComposerFileCopy.Ready).file
        assertThat(listOf(first, second).map { it.readText() }).containsExactly("v0", "v1").inOrder()
    }

    @Test
    fun `ce que l'appareil a déjà se copie sans réseau, et l'original reste`() {
        val held = folder.newFile().apply { writeText("gardé") }
        kept = held
        val file = (copy() as ComposerFileCopy.Ready).file
        assertThat(file.readText()).isEqualTo("gardé")
        assertThat(file.name).isEqualTo("Contrat.pdf")
        assertThat(held.exists()).isTrue()
        assertThat(server.requestCount).isEqualTo(0)
    }

    @Test
    fun `une pièce disparue ne se télécharge pas`() {
        answer = AttachmentAddress.Gone
        assertThat(copy()).isEqualTo(ComposerFileCopy.Gone)
        assertThat(server.requestCount).isEqualTo(0)
    }

    @Test
    fun `sans réponse, l'adresse gardée sert tant qu'elle vaut encore`() {
        answer = AttachmentAddress.Unavailable
        server.enqueue(MockResponse().setBody("data"))
        assertThat(copy(signed(1_796_010_000))).isInstanceOf(ComposerFileCopy.Ready::class.java)
        assertThat(copy(signed(1_795_990_000))).isEqualTo(ComposerFileCopy.Unreachable)
        assertThat(server.requestCount).isEqualTo(1)
    }

    @Test
    fun `refusée au téléchargement elle a disparu, en panne elle reste, et rien ne traîne`() {
        listOf(403, 404, 410).forEach {
            server.enqueue(MockResponse().setResponseCode(it))
            assertThat(copy()).isEqualTo(ComposerFileCopy.Gone)
        }
        server.enqueue(MockResponse().setResponseCode(500))
        assertThat(copy()).isEqualTo(ComposerFileCopy.Unreachable)
        assertThat(leftovers()).isEmpty()
    }

    @Test
    fun `un nom qui est un chemin ne sort jamais du dossier`() {
        server.enqueue(MockResponse().setBody("data"))
        val file = (copy(contrat.copy(name = "../../etc/passwd")) as ComposerFileCopy.Ready).file
        assertThat(file.name).isEqualTo("passwd")
        assertThat(file.canonicalPath).startsWith(root.canonicalPath + File.separator)
    }

    private fun row(id: Int, name: String = "f$id.pdf") = MessageEntity(
        id = "m$id", conversationId = "c1", seq = null, createdAt = id.toLong(), cachedAt = 0L, serverId = "m$id",
        payload = """{"id":"m$id","conversationId":"c1","createdAt":"2026-12-03T10:00:00.000Z","attachments":[{"id":"p$id","originalName":"$name","mimeType":"application/pdf","fileUrl":"/f/$id","fileSize":$id,"isViewOnce":false,"isBlurred":false,"effectFlags":0}]}""",
    )

    private fun read(rows: List<MessageEntity>, lists: (ShareableFile) -> Boolean = { true }) = runBlocking {
        ShareableFilesReader({ limit, offset -> rows.drop(offset).take(limit) }, lists).read()
    }

    @Test
    fun `la lecture passe à la page suivante jusqu'à soixante fichiers, et s'arrête à la fin de la base`() {
        assertThat(read((1..300).map(::row)).map { it.attachmentId }).isEqualTo((1..60).map { "p$it" })
        assertThat(read((1..3).map(::row))).hasSize(3)
        val onlyLate = read((1..200).map(::row)) { it.attachmentId.drop(1).toInt() > 150 }
        assertThat(onlyLate.map { it.attachmentId }).isEqualTo((151..200).map { "p$it" })
    }

    @Test
    fun `une ligne illisible n'emporte pas les autres`() {
        assertThat(read(listOf(row(1).copy(payload = "{"), row(2))).map { it.attachmentId }).containsExactly("p2")
    }
}
