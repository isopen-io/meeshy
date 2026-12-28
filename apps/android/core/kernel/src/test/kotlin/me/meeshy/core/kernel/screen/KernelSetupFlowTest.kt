package me.meeshy.core.kernel.screen

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import me.meeshy.core.kernel.service.KernelCategory
import org.junit.Test

/** L'assistant de création (#23918, #23876), miroir de `KernelSetupFlowTests` d'iOS. */
class KernelSetupFlowTest {

    private val solid = "k7m2p9xa"

    private fun atCode(kind: KernelCodeKind = KernelCodeKind.ALPHANUMERIC) = KernelSetupFlow().start().chooseKind(kind).continueFromKind()

    private fun atConfirm() = atCode().typed(solid).submitCode(emptyList())

    private fun atConsent() = atConfirm().confirm(solid)

    private fun atCategories() = atConsent().accept(true).acceptConsent()

    @Test
    fun `la creation passe par le type, le code, la confirmation, l'accord et les dossiers`() {
        assertThat(KernelSetupFlow().step).isEqualTo(KernelSetupStep.Welcome)
        assertThat(KernelSetupFlow().start().step).isEqualTo(KernelSetupStep.CodeKind)
        assertThat(atCode().step).isEqualTo(KernelSetupStep.CreateCode)
        assertThat(atConfirm().step).isEqualTo(KernelSetupStep.ConfirmCode)
        assertThat(atConsent().step).isEqualTo(KernelSetupStep.Consent)
        assertThat(atCategories().step).isEqualTo(KernelSetupStep.Categories)
        assertThat(atCategories().finishCategories().step).isEqualTo(KernelSetupStep.Creating)
        assertThat(atCategories().finishCategories().created().step).isEqualTo(KernelSetupStep.Ready)
    }

    @Test
    fun `cinq etapes sont numerotees, les autres ecrans ne le sont pas`() {
        val numbered = listOf(KernelSetupFlow().start(), atCode(), atConfirm(), atConsent(), atCategories()).map { it.stepNumber }

        assertThat(numbered).containsExactly(1, 2, 3, 4, 5).inOrder()
        assertThat(atCategories().toggle(KernelCategory.VIDEO).finishCategories().stepNumber).isEqualTo(KernelSetupFlow.TOTAL_STEPS)
        assertThat(atCategories().finishCategories().creationFailed().stepNumber).isEqualTo(KernelSetupFlow.TOTAL_STEPS)
        assertThat(KernelSetupFlow().stepNumber).isNull()
        assertThat(atCategories().finishCategories().stepNumber).isNull()
    }

    @Test
    fun `un code different a la confirmation laisse sur la confirmation, avec son message`() {
        val refused = atConfirm().confirm("k7m2p9xb")

        assertThat(refused.step).isEqualTo(KernelSetupStep.ConfirmCode)
        assertThat(refused.mismatch).isTrue()
        assertThat(refused.confirm(solid).step).isEqualTo(KernelSetupStep.Consent)
        assertThat(refused.confirm(solid).mismatch).isFalse()
    }

    @Test
    fun `un code qui rompt une regle ne passe pas`() {
        for (code in listOf("marie1", "abcdef", "azertyui")) {
            assertWithMessage(code).that(atCode().typed(code).submitCode(emptyList()).step).isEqualTo(KernelSetupStep.CreateCode)
        }
        assertThat(atCode().typed("martin2024").submitCode(listOf("Martin")).step).isEqualTo(KernelSetupStep.CreateCode)
    }

    @Test
    fun `changer de type de code efface le code tape, garder le meme ne perd rien`() {
        val typed = atCode().typed(solid)

        assertThat(typed.chooseKind(KernelCodeKind.ALPHANUMERIC).draft).isEqualTo(solid)
        assertThat(typed.chooseKind(KernelCodeKind.DIGITS).draft).isEmpty()
    }

    @Test
    fun `recommencer efface le code et revient a sa saisie`() {
        val restarted = atConfirm().confirm("autre").restart()

        assertThat(restarted.step).isEqualTo(KernelSetupStep.CreateCode)
        assertThat(restarted.draft).isEmpty()
        assertThat(restarted.code).isNull()
        assertThat(restarted.mismatch).isFalse()
    }

    @Test
    fun `rien n'avance sans l'accord`() {
        assertThat(atConsent().acceptConsent().step).isEqualTo(KernelSetupStep.Consent)
    }

    @Test
    fun `le retour ne perd rien de ce qui a ete choisi`() {
        assertThat(KernelSetupFlow().start().back().step).isEqualTo(KernelSetupStep.Welcome)
        assertThat(atCode().back().step).isEqualTo(KernelSetupStep.CodeKind)
        for (flow in listOf(atConfirm(), atConsent())) {
            assertThat(flow.back().step).isEqualTo(KernelSetupStep.CreateCode)
            assertThat(flow.back().draft).isEqualTo(solid)
        }
        assertThat(atCategories().back().step).isEqualTo(KernelSetupStep.Consent)
        assertThat(atCategories().back().acceptedNoRecovery).isTrue()
        val failed = atCategories().toggle(KernelCategory.IMAGE).toggle(KernelCategory.IMAGE).finishCategories().creationFailed()
        assertThat(failed.back().step).isEqualTo(KernelSetupStep.Categories)
    }

    @Test
    fun `on ne revient pas d'une creation, ni d'un Kernel deja cree`() {
        val creating = atCategories().finishCategories()
        val pending = creating.created(mapOf(KernelCategory.VIDEO to "975318"), applied = 0)

        for (flow in listOf(KernelSetupFlow(), creating, creating.created(), pending)) {
            assertThat(flow.canGoBack).isFalse()
            assertThat(flow.back()).isEqualTo(flow)
        }
    }

    @Test
    fun `chaque dossier choisi demande son code, puis sa confirmation, avant la creation`() {
        val images = atCategories().toggle(KernelCategory.VIDEO).toggle(KernelCategory.IMAGE).finishCategories()
        assertThat(images.step).isEqualTo(KernelSetupStep.CategoryCode(KernelCategory.IMAGE))

        val confirm = images.submitCategoryCode("975318")
        assertThat(confirm.step).isEqualTo(KernelSetupStep.CategoryConfirm(KernelCategory.IMAGE))

        val videos = confirm.confirmCategoryCode("975318")
        assertThat(videos.step).isEqualTo(KernelSetupStep.CategoryCode(KernelCategory.VIDEO))

        val creating = videos.submitCategoryCode("864209").confirmCategoryCode("864209")
        assertThat(creating.step).isEqualTo(KernelSetupStep.Creating)
        assertThat(creating.categoryCodes).containsExactly(KernelCategory.IMAGE, "975318", KernelCategory.VIDEO, "864209")
    }

    @Test
    fun `le code d'un dossier suit la regle du Kernel, et deux codes differents le redemandent`() {
        val images = atCategories().toggle(KernelCategory.IMAGE).finishCategories()

        assertThat(images.categoryRejection("123456")).isEqualTo(KernelCodeRejection.SEQUENCE)
        assertThat(images.submitCategoryCode("123456").step).isEqualTo(KernelSetupStep.CategoryCode(KernelCategory.IMAGE))

        val refused = images.submitCategoryCode("975318").confirmCategoryCode("975319")
        assertThat(refused.step).isEqualTo(KernelSetupStep.CategoryCode(KernelCategory.IMAGE))
        assertThat(refused.mismatch).isTrue()
        assertThat(refused.categoryCodes).isEmpty()
    }

    @Test
    fun `retirer un dossier oublie son code, passer les oublie tous`() {
        val chosen = atCategories().toggle(KernelCategory.IMAGE).finishCategories().submitCategoryCode("975318").confirmCategoryCode("975318")
            .creationFailed().back()

        assertThat(chosen.toggle(KernelCategory.IMAGE).categoryCodes).isEmpty()
        val skipped = chosen.skipCategories()
        assertThat(skipped.step).isEqualTo(KernelSetupStep.Creating)
        assertThat(skipped.ownCode).isEmpty()
        assertThat(skipped.categoryCodes).isEmpty()
    }

    @Test
    fun `une creation manquee garde le code pour reessayer, une creation faite l'efface`() {
        val failed = atCategories().finishCategories().creationFailed()
        assertThat(failed.step).isEqualTo(KernelSetupStep.Interrupted)
        assertThat(failed.code).isEqualTo(solid)
        assertThat(failed.retry().step).isEqualTo(KernelSetupStep.Creating)

        val done = failed.retry().created()
        assertThat(done.code).isNull()
        assertThat(done.draft).isEmpty()
    }

    @Test
    fun `des codes de dossier pas encore poses ne disent jamais pret`() {
        val chosen = atCategories().toggle(KernelCategory.IMAGE).toggle(KernelCategory.VIDEO).finishCategories()
            .submitCategoryCode("975318").confirmCategoryCode("975318").submitCategoryCode("864209").confirmCategoryCode("864209")
        val pending = chosen.created(mapOf(KernelCategory.VIDEO to "864209"), applied = 1)

        assertThat(pending.step).isEqualTo(KernelSetupStep.OwnCodesPending)
        assertThat(pending.appliedOwn).isEqualTo(1)
        val posed = pending.created(emptyMap(), applied = 1)
        assertThat(posed.step).isEqualTo(KernelSetupStep.Ready)
        assertThat(posed.appliedOwn).isEqualTo(2)

        val kept = pending.abandonOwnCodes()
        assertThat(kept.step).isEqualTo(KernelSetupStep.Ready)
        assertThat(kept.categoryCodes).isEmpty()
        assertThat(kept.ownCode).containsExactly(KernelCategory.IMAGE)
    }

    @Test
    fun `une issue de creation qui arrive hors de la creation ne deplace rien`() {
        assertThat(atConfirm().creationFailed()).isEqualTo(atConfirm())
        assertThat(atConfirm().created()).isEqualTo(atConfirm())
    }

    @Test
    fun `aucun code ne se lit dans la description de l'assistant`() {
        val flow = atCategories().toggle(KernelCategory.IMAGE).finishCategories().submitCategoryCode("975318").confirmCategoryCode("975318")

        assertThat(flow.toString()).doesNotContain(solid)
        assertThat(flow.toString()).doesNotContain("975318")
    }

    @Test
    fun `la presentation se tourne page a page, puis la creation commence`() {
        val second = KernelSetupFlow().continueIntro()
        assertThat(second.introPage).isEqualTo(KernelIntroPage.ADDING)
        assertThat(second.step).isEqualTo(KernelSetupStep.Welcome)

        val last = KernelSetupFlow().showIntroPage(KernelIntroPage.DEFENSE)
        assertThat(last.continueIntro().step).isEqualTo(KernelSetupStep.CodeKind)
        assertThat(last.continueIntro().back().introPage).isEqualTo(KernelIntroPage.DEFENSE)
        assertThat(atCode().showIntroPage(KernelIntroPage.PURPOSE)).isEqualTo(atCode())
    }
}
