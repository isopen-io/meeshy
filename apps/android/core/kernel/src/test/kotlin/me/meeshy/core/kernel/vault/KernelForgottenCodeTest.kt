package me.meeshy.core.kernel.vault

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.io.IOException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.meeshy.core.kernel.KernelCrypto
import me.meeshy.core.kernel.kept.KernelKeptComposition
import me.meeshy.core.kernel.kept.KernelKeptDraft
import me.meeshy.core.kernel.kept.keptMessage
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.service.KernelCategoryMode
import org.junit.Test

/** #26902 : un code de dossier oublié se remplace, ou s'enlève, avec celui du Kernel. */
@OptIn(ExperimentalCoroutinesApi::class)
class KernelForgottenCodeTest {

    private val gateway = FakeKeptGateway()
    private val base = gateway.base
    private val video = KernelCodedFolder.Media(KernelCategory.VIDEO)
    private val messages = KernelCodedFolder.Kept(KernelSeparateFolder.MESSAGES)

    private fun TestScope.vault() = KernelVault(
        gateway, FakeOpaque(), scope = this as CoroutineScope, clock = { 1_800_000_000_000L },
        crypto = UnconfinedTestDispatcher(testScheduler), openVaults = KernelOpenVaults(),
    )

    /** Un Kernel ouvert avec son seul code : Vidéos et Messages sont restés fermés sous le leur. */
    private suspend fun TestScope.opened(prepare: () -> Unit = {}): KernelVault {
        val owner = vault()
        owner.create(CODE)
        val draft = (KernelKeptDraft.compose(keptMessage("Bonjour"), emptyList(), "me", 1_800_000_000_000L) as KernelKeptComposition.Ready).draft
        owner.kept.keep(draft, "me") { null }
        assertThat(owner.setOwnCode(OWN, KernelCategory.VIDEO)).isTrue()
        assertThat(owner.apart.setCode(OWN, messages.folder)).isTrue()
        owner.leave().join()
        advanceUntilIdle()
        prepare()
        return vault().also { assertThat(it.unlock(CODE)).isEqualTo(KernelUnlockOutcome.Opened) }
    }

    private fun KernelVault.readable(folder: KernelCodedFolder) = when (folder) {
        is KernelCodedFolder.Media -> isReadable(folder.category)
        is KernelCodedFolder.Kept -> folder.folder in apart.state.value.open
    }

    private suspend fun KernelVault.unlockWith(code: String, folder: KernelCodedFolder) = when (folder) {
        is KernelCodedFolder.Media -> unlock(code, folder.category)
        is KernelCodedFolder.Kept -> unlock(code, kept = folder.folder)
    }

    @Test
    fun `le code du Kernel puis un nouveau code, et le dossier s'ouvre avec lui seul`() = runTest {
        for (folder in listOf(video, messages)) {
            val vault = opened()
            val token = vault.session()

            assertThat(vault.unlock(CODE, recover = folder)).isEqualTo(KernelUnlockOutcome.Opened)
            assertThat(vault.forgotten.proven.value).isEqualTo(folder)
            assertWithMessage("rien ne s'ouvre avant le choix").that(vault.readable(folder)).isFalse()
            assertThat(vault.session()).isEqualTo(token)

            assertThat(vault.forgotten.setCode(NEW)).isTrue()
            assertThat(vault.forgotten.proven.value).isNull()
            assertThat(vault.readable(folder)).isTrue()

            vault.leave().join()
            advanceUntilIdle()
            val next = vault().also { it.unlock(CODE) }
            assertThat(next.unlockWith(OWN, folder)).isNotEqualTo(KernelUnlockOutcome.Opened)
            assertThat(next.unlockWith(NEW, folder)).isEqualTo(KernelUnlockOutcome.Opened)
            next.leave().join()
            assertWithMessage("la copie suit le nouveau code").that(base.copies).containsKey(folder.target)
            base.hasVault = false
            gateway.apart.clear()
            gateway.rows.clear()
            gateway.folderKey = null
        }
    }

    @Test
    fun `sans code, le dossier s'ouvre avec celui du Kernel, et sa copie part`() = runTest {
        val vault = opened()

        vault.unlock(CODE, recover = video)
        assertThat(vault.forgotten.removeCode()).isEqualTo(KernelOwnCodeRemoval.Removed)

        assertThat(vault.mode(KernelCategory.VIDEO)).isEqualTo(KernelCategoryMode.INHERITED)
        assertThat(vault.isReadable(KernelCategory.VIDEO)).isTrue()
        assertThat(base.copies).doesNotContainKey("VIDEO")
        vault.leave().join()
        vault.unlock(CODE)
        assertThat(vault.isReadable(KernelCategory.VIDEO)).isTrue()
    }

    @Test
    fun `sans code, un genre a part rejoint le dossier commun, sans se montrer en chemin`() = runTest {
        val vault = opened()
        vault.unlock(CODE, recover = messages)
        var shownOnTheWay = false
        gateway.onMove = { shownOnTheWay = shownOnTheWay || vault.readable(messages) }

        assertThat(vault.forgotten.removeCode()).isEqualTo(KernelOwnCodeRemoval.Removed)

        assertThat(shownOnTheWay).isFalse()
        assertThat(gateway.placeOf("k0")).isEqualTo("KEPT")
        assertThat(vault.state.value.status!!.hasOwnCode(messages.folder)).isFalse()
    }

    @Test
    fun `un genre qui ne se vide pas garde son code, et se referme`() = runTest {
        val vault = opened()
        vault.unlock(CODE, recover = messages)
        gateway.onMove = { throw IOException("coupure") }

        assertThat(vault.forgotten.removeCode()).isInstanceOf(KernelOwnCodeRemoval.Refused::class.java)

        assertThat(vault.readable(messages)).isFalse()
        assertThat(vault.ring.separateKey(messages.folder)).isNull()
        assertThat(vault.state.value.status!!.hasOwnCode(messages.folder)).isTrue()
        gateway.onMove = {}
        assertWithMessage("on peut recommencer sans redonner le code").that(vault.forgotten.removeCode()).isEqualTo(KernelOwnCodeRemoval.Removed)
    }

    @Test
    fun `le code du Kernel, faux, se compte pour de vrai`() = runTest {
        val vault = opened()

        val outcome = vault.unlock(OWN, recover = video)

        assertThat((outcome as KernelUnlockOutcome.Wrong).info.failures).isEqualTo(1)
        assertThat(base.failures).isEqualTo(1)
        assertThat(vault.forgotten.proven.value).isNull()
        assertThat(vault.isOpen).isTrue()

        base.failures = 9
        assertThat(vault.unlock(OWN, recover = video)).isEqualTo(KernelUnlockOutcome.LastTry)
        assertThat(base.failures).isEqualTo(9)
    }

    @Test
    fun `un dossier d'avant depose sa copie a sa premiere ouverture, et se recupere ensuite`() = runTest {
        for (folder in listOf(video, messages)) {
            val vault = opened { base.copies.clear() }
            assertThat(vault.state.value.status!!.recoverable(folder.target)).isFalse()
            assertThat(vault.unlock(CODE, recover = folder)).isEqualTo(KernelUnlockOutcome.Failed(KernelProblem.FOLDER_NOT_RECOVERABLE))
            assertThat(vault.isOpen).isTrue()

            assertThat(vault.unlockWith(OWN, folder)).isEqualTo(KernelUnlockOutcome.Opened)
            advanceUntilIdle()

            assertThat(vault.state.value.status!!.recoverable(folder.target)).isTrue()
            assertThat(vault.unlock(CODE, recover = folder)).isEqualTo(KernelUnlockOutcome.Opened)
            assertThat(vault.forgotten.setCode(NEW)).isTrue()
            vault.leave().join()
            base.hasVault = false
            gateway.apart.clear()
            gateway.rows.clear()
            gateway.folderKey = null
        }
    }

    @Test
    fun `une copie abimee, ou d'un autre coffre, ne rend aucune cle`() = runTest {
        val vault = opened { base.copies["VIDEO"] = KernelCrypto.sealRecoveryKey(KernelCrypto.randomKey(), KernelCrypto.randomKey(), "VIDEO", 1) }

        assertThat(vault.unlock(CODE, recover = video)).isEqualTo(KernelUnlockOutcome.Failed(KernelProblem.FOLDER_NOT_RECOVERABLE))
        assertThat(vault.forgotten.proven.value).isNull()
        assertThat(vault.forgotten.setCode(NEW)).isFalse()
    }

    @Test
    fun `renoncer, sortir ou reduire les cles efface celle du dossier`() = runTest {
        val exits: Map<String, suspend (KernelVault) -> Unit> = mapOf(
            "renoncer" to { it.forgotten.forget() },
            "sortir" to { it.leave().join() },
            "reduire" to { it.narrowKeys(emptySet()) },
        )
        val vault = opened()
        for ((what, exit) in exits) {
            if (!vault.ring.hasMasterKey()) vault.unlock(CODE)
            assertWithMessage(what).that(vault.unlock(CODE, recover = video)).isEqualTo(KernelUnlockOutcome.Opened)

            exit(vault)

            assertWithMessage(what).that(vault.forgotten.proven.value).isNull()
            assertWithMessage(what).that(vault.forgotten.setCode(NEW)).isFalse()
        }
    }

    @Test
    fun `l'ecran part pendant l'essai, la cle ne revient pas en memoire`() = runTest {
        val vault = opened()
        val answer = CompletableDeferred<Unit>()
        base.onUnlockFinish = { answer.await() }
        val attempt = async { vault.unlock(CODE, recover = video) }
        runCurrent()

        vault.forgotten.forget()
        answer.complete(Unit)

        assertThat(attempt.await()).isEqualTo(KernelUnlockOutcome.Failed(KernelProblem.LOCKED))
        assertThat(vault.forgotten.proven.value).isNull()
        assertThat(vault.isOpen).isTrue()
    }

    @Test
    fun `Kernel ferme, rien ne part`() = runTest {
        val vault = opened()
        vault.leave().join()
        val known = base.tries

        assertThat(vault.unlock(CODE, recover = video)).isEqualTo(KernelUnlockOutcome.Failed(KernelProblem.LOCKED))
        assertThat(base.tries).isEqualTo(known)
    }

    /** Une passerelle d'avant #26902 ouvre une session neuve sans rien rendre : elle se referme, la nôtre reste. */
    @Test
    fun `une passerelle plus ancienne n'ouvre rien de plus`() = runTest {
        val vault = opened { base.recovers = false }
        val token = vault.session()

        assertThat(vault.unlock(CODE, recover = video)).isEqualTo(KernelUnlockOutcome.Failed(KernelProblem.FOLDER_NOT_RECOVERABLE))

        assertThat(vault.session()).isEqualTo(token)
        assertThat(base.revoked.last()).isNotEqualTo(token)
    }

    private companion object {
        const val CODE = "246813"
        const val OWN = "975318"
        const val NEW = "864209"
    }
}
