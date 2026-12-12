package me.meeshy.app.community

import android.content.Context
import android.content.res.Configuration
import com.google.common.truth.Truth.assertThat
import me.meeshy.feature.community.R
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.util.Locale

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class CommunityFrenchLabelsTest {

    private val french = RuntimeEnvironment.getApplication().let { base ->
        val configuration = Configuration(base.resources.configuration).apply { setLocale(Locale.FRENCH) }
        (base as Context).createConfigurationContext(configuration)
    }

    @Test
    fun `les compteurs, onglets et listes d'une communauté sont en français`() {
        assertThat(french.getString(R.string.community_detail_stats_members)).isEqualTo("Membres")
        assertThat(french.getString(R.string.community_detail_stats_channels)).isEqualTo("Canaux")
        assertThat(french.getString(R.string.community_detail_action_channel)).isEqualTo("Canal")
        assertThat(french.getString(R.string.community_detail_tab_feed)).isEqualTo("Fil")
        assertThat(french.getString(R.string.community_members_title)).isEqualTo("Membres")
    }

    @Test
    fun `signaler la communauté se dit en français, motifs compris (21976)`() {
        assertThat(french.getString(R.string.community_report_menu)).isEqualTo("Signaler la communauté")
        assertThat(french.getString(R.string.community_report_title)).isEqualTo("Pourquoi signalez-vous cette communauté ?")
        assertThat(french.getString(R.string.community_report_not_found)).isEqualTo("Cette communauté est introuvable.")
        assertThat(french.getString(R.string.community_report_success)).isEqualTo("Signalement envoyé")
        assertThat(french.getString(R.string.community_report_reason_impersonation)).isEqualTo("Usurpation d'identité")
        assertThat(french.getString(R.string.community_menu_more)).isEqualTo("Plus")
    }

    @Test
    fun `la feuille d'ajout et la confidentialité parlent comme iOS (22350)`() {
        assertThat(french.getString(R.string.community_add_channel_title)).isEqualTo("Ajouter une conversation")
        assertThat(french.getString(communityPrivacyLabel(isPrivate = true))).isEqualTo("Sur invitation")
        assertThat(french.getString(communityPrivacyLabel(isPrivate = false))).isEqualTo("Ouverte à tous")
    }

    @Test
    fun `les alertes d'erreur sont titrées et le retrait nomme le membre (22351)`() {
        assertThat(french.getString(R.string.community_create_error_title)).isEqualTo("Erreur")
        assertThat(french.getString(R.string.community_settings_error_title)).isEqualTo("Erreur")
        assertThat(french.getString(R.string.community_members_remove_confirm_title, "Awa")).isEqualTo("Retirer Awa ?")
        assertThat(french.getString(R.string.community_members_remove_confirm_body, "Awa"))
            .isEqualTo("Awa ne fera plus partie de la communauté.")
    }
}
