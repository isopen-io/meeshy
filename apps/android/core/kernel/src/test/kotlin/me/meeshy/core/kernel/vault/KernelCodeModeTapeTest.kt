package me.meeshy.core.kernel.vault

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import me.meeshy.core.kernel.KernelPlainSource
import me.meeshy.core.kernel.kept.KernelKeptComposition
import me.meeshy.core.kernel.kept.KernelKeptDraft
import me.meeshy.core.kernel.kept.keptMessage
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.service.KernelOpenings
import me.meeshy.core.kernel.service.KernelService
import org.junit.Test

/**
 * LA BANDE TÉMOIN DU MODE CODE (#25158, § 9.3) : ce que l'appareil demandait à la passerelle pour un ajout AVANT qu'on
 * puisse ajouter sans code, enregistré sur le parcours d'alors. Le réglage « Demander le code à chaque ajout » doit la
 * rejouer à la requête près. Ces listes ne se remettent pas à jour pour faire passer un lot. Un seul ordre a changé
 * depuis, dans les deux modes : l'état se lit avant chaque code, et plus après (#26547).
 */
@OptIn(ExperimentalCoroutinesApi::class)
class KernelCodeModeTapeTest {

    /** Une seule app lancée pour tout le parcours : ce que dit la première ouverture (#22782) a ses témoins dans `KernelOpeningsTest`. */
    private val openings = KernelOpenings()

    private fun TestScope.vault(gateway: KernelWireGateway): KernelVault =
        KernelVault(KernelService(gateway, openings = openings), FakeOpaque(), scope = this as CoroutineScope, clock = { NOW }, crypto = UnconfinedTestDispatcher(testScheduler))

    /** Le même parcours, réglage activé, sur une passerelle qui sert l'ajout sans code. */
    private suspend fun TestScope.codeOnAdd(ownCode: KernelCategory? = null): KernelWireGateway = gateway(ownCode).also { gateway ->
        gateway.deposits = KernelWireGateway.Deposits()
        val owner = vault(gateway)
        owner.unlock(CODE)
        ownCode?.let { owner.unlock(OWN, it) }
        owner.deposits.settled()
        assertThat(owner.deposits.setRequiresCode(true)).isTrue()
        owner.leave().join()
        gateway.tape.clear()
    }

    private suspend fun TestScope.gateway(ownCode: KernelCategory? = null): KernelWireGateway {
        val gateway = KernelWireGateway()
        val owner = vault(gateway)
        owner.create(CODE)
        ownCode?.let { owner.setOwnCode(OWN, it) }
        owner.leave().join()
        gateway.tape.clear()
        return gateway
    }

    private fun incoming(category: KernelCategory = KernelCategory.IMAGE) =
        KernelIncoming(KernelPlainSource.of(ByteArray(2_000) { it.toByte() }), "photo.jpg", "image/jpeg", category)

    /** Le parcours de la feuille « Ajouter au Kernel » : lire la porte, ouvrir, ne garder que la clé utile, ajouter, sortir. */
    private suspend fun KernelVault.opensFor(category: KernelCategory, ownCode: Boolean = false) {
        refresh()
        assertThat(unlock(CODE)).isEqualTo(KernelUnlockOutcome.Opened)
        if (ownCode) assertThat(unlock(OWN, category)).isEqualTo(KernelUnlockOutcome.Opened)
        narrowKeys(setOf(category))
    }

    @Test
    fun `un ajout`() = runTest { add(gateway()) }

    @Test
    fun `un ajout, reglage active`() = runTest { add(codeOnAdd()) }

    private suspend fun TestScope.add(gateway: KernelWireGateway) {
        val vault = vault(gateway)

        vault.opensFor(KernelCategory.IMAGE)
        assertThat(vault.library.add(incoming())).isTrue()
        vault.leave().join()

        assertThat(gateway.tape).containsExactlyElementsIn(OPENING + added("it0", "IMAGE") + LOCK).inOrder()
    }

    @Test
    fun `un ajout dans un dossier a code propre`() = runTest { addsToOwnCode(gateway(ownCode = KernelCategory.IMAGE)) }

    @Test
    fun `un ajout dans un dossier a code propre, reglage active`() = runTest { addsToOwnCode(codeOnAdd(ownCode = KernelCategory.IMAGE)) }

    private suspend fun TestScope.addsToOwnCode(gateway: KernelWireGateway) {
        val vault = vault(gateway)

        vault.opensFor(KernelCategory.IMAGE, ownCode = true)
        assertThat(vault.library.add(incoming())).isTrue()
        vault.leave().join()

        assertThat(gateway.tape).containsExactlyElementsIn(OPENING + OPENING_FOLDER + added("it0", "IMAGE") + LOCK).inOrder()
    }

    @Test
    fun `un ajout coupe, puis repris avec le meme element`() = runTest { resumes(gateway()) }

    @Test
    fun `un ajout coupe, puis repris avec le meme element, reglage active`() = runTest { resumes(codeOnAdd()) }

    private suspend fun TestScope.resumes(gateway: KernelWireGateway) {
        val item = incoming()
        gateway.uploadsToDrop = 1
        val first = vault(gateway)
        first.opensFor(KernelCategory.IMAGE)
        assertThat(first.library.add(item)).isFalse()
        first.leave().join()

        val second = vault(gateway)
        second.opensFor(KernelCategory.IMAGE)
        assertThat(second.library.add(item)).isTrue()
        second.leave().join()

        assertThat(gateway.tape).containsExactlyElementsIn(
            OPENING + CREATE + part("it0") + LOCK + OPENING + added("it0", "IMAGE") + LOCK,
        ).inOrder()
    }

    @Test
    fun `un message garde`() = runTest { keeps(gateway()) }

    @Test
    fun `un message garde, reglage active`() = runTest { keeps(codeOnAdd()) }

    private suspend fun TestScope.keeps(gateway: KernelWireGateway) {
        val vault = vault(gateway)
        val draft = (KernelKeptDraft.compose(keptMessage(), emptyList(), "me", NOW) as KernelKeptComposition.Ready).draft

        vault.refresh()
        vault.unlock(CODE)
        assertThat(vault.kept.prepare()).isTrue()
        vault.narrowKeys(emptySet(), keepsKept = true)
        assertThat(vault.kept.keep(draft, "me") { null }).isEqualTo(KernelKeepOutcome.Kept("it0"))
        vault.leave().join()

        assertThat(gateway.tape).containsExactlyElementsIn(
            OPENING + "POST me/kernel/folders session {folder,wrappedKey}" + added("it0", "KEPT") + LOCK,
        ).inOrder()
    }

    private companion object {
        const val NOW = 1_800_000_000_000L
        const val CODE = "246813"
        const val OWN = "975318"
        const val STATUS = "GET me/kernel"
        const val CREATE = "POST me/kernel/items session {clientItemId,category,encryptedManifest,wrappedDek,cipherSize,partCount}"
        const val LOCK = "POST me/kernel/lock session {}"
        val OPENING = listOf(
            STATUS,
            STATUS,
            "POST me/kernel/unlock/start {target,startLoginRequest}",
            "POST me/kernel/unlock/finish {loginId,finishLoginRequest}",
        )
        val OPENING_FOLDER = listOf(
            STATUS,
            "POST me/kernel/unlock/start session {target,startLoginRequest}",
            "POST me/kernel/unlock/finish session {loginId,finishLoginRequest}",
        )

        fun part(id: String) = "PUT me/kernel/items/$id/parts/0 session <octets>"

        fun added(id: String, folder: String) = listOf(
            CREATE,
            part(id),
            "POST me/kernel/items/$id/commit session {}",
            "GET me/kernel/items ?category=$folder&limit=60 session",
            STATUS,
        )
    }
}
