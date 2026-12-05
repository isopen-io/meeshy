package me.meeshy.app.navigation

import com.google.common.truth.Truth.assertThat
import java.io.File
import org.junit.Test

/**
 * #21717 — tirer la liste des conversations rappelle le bandeau du joueur (#17366), comme iOS
 * (`.playerBannerRecallRequested`). Le rappel passe par le magasin de l'ACTIVITÉ : un `hiltViewModel()` posé dans la
 * destination en ferait naître un second, que personne ne dessine, et le geste ne rappellerait rien.
 */
class PlayerBannerRecallWiringTest {

    private val navigation = File("src/main/kotlin/me/meeshy/app/navigation")

    @Test
    fun `tirer la liste des conversations rappelle le bandeau`() {
        val graph = File(navigation, "graph/ConversationsNavGraph.kt").readText()
        val refresh = graph.substringAfter("onRefresh = ").substringBefore("rowNavigation")

        assertThat(graph).contains("val recallPlayerBanner = rememberPlayerBannerRecall()")
        assertThat(refresh).contains("recallPlayerBanner()")
    }

    @Test
    fun `le rappel vise le magasin de l activite, jamais celui de la destination`() {
        val slot = File(navigation, "GamePlayerBannerSlot.kt").readText()
        val recall = slot.substringAfter("fun rememberPlayerBannerRecall()").substringBefore("\n}\n")

        assertThat(recall).contains("hiltViewModel(viewModelStoreOwner = owner)")
        assertThat(recall).contains("findViewModelOwner()")
    }

    @Test
    fun `l Offrande prete s ouvre sur le bandeau au lieu d ouvrir sa fiche`() {
        val slot = File(navigation, "GamePlayerBannerSlot.kt").readText()

        assertThat(slot).contains("viewModel.openOffering()")
        assertThat(slot).contains("offeringReward = state.offeringReward")
        assertThat(slot).contains("viewModel.clearOfferingReward()")
    }
}
