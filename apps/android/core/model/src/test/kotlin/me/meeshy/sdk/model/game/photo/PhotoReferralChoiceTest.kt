package me.meeshy.sdk.model.game.photo

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.game.FlameFormKey
import me.meeshy.sdk.model.game.FlameStatus
import me.meeshy.sdk.model.game.GameFlame
import org.junit.Test

/**
 * Le lien d'invitation de la carte (iOS `GamePhotoSession`, conformité H-2 et H-8) : il se montre tant que l'utilisateur
 * ne l'a pas retiré, l'aperçu montre son emplacement quand aucun jeton n'existe encore, et rien ne sort de l'app avec un
 * emplacement ni avec un lien retiré.
 */
class PhotoReferralChoiceTest {

    private val link = "https://meeshy.me/join/abc"

    @Test
    fun `avant toute lecture la carte n offre aucun choix et ne montre aucun bandeau`() {
        val choice = PhotoReferralChoice()
        assertThat(choice.offersLinkChoice).isFalse()
        assertThat(choice.preview).isNull()
        assertThat(choice.outgoingLink).isNull()
    }

    @Test
    fun `un lien deja lu se montre sur la carte et part en texte`() {
        val choice = PhotoReferralChoice().read(link)
        assertThat(choice.offersLinkChoice).isTrue()
        assertThat(choice.preview).isEqualTo(PhotoReferralBanner.Ready(link))
        assertThat(choice.outgoingLink).isEqualTo(link)
        assertThat(choice.needsCreation).isFalse()
    }

    @Test
    fun `sans jeton l apercu montre l emplacement et rien ne sort tant que Partager ne l a pas cree`() {
        val choice = PhotoReferralChoice().read(null)
        assertThat(choice.offersLinkChoice).isTrue()
        assertThat(choice.preview).isEqualTo(PhotoReferralBanner.Placeholder)
        assertThat(choice.outgoingLink).isNull()
        assertThat(choice.needsCreation).isTrue()
    }

    @Test
    fun `Partager cree le jeton et la carte part avec le vrai lien`() {
        val choice = PhotoReferralChoice().read(null).created(link)
        assertThat(choice.preview).isEqualTo(PhotoReferralBanner.Ready(link))
        assertThat(choice.outgoingLink).isEqualTo(link)
        assertThat(choice.needsCreation).isFalse()
    }

    @Test
    fun `un refus de creation retire le bandeau et le choix, et ne se retente pas`() {
        val choice = PhotoReferralChoice().read(null).created(null)
        assertThat(choice.preview).isNull()
        assertThat(choice.offersLinkChoice).isFalse()
        assertThat(choice.needsCreation).isFalse()
        assertThat(choice.outgoingLink).isNull()
    }

    @Test
    fun `retirer le lien retire le bandeau, le texte et toute creation de jeton`() {
        val withLink = PhotoReferralChoice().read(link).withLinkOnCard(false)
        assertThat(withLink.preview).isNull()
        assertThat(withLink.outgoingLink).isNull()
        assertThat(withLink.offersLinkChoice).isTrue()

        val withoutToken = PhotoReferralChoice().read(null).withLinkOnCard(false)
        assertThat(withoutToken.needsCreation).isFalse()
        assertThat(withoutToken.preview).isNull()
    }

    @Test
    fun `remettre le lien le rend sans relire le reseau`() {
        val choice = PhotoReferralChoice().read(link).withLinkOnCard(false).withLinkOnCard(true)
        assertThat(choice.preview).isEqualTo(PhotoReferralBanner.Ready(link))
        assertThat(choice.outgoingLink).isEqualTo(link)
    }

    @Test
    fun `une seconde lecture ne remplace pas un lien deja obtenu`() {
        val choice = PhotoReferralChoice().read(null).created(link).read(null)
        assertThat(choice.outgoingLink).isEqualTo(link)
    }

    @Test
    fun `la recette du carnet dit si le lien etait sur la carte`() {
        assertThat(PhotoReferralChoice().read(link).showsLink).isTrue()
        assertThat(PhotoReferralChoice().read(null).showsLink).isFalse()
        assertThat(PhotoReferralChoice().read(link).withLinkOnCard(false).showsLink).isFalse()
    }
}

/**
 * La Flamme du bandeau (iOS `ReferralCard.Flame`, `GamePhotoSession.setFlameOnCard`, conformité H-2) : une Flamme
 * vivante se montre à côté du lien tant que l'utilisateur ne l'a pas retirée, et part avec le bandeau quand le lien est
 * retiré.
 */
class PhotoReferralFlameTest {

    private val link = "https://meeshy.me/join/abc"
    private val flame = PhotoReferralFlame(FlameFormKey.Brasier, days = 23)

    private fun served(days: Int, form: FlameFormKey?, status: FlameStatus) = GameFlame(
        days = days, form = form, bonusPercent = 0, freezes = 0, maxFreezes = 2, freezePrice = 0, relightPrice = 0,
        status = status, canRelight = false,
    )

    @Test
    fun `une Flamme vivante du bloc de jeu se montre avec sa forme et ses jours`() {
        assertThat(PhotoReferralFlame.of(served(23, FlameFormKey.Brasier, FlameStatus.Lit))).isEqualTo(flame)
        assertThat(PhotoReferralFlame.of(served(3, FlameFormKey.Braise, FlameStatus.AtRisk)))
            .isEqualTo(PhotoReferralFlame(FlameFormKey.Braise, 3))
    }

    @Test
    fun `une Flamme eteinte sans serie ou sans forme ne se montre pas`() {
        assertThat(PhotoReferralFlame.of(served(23, FlameFormKey.Brasier, FlameStatus.Out))).isNull()
        assertThat(PhotoReferralFlame.of(served(0, FlameFormKey.Braise, FlameStatus.None))).isNull()
        assertThat(PhotoReferralFlame.of(served(5, null, FlameStatus.Lit))).isNull()
    }

    @Test
    fun `la Flamme se montre sur le bandeau du lien comme sur son emplacement`() {
        val ready = PhotoReferralChoice(flame = flame).read(link)
        assertThat(ready.shownFlame).isEqualTo(flame)
        assertThat(ready.offersFlameChoice).isTrue()
        val placeholder = PhotoReferralChoice(flame = flame).read(null)
        assertThat(placeholder.shownFlame).isEqualTo(flame)
        assertThat(placeholder.offersFlameChoice).isTrue()
    }

    @Test
    fun `Ma Flamme sur la carte la retire d un geste et la remet sans toucher au lien`() {
        val removed = PhotoReferralChoice(flame = flame).read(link).withFlameOnCard(false)
        assertThat(removed.shownFlame).isNull()
        assertThat(removed.offersFlameChoice).isTrue()
        assertThat(removed.outgoingLink).isEqualTo(link)
        assertThat(removed.withFlameOnCard(true).shownFlame).isEqualTo(flame)
    }

    @Test
    fun `sans lien la Flamme part avec le bandeau et son choix ne se propose plus`() {
        val withoutLink = PhotoReferralChoice(flame = flame).read(link).withLinkOnCard(false)
        assertThat(withoutLink.shownFlame).isNull()
        assertThat(withoutLink.offersFlameChoice).isFalse()
        assertThat(PhotoReferralChoice(flame = flame).shownFlame).isNull()
        assertThat(PhotoReferralChoice(flame = flame).read(null).created(null).shownFlame).isNull()
    }

    @Test
    fun `sans Flamme vivante aucun choix de Flamme ne se propose`() {
        val choice = PhotoReferralChoice().read(link)
        assertThat(choice.shownFlame).isNull()
        assertThat(choice.offersFlameChoice).isFalse()
    }
}
