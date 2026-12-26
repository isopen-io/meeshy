package me.meeshy.core.kernel.vault

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import me.meeshy.core.kernel.KernelCrypto
import me.meeshy.core.kernel.KernelNameLaw
import me.meeshy.core.kernel.KernelPlainSource
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.service.KernelCategoryMode
import me.meeshy.core.kernel.service.KernelServiceError
import org.junit.Test

class KernelVaultTest {

    private class Clock(var now: Long = 1_800_000_000_000L, var elapsed: Long = 5_000L)

    private fun TestScope.vault(gateway: FakeGateway = FakeGateway(), clock: Clock = Clock()) =
        KernelVault(gateway, FakeOpaque(), scope = this as CoroutineScope, clock = { clock.now }, elapsed = { clock.elapsed },
            crypto = UnconfinedTestDispatcher(testScheduler))

    private fun incoming(bytes: ByteArray, category: KernelCategory = KernelCategory.IMAGE, name: String = "photo.jpg") =
        KernelIncoming(source = KernelPlainSource.of(bytes), name = name, mimeType = "image/jpeg", category = category,
            thumbnail = byteArrayOf(1, 2, 3))

    @Test
    fun `sans coffre, le Kernel se présente, et la création l'ouvre avec ses quatre dossiers lisibles`() = runTest {
        val gateway = FakeGateway()
        val vault = vault(gateway)

        vault.refresh()
        assertThat(vault.state.value.phase).isEqualTo(KernelPhase.Intro)

        assertThat(vault.create("1234")).isEqualTo(KernelCreateOutcome.CREATED)
        assertThat(vault.state.value.phase).isEqualTo(KernelPhase.Open)
        KernelCategory.entries.forEach { assertThat(vault.isReadable(it)).isTrue() }
        assertThat(gateway.origins.single()).isNotNull()
        assertThat(gateway.createdEpoch).isEqualTo(4)
    }

    @Test
    fun `ce qui a été rangé se relit après être sorti puis revenu par le code`() = runTest {
        val gateway = FakeGateway()
        val vault = vault(gateway)
        vault.create("1234")
        val photo = ByteArray(3_000) { (it * 7).toByte() }
        assertThat(vault.library.add(incoming(photo))).isTrue()

        vault.leave().join()
        assertThat(vault.isReadable(KernelCategory.IMAGE)).isFalse()
        assertThat(vault.library.state.value.entries).isEmpty()

        assertThat(vault.unlock("1234")).isEqualTo(KernelUnlockOutcome.Opened)
        vault.library.loadEntries(KernelCategory.IMAGE)
        val entry = vault.library.state.value.entries.getValue(KernelCategory.IMAGE).single()
        assertThat(entry.manifest.name).isEqualTo("photo.jpg")
        assertThat(vault.library.content(entry)).isEqualTo(photo)
    }

    @Test
    fun `un mauvais code est compté tout de suite et n'ouvre rien`() = runTest {
        val gateway = FakeGateway()
        val vault = vault(gateway)
        vault.create("1234")
        vault.leave().join()

        val outcome = vault.unlock("9999")

        assertThat(outcome).isInstanceOf(KernelUnlockOutcome.Wrong::class.java)
        assertThat((outcome as KernelUnlockOutcome.Wrong).info.failures).isEqualTo(1)
        assertThat(gateway.aborted).hasSize(1)
        assertThat(vault.state.value.phase).isInstanceOf(KernelPhase.Locked::class.java)
    }

    @Test
    fun `sortir pendant l'ouverture révoque la session accordée et ne garde aucune clé`() = runTest {
        val gateway = FakeGateway()
        val vault = vault(gateway)
        vault.create("1234")
        vault.leave().join()
        gateway.revoked.clear()
        gateway.onUnlockFinish = { vault.leave() }

        val outcome = vault.unlock("1234")

        assertThat(outcome).isEqualTo(KernelUnlockOutcome.Failed(KernelProblem.LOCKED))
        assertThat(gateway.revoked).isNotEmpty()
        assertThat(vault.isReadable(KernelCategory.IMAGE)).isFalse()
        assertThat(vault.state.value.phase).isNotEqualTo(KernelPhase.Open)
    }

    @Test
    fun `l'arrière-plan referme le coffre et refuse un code soumis avant le retour`() = runTest {
        val vault = vault()
        vault.create("1234")

        vault.wentToBackground()?.join()
        assertThat(vault.isReadable(KernelCategory.IMAGE)).isFalse()
        assertThat(vault.unlock("1234")).isEqualTo(KernelUnlockOutcome.Failed(KernelProblem.LOCKED))

        vault.becameActive()
        assertThat(vault.unlock("1234")).isEqualTo(KernelUnlockOutcome.Opened)
    }

    @Test
    fun `l'écran quitté sans la croix referme le coffre puis relit son état, la porte et jamais un chargement sans fin`() = runTest {
        val gateway = FakeGateway()
        val vault = vault(gateway)
        vault.create("1234")

        vault.screenLeft(isRecreating = true).join()

        assertThat(vault.isReadable(KernelCategory.IMAGE)).isFalse()
        assertThat(vault.state.value.phase).isInstanceOf(KernelPhase.Locked::class.java)
        assertThat(gateway.revoked).isNotEmpty()
        assertThat(vault.unlock("1234")).isEqualTo(KernelUnlockOutcome.Opened)
    }

    @Test
    fun `une session expirée sur l'appareil rend la porte à la lecture d'un élément, et se révoque`() = runTest {
        val gateway = FakeGateway()
        val clock = Clock()
        val vault = vault(gateway, clock)
        vault.create("1234")
        vault.library.add(incoming(ByteArray(300) { 1 }))
        val entry = vault.library.state.value.entries.getValue(KernelCategory.IMAGE).single()

        clock.now = AFTER_EXPIRY
        assertThat(vault.read(entry)).isNull()
        testScheduler.advanceUntilIdle()

        assertThat(vault.state.value.phase).isInstanceOf(KernelPhase.Locked::class.java)
        assertThat(gateway.revoked).isNotEmpty()
        assertThat(vault.isReadable(KernelCategory.IMAGE)).isFalse()
    }

    @Test
    fun `une session que la passerelle ne connaît plus rend la porte à la lecture d'un élément`() = runTest {
        val gateway = FakeGateway()
        val vault = vault(gateway)
        vault.create("1234")
        vault.library.add(incoming(ByteArray(300) { 1 }))
        val entry = vault.library.state.value.entries.getValue(KernelCategory.IMAGE).single()
        gateway.onDownloadPart = { throw KernelServiceError.SessionRequired }

        assertThat(vault.read(entry)).isNull()
        testScheduler.advanceUntilIdle()

        assertThat(vault.state.value.phase).isInstanceOf(KernelPhase.Locked::class.java)
    }

    @Test
    fun `une session expirée pendant la relecture d'un dossier rend la porte, jamais un chargement sans fin`() = runTest {
        val clock = Clock()
        val vault = vault(clock = clock)
        vault.create("1234")

        clock.now = AFTER_EXPIRY
        vault.library.loadEntries(KernelCategory.IMAGE)
        testScheduler.advanceUntilIdle()

        assertThat(vault.state.value.phase).isInstanceOf(KernelPhase.Locked::class.java)
    }

    @Test
    fun `une panne de lecture se dit et laisse le Kernel ouvert`() = runTest {
        val gateway = FakeGateway()
        val vault = vault(gateway)
        vault.create("1234")
        vault.library.add(incoming(ByteArray(300) { 1 }))
        val entry = vault.library.state.value.entries.getValue(KernelCategory.IMAGE).single()
        gateway.onDownloadPart = { throw java.io.IOException("coupure") }

        assertThat(vault.read(entry)).isNull()
        testScheduler.advanceUntilIdle()

        assertThat(vault.state.value.phase).isEqualTo(KernelPhase.Open)
        assertThat(vault.state.value.lastError).isNotNull()
    }

    @Test
    fun `un dossier à code propre reste fermé à l'ouverture du coffre et s'ouvre par son code`() = runTest {
        val gateway = FakeGateway()
        val vault = vault(gateway)
        vault.create("1234")
        assertThat(vault.setOwnCode("5678", KernelCategory.VIDEO)).isTrue()
        vault.leave().join()

        vault.unlock("1234")
        assertThat(vault.isReadable(KernelCategory.IMAGE)).isTrue()
        assertThat(vault.isReadable(KernelCategory.VIDEO)).isFalse()
        assertThat(vault.mode(KernelCategory.VIDEO)).isEqualTo(KernelCategoryMode.OWN_CODE)

        assertThat(vault.unlock("5678", KernelCategory.VIDEO)).isEqualTo(KernelUnlockOutcome.Opened)
        assertThat(vault.isReadable(KernelCategory.VIDEO)).isTrue()
    }

    @Test
    fun `sorti d'un dossier à code propre, il oublie sa clé après sa minute et le coffre reste ouvert`() = runTest {
        val clock = Clock()
        val vault = vault(clock = clock)
        vault.create("1234")
        vault.setOwnCode("5678", KernelCategory.VIDEO)

        vault.categoryLeft(KernelCategory.VIDEO)
        clock.elapsed += 59_000
        vault.expireCategoryGrace()
        assertThat(vault.isReadable(KernelCategory.VIDEO)).isTrue()

        clock.elapsed += 1_000
        vault.expireCategoryGrace()
        assertThat(vault.isReadable(KernelCategory.VIDEO)).isFalse()
        assertThat(vault.state.value.phase).isEqualTo(KernelPhase.Open)
    }

    @Test
    fun `reculer l'heure de l'appareil ne prolonge pas la minute de grâce`() = runTest {
        val clock = Clock()
        val vault = vault(clock = clock)
        vault.create("1234")
        vault.setOwnCode("5678", KernelCategory.VIDEO)
        vault.categoryLeft(KernelCategory.VIDEO)

        clock.now -= 600_000
        clock.elapsed += 30_000
        assertThat(vault.graceLeftMs()).isEqualTo(30_000)
        vault.expireCategoryGrace()
        assertThat(vault.isReadable(KernelCategory.VIDEO)).isTrue()

        clock.elapsed += 30_000
        vault.expireCategoryGrace()
        assertThat(vault.isReadable(KernelCategory.VIDEO)).isFalse()
    }

    @Test
    fun `l'écho de sa propre action ne referme rien, celui d'un autre appareil verrouille`() = runTest {
        val gateway = FakeGateway()
        val vault = vault(gateway)
        vault.create("1234")
        vault.setOwnCode("5678", KernelCategory.VIDEO)
        val ours = gateway.origins.last()

        assertThat(vault.stateChanged(KernelStateEvent("category-code-changed", ours))).isNull()
        assertThat(vault.isReadable(KernelCategory.IMAGE)).isTrue()

        vault.stateChanged(KernelStateEvent("category-code-changed", "ailleurs"))?.join()
        assertThat(vault.isReadable(KernelCategory.IMAGE)).isFalse()
    }

    @Test
    fun `un élément de plusieurs parts se range et se relit à l'identique, parts lues en parallèle`() = runTest {
        val gateway = FakeGateway()
        val vault = vault(gateway)
        vault.create("1234")
        val video = ByteArray((KernelCrypto.SEGMENT_SIZE * KernelCrypto.SEGMENTS_PER_PART * 2 + 17).toInt()) { (it % 253).toByte() }
        vault.library.add(incoming(video, KernelCategory.VIDEO, "clip.mp4"))
        val entry = vault.library.state.value.entries.getValue(KernelCategory.VIDEO).single()
        assertThat(entry.row.partCount).isEqualTo(3)
        val progress = mutableListOf<Double>()

        val read = vault.library.content(entry) { progress += it }

        assertThat(read).isEqualTo(video)
        assertThat(progress.last()).isEqualTo(1.0)
        assertThat(progress.dropLast(1).all { it <= 0.9 }).isTrue()
    }

    @Test
    fun `sortir pendant une lecture ne remet rien à l'appelant`() = runTest {
        val gateway = FakeGateway()
        val vault = vault(gateway)
        vault.create("1234")
        vault.library.add(incoming(ByteArray(10)))
        val entry = vault.library.state.value.entries.getValue(KernelCategory.IMAGE).single()
        gateway.onDownloadPart = { vault.leave() }

        val result = runCatching { vault.library.content(entry) }

        assertThat(result.exceptionOrNull()).isInstanceOf(KernelLeftDuringOperation::class.java)
    }

    @Test
    fun `tout se déchiffre dès le code, page après page, et Récents ne montre que photos et vidéos`() = runTest {
        val gateway = FakeGateway(pageSize = 2)
        val vault = vault(gateway)
        vault.create("1234")
        repeat(5) { vault.library.add(incoming(byteArrayOf(it.toByte()), KernelCategory.IMAGE, "p$it.jpg")) }
        vault.library.add(incoming(byteArrayOf(9), KernelCategory.VIDEO, "v.mp4"))
        vault.library.add(incoming(byteArrayOf(8), KernelCategory.DOCUMENT, "d.pdf"))
        vault.leave().join()

        vault.unlock("1234", warmsRecents = true)
        vault.library.decodeEverything()

        val entries = vault.library.state.value.entries
        assertThat(entries.getValue(KernelCategory.IMAGE)).hasSize(5)
        assertThat(entries.getValue(KernelCategory.DOCUMENT)).hasSize(1)
        assertThat(vault.library.recents().map { it.manifest.name })
            .containsExactly("v.mp4", "p4.jpg", "p3.jpg", "p2.jpg", "p1.jpg", "p0.jpg").inOrder()
    }

    @Test
    fun `envoyer annonce chaque pièce sur-le-champ, sans confirmation, puis remet son contenu`() = runTest {
        val vault = vault()
        vault.create("1234")
        vault.library.add(incoming(byteArrayOf(1, 1), name = "a.jpg"))
        vault.library.add(incoming(byteArrayOf(2, 2), name = "b.jpg"))
        val picked = vault.library.state.value.entries.getValue(KernelCategory.IMAGE)
        val events = mutableListOf<KernelPickEvent>()

        val job = vault.library.send(picked, nameOf = { it.name }) { events += it }
        assertThat(events.filterIsInstance<KernelPickEvent.Started>().map { it.name }).containsExactly("b.jpg", "a.jpg").inOrder()
        job.join()

        val delivered = events.filterIsInstance<KernelPickEvent.Delivered>()
        assertThat(delivered.map { it.name }).containsExactly("a.jpg", "b.jpg")
        assertThat(delivered.first { it.name == "a.jpg" }.data).isEqualTo(byteArrayOf(1, 1))
    }

    /** #26578 : la copie part sous le nom que la personne voit dans le Kernel, de l'annonce à la remise. */
    @Test
    fun `envoyer fait partir chaque pièce sous le nom montré`() = runTest {
        val vault = vault()
        vault.create("1234")
        vault.library.add(incoming(byteArrayOf(1), name = "3A3871B0-3DB8-4C5D-A42A-24E6E49FC1D0.jpg"))
        vault.library.add(incoming(byteArrayOf(2), name = "plage.jpg"))
        val picked = vault.library.state.value.entries.getValue(KernelCategory.IMAGE)
        val events = mutableListOf<KernelPickEvent>()

        vault.library.send(picked, nameOf = { KernelNameLaw.shown(it.name, it.mimeType) { "Photo du jour" } }) { events += it }.join()

        assertThat(events.filterIsInstance<KernelPickEvent.Started>().map { it.name }).containsExactly("plage.jpg", "Photo du jour.jpg").inOrder()
        assertThat(events.filterIsInstance<KernelPickEvent.Delivered>().map { it.name }).containsExactly("plage.jpg", "Photo du jour.jpg")
    }

    @Test
    fun `la destruction exige le mot de passe du compte`() = runTest {
        val vault = vault()
        vault.create("1234")

        assertThat(vault.destroy("faux")).isFalse()
        assertThat(vault.state.value.lastError).isEqualTo(KernelProblem.PASSWORD)
        assertThat(vault.destroy("pw")).isTrue()
        assertThat(vault.state.value.phase).isEqualTo(KernelPhase.Intro)
    }

    private companion object {
        /** 3000-01-01, après l'échéance que [FakeGateway] accorde. */
        const val AFTER_EXPIRY = 32_503_680_000_000L
    }

    /** #24641 : un lot ne relit chaque dossier et l'état qu'une fois, à la fin ; un dossier déjà lu voit chaque élément paraître. */
    @Test
    fun `un lot montre chaque ajout aussitôt et ne relit qu'à la fin`() = runTest {
        val gateway = FakeGateway()
        val vault = vault(gateway)
        vault.create("1234")
        vault.library.loadEntries(KernelCategory.IMAGE)
        val reads = mutableListOf<KernelCategory?>()
        gateway.onItems = { reads += it }
        gateway.onStatus = { reads += null }
        fun shown(category: KernelCategory) = vault.library.state.value.entries[category]?.map { it.manifest.name }

        assertThat(vault.library.add(incoming(ByteArray(8), name = "a.jpg"), relists = false)).isTrue()
        assertThat(shown(KernelCategory.IMAGE)).containsExactly("a.jpg")
        assertThat(vault.library.add(incoming(ByteArray(8), name = "b.jpg"), relists = false)).isTrue()
        assertThat(shown(KernelCategory.IMAGE)).containsExactly("b.jpg", "a.jpg").inOrder()
        assertThat(vault.library.add(incoming(ByteArray(8), KernelCategory.VIDEO, "v.mp4"), relists = false)).isTrue()
        assertThat(shown(KernelCategory.VIDEO)).isNull()
        assertThat(reads).isEmpty()

        vault.library.relist(setOf(KernelCategory.VIDEO, KernelCategory.IMAGE))
        assertThat(reads).containsExactly(KernelCategory.IMAGE, KernelCategory.VIDEO, null)
        assertThat(shown(KernelCategory.VIDEO)).containsExactly("v.mp4")

        reads.clear()
        vault.leave().join()
        vault.library.relist(setOf(KernelCategory.IMAGE))
        assertThat(reads).doesNotContain(KernelCategory.IMAGE)
    }
}
