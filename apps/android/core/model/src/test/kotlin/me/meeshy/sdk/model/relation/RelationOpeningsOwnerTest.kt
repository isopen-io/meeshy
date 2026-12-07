package me.meeshy.sdk.model.relation

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.AgeClass
import org.junit.Test

/**
 * « Voir comme » face au propriétaire RÉEL (#19252) : un propriétaire mineur déclaré ferme « Demander à écrire » jusqu'à la
 * Connaissance et « Appeler » jusqu'à l'Ami (bouclier RG-21), comme `resolveProfileCircleViewAs` côté serveur et web.
 */
class RelationOpeningsOwnerTest {

    @Test
    fun `un propriétaire mineur ne laisse ouvert ni la demande d'écrire ni l'appel au cercle Public`() {
        assertThat(RelationOpenings.isOpen(RelationLevel.PUBLIC, RelationFeature.DM_REQUEST, AgeClass.MINOR)).isFalse()
        assertThat(RelationOpenings.isOpen(RelationLevel.PUBLIC, RelationFeature.CALL_RING, AgeClass.MINOR)).isFalse()
    }

    @Test
    fun `la demande d'écrire s'ouvre à la Connaissance et l'appel à l'Ami pour un propriétaire mineur`() {
        assertThat(RelationOpenings.opensAt(RelationFeature.DM_REQUEST, AgeClass.MINOR)).isEqualTo(RelationLevel.ACQUAINTANCE)
        assertThat(RelationOpenings.opensAt(RelationFeature.CALL_RING, AgeClass.MINOR)).isEqualTo(RelationLevel.FRIEND)
        assertThat(RelationOpenings.isOpen(RelationLevel.COMMUNITY, RelationFeature.DM_REQUEST, AgeClass.MINOR)).isFalse()
        assertThat(RelationOpenings.isOpen(RelationLevel.ACQUAINTANCE, RelationFeature.CALL_RING, AgeClass.MINOR)).isFalse()
    }

    @Test
    fun `un propriétaire majeur ou d'âge inconnu garde l'ouverture dès Public`() {
        listOf(AgeClass.ADULT, AgeClass.UNKNOWN).forEach { age ->
            assertThat(RelationOpenings.opensAt(RelationFeature.DM_REQUEST, age)).isEqualTo(RelationLevel.PUBLIC)
            assertThat(RelationOpenings.opensAt(RelationFeature.CALL_RING, age)).isEqualTo(RelationLevel.PUBLIC)
        }
    }

    @Test
    fun `l'appel sans âge ni rôle précisé reste le verdict d'avant`() {
        assertThat(RelationOpenings.isOpen(RelationLevel.PUBLIC, RelationFeature.DM_REQUEST)).isTrue()
    }
}
