package me.meeshy.core.kernel.vault

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.meeshy.core.kernel.screen.KernelCodeKind
import me.meeshy.core.kernel.screen.KernelSetupFlow
import me.meeshy.core.kernel.screen.KernelSetupStep
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.service.KernelCategoryMode
import org.junit.Test

/**
 * #23918 — l'assistant vit avec le coffre, donc avec le ViewModel : une recréation de l'écran ne perd pas l'étape, une
 * sortie ne perd que ce qui n'est pas encore en création. Rien n'en passe par un Bundle ni par le disque.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class KernelSetupAssistantTest {

    private fun TestScope.vault(gateway: FakeGateway) =
        KernelVault(gateway, FakeOpaque(), scope = this as CoroutineScope, clock = { 1_800_000_000_000L },
            crypto = UnconfinedTestDispatcher(testScheduler))

    private fun toConfirm(flow: KernelSetupFlow) =
        flow.start().chooseKind(KernelCodeKind.DIGITS).continueFromKind().typed(CODE).submitCode(emptyList())

    private fun toCategories(flow: KernelSetupFlow) = toConfirm(flow).confirm(CODE).accept(true).acceptConsent()

    private fun withVideoCode(flow: KernelSetupFlow) =
        toCategories(flow).toggle(KernelCategory.VIDEO).finishCategories().submitCategoryCode(OWN).confirmCategoryCode(OWN)

    private val KernelVault.step get() = setup.flow.value.step

    @Test
    fun `une recreation de l'ecran ne perd pas l'etape`() = runTest {
        val vault = vault(FakeGateway())
        vault.refresh()
        vault.setup.update(::toConfirm)

        vault.screenLeft(isRecreating = true)
        advanceUntilIdle()

        assertThat(vault.step).isEqualTo(KernelSetupStep.ConfirmCode)
        assertThat(vault.setup.inProgress).isTrue()
        assertThat(vault.setup.flow.value.confirm(CODE).step).isEqualTo(KernelSetupStep.Consent)
    }

    @Test
    fun `la creation va au bout, l'ecran qui l'a lancee parti, et le dit`() = runTest {
        val gateway = FakeGateway()
        val vault = vault(gateway)
        vault.setup.update { toCategories(it).finishCategories() }
        val network = CompletableDeferred<Unit>()

        val screen = launch { vault.setup.startCreation { code, kind -> network.await(); vault.create(code, kind) } }
        runCurrent()
        screen.cancel()
        assertThat(vault.step).isEqualTo(KernelSetupStep.Creating)
        network.complete(Unit)
        advanceUntilIdle()

        assertThat(gateway.hasVault).isTrue()
        assertThat(vault.step).isEqualTo(KernelSetupStep.Ready)
        assertThat(vault.setup.flow.value.code).isNull()
    }

    @Test
    fun `la creation declare la forme de code choisie`() = runTest {
        val gateway = FakeGateway()
        val vault = vault(gateway)
        vault.setup.update { toCategories(it).finishCategories() }

        vault.setup.startCreation(vault::create)
        advanceUntilIdle()

        assertThat(gateway.codeKinds).containsExactly("VAULT" to KernelCodeKind.DIGITS)
    }

    @Test
    fun `l'ecran recree pendant la creation n'en lance pas une seconde`() = runTest {
        val vault = vault(FakeGateway())
        vault.setup.update { toCategories(it).finishCategories() }
        val network = CompletableDeferred<Unit>()
        var created = 0
        val create: suspend (String, KernelCodeKind?) -> KernelCreateOutcome = { code, kind -> created += 1; network.await(); vault.create(code, kind) }

        vault.setup.startCreation(create)
        runCurrent()
        vault.setup.startCreation(create)
        network.complete(Unit)
        advanceUntilIdle()

        assertThat(created).isEqualTo(1)
    }

    @Test
    fun `rien ne se cree tant qu'on n'y est pas`() = runTest {
        val vault = vault(FakeGateway())
        var created = 0

        vault.setup.startCreation { _, _ -> created += 1; KernelCreateOutcome.CREATED }
        vault.setup.update(::toConfirm)
        vault.setup.startCreation { _, _ -> created += 1; KernelCreateOutcome.CREATED }
        advanceUntilIdle()

        assertThat(created).isEqualTo(0)
    }

    @Test
    fun `une creation manquee se reessaie avec le meme code`() = runTest {
        val gateway = FakeGateway()
        val vault = vault(gateway)
        vault.setup.update { toCategories(it).finishCategories() }
        vault.setup.startCreation { _, _ -> KernelCreateOutcome.FAILED }
        advanceUntilIdle()
        assertThat(vault.step).isEqualTo(KernelSetupStep.Interrupted)

        vault.setup.update { it.retry() }
        vault.setup.startCreation(vault::create)
        advanceUntilIdle()

        assertThat(gateway.records["VAULT"]).isEqualTo("rec:$CODE")
        assertThat(vault.step).isEqualTo(KernelSetupStep.Ready)
    }

    @Test
    fun `une reponse perdue relit l'etat - cree ou non, l'assistant dit ce qui est`() = runTest {
        val gateway = FakeGateway()
        val created = vault(gateway)
        created.setup.update { toCategories(it).finishCategories() }
        created.setup.startCreation { code, kind -> created.create(code, kind); created.leave(); KernelCreateOutcome.UNCONFIRMED }
        advanceUntilIdle()
        assertThat(created.state.value.phase).isInstanceOf(KernelPhase.Locked::class.java)
        assertThat(created.setup.inProgress).isFalse()

        val absent = vault(FakeGateway())
        absent.setup.update { toCategories(it).finishCategories() }
        absent.setup.startCreation { _, _ -> KernelCreateOutcome.UNCONFIRMED }
        advanceUntilIdle()
        assertThat(absent.step).isEqualTo(KernelSetupStep.Interrupted)
        assertThat(absent.state.value.creationUnconfirmed).isFalse()
    }

    @Test
    fun `le code propre d'un dossier est pose des la creation`() = runTest {
        val gateway = FakeGateway()
        val vault = vault(gateway)
        vault.setup.update(::withVideoCode)

        vault.setup.startCreation(vault::create)
        advanceUntilIdle()

        assertThat(vault.mode(KernelCategory.VIDEO)).isEqualTo(KernelCategoryMode.OWN_CODE)
        assertThat(vault.mode(KernelCategory.IMAGE)).isEqualTo(KernelCategoryMode.INHERITED)
        assertThat(vault.step).isEqualTo(KernelSetupStep.Ready)
        assertThat(vault.setup.flow.value.appliedOwn).isEqualTo(1)
    }

    @Test
    fun `sorti pendant la creation, le code du dossier attend l'ouverture puis se pose`() = runTest {
        val vault = vault(FakeGateway())
        vault.setup.update(::withVideoCode)
        vault.setup.startCreation { code, kind -> vault.leave(); vault.create(code, kind).also { vault.leave() }; KernelCreateOutcome.CREATED_BUT_LOCKED }
        advanceUntilIdle()
        assertThat(vault.step).isEqualTo(KernelSetupStep.OwnCodesPending)
        vault.setup.applyPendingCodes()
        advanceUntilIdle()
        assertThat(vault.step).isEqualTo(KernelSetupStep.OwnCodesPending)

        vault.unlock(CODE)
        vault.setup.applyPendingCodes()
        advanceUntilIdle()

        assertThat(vault.mode(KernelCategory.VIDEO)).isEqualTo(KernelCategoryMode.OWN_CODE)
        assertThat(vault.step).isEqualTo(KernelSetupStep.Ready)
        assertThat(vault.setup.flow.value.categoryCodes).isEmpty()
    }

    @Test
    fun `un Kernel cree mais referme rend sa porte, pas un pret qui mentirait`() = runTest {
        val vault = vault(FakeGateway())
        vault.setup.update { toCategories(it).finishCategories() }
        vault.setup.startCreation(vault::create)
        advanceUntilIdle()
        vault.setup.settle()
        assertThat(vault.step).isEqualTo(KernelSetupStep.Ready)

        vault.wentToBackground()
        advanceUntilIdle()
        vault.setup.settle()

        assertThat(vault.setup.inProgress).isFalse()
    }

    @Test
    fun `finir oublie tout ce qui a ete tape`() = runTest {
        val vault = vault(FakeGateway())
        vault.setup.update(::toConfirm)

        vault.setup.finish()

        assertThat(vault.setup.flow.value).isEqualTo(KernelSetupFlow())
        assertThat(vault.setup.inProgress).isFalse()
    }

    private companion object {
        const val CODE = "849273"
        const val OWN = "975318"
    }

    @Test
    fun `quitter le Kernel oublie le code choisi, a chaque etape d'avant la creation`() = runTest {
        val steps: List<(KernelSetupFlow) -> KernelSetupFlow> = listOf(::toConfirm, ::toCategories, { toCategories(it).toggle(KernelCategory.VIDEO).finishCategories() })
        steps.forEach { step ->
            val vault = vault(FakeGateway())
            vault.setup.update(step)

            vault.leave().join()

            assertThat(vault.setup.flow.value).isEqualTo(KernelSetupFlow())
        }
    }

    @Test
    fun `changer d'onglet oublie le code choisi, seule une recreation de l'ecran le garde`() = runTest {
        val vault = vault(FakeGateway())
        vault.setup.update(::toConfirm)

        vault.screenLeft(isRecreating = false).join()

        assertThat(vault.setup.flow.value).isEqualTo(KernelSetupFlow())
    }

    /** Aucune clé ni aucun travail en vol : l'arrière-plan n'avait rien à verrouiller, et gardait le code tapé. */
    @Test
    fun `l'arriere-plan oublie le code choisi, meme sans rien a verrouiller`() = runTest {
        val vault = vault(FakeGateway())
        vault.setup.update(::toCategories)

        assertThat(vault.wentToBackground()).isNull()

        assertThat(vault.setup.flow.value).isEqualTo(KernelSetupFlow())
    }

    @Test
    fun `une session finie oublie l'assistant, une creation manquee ne garde pas son code`() = runTest {
        val vault = vault(FakeGateway())
        vault.setup.update { toCategories(it).finishCategories().creationFailed() }

        vault.forgetKeys()

        assertThat(vault.setup.flow.value.code).isNull()
        assertThat(vault.setup.inProgress).isFalse()
    }

    @Test
    fun `une creation en vol et des codes a poser survivent a la sortie`() = runTest {
        val creating = vault(FakeGateway())
        creating.setup.update { withVideoCode(it) }
        creating.leave().join()
        assertThat(creating.step).isEqualTo(KernelSetupStep.Creating)

        creating.setup.update { it.created(remaining = it.categoryCodes) }
        creating.leave().join()
        assertThat(creating.step).isEqualTo(KernelSetupStep.OwnCodesPending)
        assertThat(creating.setup.flow.value.categoryCodes).containsKey(KernelCategory.VIDEO)
    }

    @Test
    fun `revenir jusqu'a la presentation ne garde aucun code`() {
        var flow = toConfirm(KernelSetupFlow())
        repeat(3) { flow = flow.back() }
        assertThat(flow.step).isEqualTo(KernelSetupStep.Welcome)
        assertThat(flow.code).isNull()
        assertThat(flow.draft).isEmpty()
        assertThat(flow.kind).isEqualTo(KernelCodeKind.DIGITS)
    }
}
