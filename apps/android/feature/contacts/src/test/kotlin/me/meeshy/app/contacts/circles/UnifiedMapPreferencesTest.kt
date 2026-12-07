package me.meeshy.app.contacts.circles

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.SharedMapStyle
import me.meeshy.sdk.model.relation.MapPublicationMode
import me.meeshy.sdk.model.relation.UnifiedMapStyle
import org.junit.Test

/**
 * Ce que la carte unifiée retient d'une ouverture à l'autre (#22645), iso `UnifiedMapDefaultsPreferences` (iOS) : le fond
 * et l'affichage des publications. Une valeur qu'on ne reconnaît pas, ou un fond qu'aucune tuile ne sert, revient au plan
 * et à la densité.
 */
class UnifiedMapPreferencesTest {
    private fun preferences(stored: MutableMap<String, String> = mutableMapOf()) =
        UnifiedMapPreferences(read = { stored[it] }, write = { key, value -> stored[key] = value })

    @Test
    fun `rien de retenu, la carte s'ouvre sur le plan et la densite`() {
        val prefs = preferences()

        assertThat(prefs.style).isEqualTo(UnifiedMapStyle.STANDARD)
        assertThat(prefs.publicationMode).isEqualTo(MapPublicationMode.DENSITY)
    }

    @Test
    fun `le fond et l'affichage choisis reviennent a l'ouverture suivante`() {
        val stored = mutableMapOf<String, String>()
        preferences(stored).apply {
            style = UnifiedMapStyle.SATELLITE
            publicationMode = MapPublicationMode.LIST
        }

        val reopened = preferences(stored)

        assertThat(reopened.style).isEqualTo(UnifiedMapStyle.SATELLITE)
        assertThat(reopened.publicationMode).isEqualTo(MapPublicationMode.LIST)
    }

    @Test
    fun `un relief retenu sans source de tuiles revient au plan (#22660)`() {
        val prefs = preferences(mutableMapOf(UnifiedMapPreferences.STYLE_KEY to "relief", UnifiedMapPreferences.MODE_KEY to "globe"))

        assertThat(prefs.style).isEqualTo(UnifiedMapStyle.STANDARD)
        assertThat(prefs.publicationMode).isEqualTo(MapPublicationMode.DENSITY)
    }

    @Test
    fun `le plan pose les tuiles du plan, le satellite l'imagerie annotee`() {
        assertThat(UnifiedMapStyle.STANDARD.tiles).isEqualTo(SharedMapStyle.STANDARD)
        assertThat(UnifiedMapStyle.SATELLITE.tiles).isEqualTo(SharedMapStyle.HYBRID)
        assertThat(UnifiedMapStyle.RELIEF.tiles).isEqualTo(SharedMapStyle.STANDARD)
    }
}
