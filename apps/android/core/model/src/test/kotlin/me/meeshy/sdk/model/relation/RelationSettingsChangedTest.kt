package me.meeshy.sdk.model.relation

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.test.runTest
import org.junit.Test

/** `relation:settings-changed` (#22123) : seule la fiche de la bonne personne ET de la bonne famille se relit. */
class RelationSettingsChangedTest {

    @Test
    fun `chaque famille du contrat se lit, une famille inconnue ne concerne aucune fiche`() {
        assertThat(RelationSettingsChangedWire("bob", "person").served()?.scope).isEqualTo(RelationSettingsScope.PERSON)
        assertThat(RelationSettingsChangedWire("bob", "battery").served()?.scope).isEqualTo(RelationSettingsScope.BATTERY)
        assertThat(RelationSettingsChangedWire("bob", "phone-reachability").served()?.scope)
            .isEqualTo(RelationSettingsScope.PHONE_REACHABILITY)
        assertThat(RelationSettingsChangedWire("bob", "future-family").served()).isNull()
        assertThat(RelationSettingsChangedWire("", "person").served()).isNull()
    }

    @Test
    fun `seule la bonne personne et la bonne famille relisent la fiche`() = runTest {
        val changes = flowOf(
            RelationSettingsChangedEvent("alice", RelationSettingsScope.BATTERY),
            RelationSettingsChangedEvent("bob", RelationSettingsScope.PERSON),
            RelationSettingsChangedEvent("bob", RelationSettingsScope.BATTERY),
        )
        var rereads = 0

        changes.rereadOnChange("bob", RelationSettingsScope.BATTERY) { rereads += 1 }

        assertThat(rereads).isEqualTo(1)
    }
}
