package me.meeshy.sdk.profile

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonPrimitive
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.profile.MyAddressBody
import me.meeshy.sdk.model.profile.MyAddressDeleted
import me.meeshy.sdk.model.profile.MyAddressDraft
import me.meeshy.sdk.model.profile.MyAddressGlyph
import me.meeshy.sdk.model.profile.MyAddressOrderBody
import me.meeshy.sdk.model.profile.MyAddressWire
import me.meeshy.sdk.model.profile.MyAddressesPayload
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.sdk.net.api.MyAddressesApi
import me.meeshy.sdk.outbox.OutboxOwnerSource
import me.meeshy.sdk.session.AccountClosedException
import me.meeshy.sdk.session.AccountFence
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Test
import retrofit2.HttpException
import retrofit2.Response
import java.io.IOException

private fun row(id: String, position: Int) = MyAddressWire(
    id = id, title = id, url = "https://aissandiaye.studio", glyph = "site", position = position, isShown = true, clicks = 0, circle = "FRIEND",
)

class MyAddressesWriterTest {

    private class Call(val verb: String, val id: String? = null, val body: Any? = null)

    private class Server : MyAddressesApi {
        val calls = mutableListOf<Call>()
        var rows = listOf(row("a", 0), row("b", 1))
        var failure: (() -> Throwable)? = null
        var gate: CompletableDeferred<Unit>? = null
        var listGate: CompletableDeferred<Unit>? = null

        private suspend fun enter(call: Call) {
            calls += call
            gate?.await()
            failure?.let { throw it() }
        }

        override suspend fun list(): ApiResponse<MyAddressesPayload> {
            val served = rows
            listGate?.await()
            return ApiResponse(success = true, data = MyAddressesPayload(served))
        }

        override suspend fun create(body: MyAddressBody): ApiResponse<MyAddressWire> {
            enter(Call("POST", body = body))
            return ApiResponse(success = true, data = row("new", 2).copy(title = body.title, circle = body.circle))
        }

        override suspend fun update(id: String, body: MyAddressBody): ApiResponse<MyAddressWire> {
            enter(Call("PATCH", id, body))
            return ApiResponse(success = true, data = row(id, 0).copy(title = body.title, circle = body.circle, isShown = body.isShown))
        }

        override suspend fun delete(id: String): ApiResponse<MyAddressDeleted> {
            enter(Call("DELETE", id))
            return ApiResponse(success = true, data = MyAddressDeleted(deleted = true))
        }

        override suspend fun reorder(body: MyAddressOrderBody): ApiResponse<MyAddressesPayload> {
            enter(Call("PUT", body = body))
            return ApiResponse(success = true, data = MyAddressesPayload(body.ids.mapIndexed { index, id -> row(id, index) }))
        }
    }

    private class Queued(val method: String, val endpoint: String, val body: JsonObject, val key: String)

    private class Owner(var id: String? = "A") : OutboxOwnerSource {
        override fun currentOwnerId(): String? = id
    }

    /** La file comme l'outbox l'écrit : sous le compte du ticket ambiant, refusée ([AccountClosedException]) s'il est fermé. */
    private class Queue(private val fence: AccountFence) : MyAddressWriteQueue {
        val rows = mutableListOf<Queued>()
        override suspend fun enqueue(method: String, endpoint: String, body: JsonObject, key: String) {
            fence.commit(fence.currentTicket()) { rows += Queued(method, endpoint, body, key) } ?: throw AccountClosedException()
        }
    }

    private class Fixture {
        val server = Server()
        val owner = Owner()
        val fence = AccountFence(owner)
        val queue = Queue(fence)
        val repository = MyAddressesRepository(server)
        val writer = MyAddressesWriter(server, repository, queue, fence)
    }

    private suspend fun fixture(): Fixture = Fixture().also { it.repository.refresh() }

    private fun ids(f: Fixture) = f.repository.cached().orEmpty().map { it.id }

    private fun draft(title: String = "Ma musique", url: String = "soundcloud.com/aissa", circle: RelationLevel = RelationLevel.FRIEND) =
        MyAddressDraft(title = title, url = url, glyph = MyAddressGlyph.MUSIC, circle = circle)

    private fun refused(status: Int, code: String): () -> Throwable = {
        HttpException(Response.error<Any>(status, """{"success":false,"error":"x","code":"$code"}""".toResponseBody()))
    }

    /** Le 404 tel que la passerelle le rend pour une adresse absente (`sendNotFound(reply, error)`) : SANS code. */
    private val notFound: () -> Throwable = {
        HttpException(Response.error<Any>(404, """{"success":false,"error":"Address not found"}""".toResponseBody()))
    }

    @Test
    fun `ajouter envoie le cercle choisi, pose la ligne du serveur et ne met rien en file`() = runTest {
        val f = fixture()

        val outcome = f.writer.add(draft(circle = RelationLevel.CLOSE))

        assertThat(outcome).isEqualTo(MyAddressWrite.Applied)
        assertThat((f.server.calls.single().body as MyAddressBody).circle).isEqualTo("CLOSE")
        assertThat(ids(f)).containsExactly("a", "b", "new").inOrder()
        assertThat(f.queue.rows).isEmpty()
    }

    @Test
    fun `la ligne est peinte avant la reponse du serveur`() = runTest {
        val f = fixture()
        f.server.gate = CompletableDeferred()

        launch { f.writer.add(draft()) }
        runCurrent()

        assertThat(ids(f)).hasSize(3)
        assertThat(ids(f).last()).startsWith("pending_")
        f.server.gate!!.complete(Unit)
        advanceUntilIdle()
        assertThat(ids(f)).containsExactly("a", "b", "new").inOrder()
    }

    @Test
    fun `un refus du serveur retire la ligne et dit pourquoi`() = runTest {
        val f = fixture()
        f.server.failure = refused(400, "INVALID_ADDRESS_URL")

        val outcome = f.writer.add(draft())

        assertThat(outcome).isEqualTo(MyAddressWrite.Refused(MyAddressRefusal.REJECTED))
        assertThat(ids(f)).containsExactly("a", "b").inOrder()
        assertThat(f.queue.rows).isEmpty()
    }

    @Test
    fun `la douzieme adresse depassee est un refus de limite`() = runTest {
        val f = fixture()
        f.server.failure = refused(409, "ADDRESS_LIMIT_REACHED")

        assertThat(f.writer.add(draft())).isEqualTo(MyAddressWrite.Refused(MyAddressRefusal.LIMIT_REACHED))
        assertThat(ids(f)).containsExactly("a", "b").inOrder()
    }

    @Test
    fun `un brouillon invalide ne touche ni le reseau ni la liste`() = runTest {
        val f = fixture()

        assertThat(f.writer.add(draft(title = ""))).isEqualTo(MyAddressWrite.Refused(MyAddressRefusal.INVALID))
        assertThat(f.server.calls).isEmpty()
        assertThat(ids(f)).containsExactly("a", "b").inOrder()
    }

    @Test
    fun `hors ligne l'ajout reste affiche et part dans la file avec son cercle`() = runTest {
        val f = fixture()
        f.server.failure = { IOException("offline") }

        val outcome = f.writer.add(draft(circle = RelationLevel.ACQUAINTANCE))

        assertThat(outcome).isEqualTo(MyAddressWrite.Queued)
        assertThat(ids(f)).hasSize(3)
        val queued = f.queue.rows.single()
        assertThat(queued.method).isEqualTo("POST")
        assertThat(queued.endpoint).isEqualTo("users/me/addresses")
        assertThat(queued.body.getValue("circle").jsonPrimitive.content).isEqualTo("ACQUAINTANCE")
        assertThat(queued.key).startsWith("pending_")
    }

    @Test
    fun `modifier remplace la ligne par celle du serveur`() = runTest {
        val f = fixture()

        val outcome = f.writer.edit("a", draft(title = "Nouveau", circle = RelationLevel.CLOSE))

        assertThat(outcome).isEqualTo(MyAddressWrite.Applied)
        assertThat(f.server.calls.single().id).isEqualTo("a")
        assertThat(f.repository.cached()?.first { it.id == "a" }?.title).isEqualTo("Nouveau")
        assertThat(f.repository.cached()?.first { it.id == "a" }?.circle).isEqualTo(RelationLevel.CLOSE)
    }

    @Test
    fun `hors ligne la modification se voit tout de suite et part dans la file`() = runTest {
        val f = fixture()
        f.server.failure = { IOException("offline") }

        val outcome = f.writer.edit("a", draft(title = "Nouveau"))

        assertThat(outcome).isEqualTo(MyAddressWrite.Queued)
        assertThat(f.repository.cached()?.first { it.id == "a" }?.title).isEqualTo("Nouveau")
        assertThat(f.queue.rows.single().method).isEqualTo("PATCH")
        assertThat(f.queue.rows.single().endpoint).isEqualTo("users/me/addresses/a")
    }

    @Test
    fun `une modification refusee revient a la ligne d'avant`() = runTest {
        val f = fixture()
        f.server.failure = refused(400, "INVALID_ADDRESS_TITLE")

        val outcome = f.writer.edit("a", draft(title = "Nouveau"))

        assertThat(outcome).isEqualTo(MyAddressWrite.Refused(MyAddressRefusal.REJECTED))
        assertThat(f.repository.cached()?.first { it.id == "a" }?.title).isEqualTo("a")
    }

    @Test
    fun `masquer ne change que l'etat affiche`() = runTest {
        val f = fixture()

        f.writer.setShown("a", shown = false)

        val sent = f.server.calls.single().body as MyAddressBody
        assertThat(sent.isShown).isFalse()
        assertThat(sent.title).isEqualTo("a")
        assertThat(sent.circle).isEqualTo("FRIEND")
        assertThat(f.repository.cached()?.first { it.id == "a" }?.isShown).isFalse()
    }

    @Test
    fun `supprimer retire la ligne tout de suite et hors ligne part dans la file`() = runTest {
        val f = fixture()
        f.server.failure = { IOException("offline") }

        val outcome = f.writer.remove("a")

        assertThat(outcome).isEqualTo(MyAddressWrite.Queued)
        assertThat(ids(f)).containsExactly("b")
        assertThat(f.queue.rows.single().method).isEqualTo("DELETE")
        assertThat(f.queue.rows.single().endpoint).isEqualTo("users/me/addresses/a")
    }

    @Test
    fun `supprimer une adresse deja partie du serveur est un succes et ne se rejoue pas`() = runTest {
        val f = fixture()
        f.server.failure = notFound

        assertThat(f.writer.remove("a")).isEqualTo(MyAddressWrite.Applied)
        assertThat(ids(f)).containsExactly("b")
        assertThat(f.queue.rows).isEmpty()
    }

    @Test
    fun `modifier une adresse disparue du serveur la retire de la liste sans rien mettre en file`() = runTest {
        val f = fixture()
        f.server.failure = notFound

        assertThat(f.writer.edit("a", draft(title = "Nouveau"))).isEqualTo(MyAddressWrite.Refused(MyAddressRefusal.REJECTED))
        assertThat(ids(f)).containsExactly("b")
        assertThat(f.queue.rows).isEmpty()
    }

    @Test
    fun `reordonner liste chaque identifiant une fois dans le nouvel ordre`() = runTest {
        val f = fixture()

        val outcome = f.writer.move(from = 0, to = 1)

        assertThat(outcome).isEqualTo(MyAddressWrite.Applied)
        assertThat((f.server.calls.single().body as MyAddressOrderBody).ids).containsExactly("b", "a").inOrder()
        assertThat(ids(f)).containsExactly("b", "a").inOrder()
    }

    @Test
    fun `un ordre refuse revient a l'ordre d'avant`() = runTest {
        val f = fixture()
        f.server.failure = refused(400, "INVALID_ADDRESS_ORDER")

        assertThat(f.writer.move(from = 0, to = 1)).isEqualTo(MyAddressWrite.Refused(MyAddressRefusal.REJECTED))
        assertThat(ids(f)).containsExactly("a", "b").inOrder()
    }

    @Test
    fun `hors ligne l'ordre part dans la file`() = runTest {
        val f = fixture()
        f.server.failure = { IOException("offline") }

        assertThat(f.writer.move(from = 1, to = 0)).isEqualTo(MyAddressWrite.Queued)
        assertThat(f.queue.rows.single().method).isEqualTo("PUT")
        assertThat(f.queue.rows.single().endpoint).isEqualTo("users/me/addresses/order")
    }

    @Test
    fun `une ligne encore en cours d'envoi ne se modifie, ne se supprime ni ne se deplace`() = runTest {
        val f = fixture()
        f.server.failure = { IOException("offline") }
        f.writer.add(draft())
        val pending = ids(f).last()
        f.server.calls.clear()

        assertThat(f.writer.edit(pending, draft())).isEqualTo(MyAddressWrite.Refused(MyAddressRefusal.STILL_SENDING))
        assertThat(f.writer.remove(pending)).isEqualTo(MyAddressWrite.Refused(MyAddressRefusal.STILL_SENDING))
        assertThat(f.writer.move(from = 0, to = 1)).isEqualTo(MyAddressWrite.Refused(MyAddressRefusal.STILL_SENDING))
        assertThat(f.server.calls).isEmpty()
    }

    @Test
    fun `une ecriture partie avant la deconnexion ne remplit pas la liste du compte suivant`() = runTest {
        val f = fixture()
        f.server.gate = CompletableDeferred()
        launch { f.writer.add(draft()) }
        runCurrent()

        f.repository.clear()
        f.server.gate!!.complete(Unit)
        advanceUntilIdle()

        assertThat(f.repository.cached()).isNull()
    }

    @Test
    fun `quitter l'ecran pendant l'envoi n'abandonne pas le geste a mi-chemin`() = runTest {
        val f = fixture()
        f.server.gate = CompletableDeferred()
        f.server.failure = { IOException("offline") }
        val screen = launch { f.writer.remove("a") }
        runCurrent()

        screen.cancel()
        f.server.gate!!.complete(Unit)
        advanceUntilIdle()

        assertThat(ids(f)).containsExactly("b")
        assertThat(f.queue.rows.single().method).isEqualTo("DELETE")
    }

    @Test
    fun `un ajout dont l'ecran est quitte recoit quand meme son identifiant du serveur`() = runTest {
        val f = fixture()
        f.server.gate = CompletableDeferred()
        val screen = launch { f.writer.add(draft()) }
        runCurrent()

        screen.cancel()
        f.server.gate!!.complete(Unit)
        advanceUntilIdle()

        assertThat(ids(f)).containsExactly("a", "b", "new").inOrder()
    }

    @Test
    fun `une ecriture commencee sous un compte ne part jamais en file sous le suivant`() = runTest {
        val f = fixture()
        f.server.gate = CompletableDeferred()
        f.server.failure = { IOException("offline") }
        val outcome = async { f.writer.add(draft()) }
        runCurrent()

        f.fence.close { f.repository.clear(); f.owner.id = null }
        f.owner.id = "B"
        f.server.gate!!.complete(Unit)
        advanceUntilIdle()

        assertThat(f.queue.rows).isEmpty()
        assertThat(outcome.await()).isEqualTo(MyAddressWrite.Refused(MyAddressRefusal.REJECTED))
        assertThat(f.repository.cached()).isNull()
    }

    @Test
    fun `un geste en attente du verrou pendant une bascule de compte ne part pas sous le compte suivant`() = runTest {
        val f = fixture()
        f.server.gate = CompletableDeferred()
        val first = async { f.writer.remove("a") }
        runCurrent()
        val second = async { f.writer.add(draft()) }
        runCurrent()

        f.fence.close { f.repository.clear(); f.owner.id = null }
        f.owner.id = "B"
        f.repository.put(emptyList(), f.repository.epoch())
        f.server.gate!!.complete(Unit)
        advanceUntilIdle()

        assertThat(f.server.calls.map { it.verb }).doesNotContain("POST")
        assertThat(second.await()).isEqualTo(MyAddressWrite.Refused(MyAddressRefusal.REJECTED))
        assertThat(first.await()).isEqualTo(MyAddressWrite.Refused(MyAddressRefusal.REJECTED))
        assertThat(f.queue.rows).isEmpty()
        assertThat(f.repository.cached()).isEmpty()
    }

    @Test
    fun `une lecture partie avant un ajout n'ecrase pas la ligne qu'il vient de poser`() = runTest {
        val f = fixture()
        f.server.listGate = CompletableDeferred()
        val reading = async { f.repository.refresh() }
        runCurrent()

        assertThat(f.writer.add(draft())).isEqualTo(MyAddressWrite.Applied)
        f.server.listGate!!.complete(Unit)
        advanceUntilIdle()

        assertThat(reading.await()).isNull()
        assertThat(ids(f)).containsExactly("a", "b", "new").inOrder()
    }

    @Test
    fun `une lecture rendue pendant un ajout en vol ne retire pas sa ligne provisoire`() = runTest {
        val f = fixture()
        f.server.gate = CompletableDeferred()
        val adding = async { f.writer.add(draft()) }
        runCurrent()

        assertThat(f.repository.refresh()).isNull()
        assertThat(ids(f)).hasSize(3)
        f.server.gate!!.complete(Unit)
        advanceUntilIdle()

        assertThat(adding.await()).isEqualTo(MyAddressWrite.Applied)
        assertThat(ids(f)).containsExactly("a", "b", "new").inOrder()
    }

    @Test
    fun `une lecture sans geste concurrent pose la liste du serveur`() = runTest {
        val f = fixture()
        f.server.rows = listOf(row("a", 0))

        assertThat(f.repository.refresh()?.map { it.id }).containsExactly("a")
        assertThat(ids(f)).containsExactly("a")
    }

    @Test
    fun `un refus rendu par la file au rejeu remonte au redacteur`() = runTest {
        val refusals = kotlinx.coroutines.flow.MutableSharedFlow<MyAddressRefusal>(extraBufferCapacity = 1)
        val queue = object : MyAddressWriteQueue {
            override suspend fun enqueue(method: String, endpoint: String, body: JsonObject, key: String) = Unit
            override fun refused() = refusals
        }
        val server = Server()
        val fence = AccountFence(Owner())
        val writer = MyAddressesWriter(server, MyAddressesRepository(server), queue, fence)
        val seen = mutableListOf<MyAddressRefusal>()
        val job = launch { writer.refused.collect { seen += it } }
        runCurrent()

        refusals.emit(MyAddressRefusal.LIMIT_REACHED)
        runCurrent()
        job.cancel()

        assertThat(seen).containsExactly(MyAddressRefusal.LIMIT_REACHED)
    }
}
