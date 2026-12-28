package me.meeshy.sdk.cache

import com.google.common.truth.Truth.assertThat
import java.io.File
import java.nio.file.Files
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.test.runTest
import me.meeshy.core.crypto.primitives.StreamingSeal
import me.meeshy.sdk.net.KeptBody
import me.meeshy.sdk.outbox.OutboxOwnerSource
import me.meeshy.sdk.session.AccountFence
import org.junit.Test

/** #26655 — une lecture gardée survit au redémarrage, chiffrée, pour son seul compte. */
class SealedKeptReadsTest {

    private val directory: File = Files.createTempDirectory("kept-reads").toFile()
    private val seal = StreamingSeal.ephemeral()
    private var account: String? = "lea"
    private val fence = AccountFence(OutboxOwnerSource { account })

    /** Un lancement de l'application : le même disque, une mémoire vide. */
    private fun launch() = SealedKeptReads(
        SealedDocumentStore(directory, "meeshy.kept-read.v1", SealedKeptReads.POLICY, { seal }),
        fence,
        CoroutineScope(Dispatchers.Unconfined),
    )

    private val page = KeptBody("\"v1\"", "application/json", "{\"titre\":\"été\"}".toByteArray())

    @Test
    fun `une page rangee se retrouve au lancement suivant avec son validateur`() {
        launch().reader()!!.save("feed", page)

        val found = launch().reader()!!.load("feed")!!

        assertThat(found.etag).isEqualTo("\"v1\"")
        assertThat(found.type).isEqualTo("application/json")
        assertThat(found.bytes.toString(Charsets.UTF_8)).isEqualTo("{\"titre\":\"été\"}")
    }

    @Test
    fun `la deconnexion ne laisse rien et une reponse en retard ne se range plus`() = runTest {
        val reads = launch()
        val before = reads.reader()!!
        before.save("feed", page)

        fence.close { reads.clear() }
        before.save("feed", page)

        assertThat(directory.listFiles().orEmpty()).isEmpty()
        assertThat(launch().reader()!!.load("feed")).isNull()
    }

    @Test
    fun `sans compte connecte rien ne se garde`() {
        account = null

        assertThat(launch().reader()).isNull()
    }

    @Test
    fun `un corps illisible est retire`() {
        launch().reader()!!.save("feed", page)
        directory.listFiles().orEmpty().forEach { it.writeText("abime") }

        assertThat(launch().reader()!!.load("feed")).isNull()
        assertThat(directory.listFiles().orEmpty()).isEmpty()
    }
}
