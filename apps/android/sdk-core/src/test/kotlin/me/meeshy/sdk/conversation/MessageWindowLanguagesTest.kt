package me.meeshy.sdk.conversation

import com.google.common.truth.Truth.assertThat
import java.util.Locale
import me.meeshy.sdk.model.MeeshyUser
import org.junit.Test

class MessageWindowLanguagesTest {

    private val reader = MeeshyUser(id = "u1", username = "u1", systemLanguage = "es", regionalLanguage = "pt")

    @Test
    fun `les fenetres demandent la langue de l interface, celles du profil et celle de l appareil`() {
        assertThat(messageWindowLanguages(reader, "fr", Locale.GERMANY)).containsExactly("fr", "es", "pt", "de").inOrder()
    }

    @Test
    fun `la locale que la passerelle garde passe avant celle de l appareil`() {
        assertThat(messageWindowLanguages(reader.copy(deviceLocale = "it-IT"), null, Locale.GERMANY)).containsExactly("es", "pt", "it").inOrder()
    }

    @Test
    fun `sans lecteur connu aucune langue ne part, la page porte toutes les traductions`() {
        assertThat(messageWindowLanguages(null, "fr", Locale.GERMANY)).isEmpty()
    }
}
