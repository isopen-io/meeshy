package me.meeshy.sdk.model.relation

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** « Je partage » et « Je reçois » : seulement ce que le cercle ouvre, et des libellés où allumé laisse passer. */
class PersonSharingPlanTest {

    @Test
    fun `une Connaissance n a rien a partager ni a recevoir`() {
        assertThat(PersonShare.openAt(RelationLevel.ACQUAINTANCE)).isEmpty()
        assertThat(PersonReception.openAt(RelationLevel.ACQUAINTANCE)).isEmpty()
    }

    @Test
    fun `un Ami partage sa position et sa disponibilite, et recoit les Bring`() {
        assertThat(PersonShare.openAt(RelationLevel.FRIEND)).containsExactly(PersonShare.LOCATION, PersonShare.CALL_AVAILABILITY).inOrder()
        assertThat(PersonReception.openAt(RelationLevel.FRIEND)).containsExactly(PersonReception.BRING)
    }

    @Test
    fun `un Proche suit l ordre de la planche`() {
        assertThat(PersonShare.openAt(RelationLevel.CLOSE)).containsExactly(
            PersonShare.LOCATION,
            PersonShare.BATTERY,
            PersonShare.UNREACHABLE,
            PersonShare.SLEEP,
            PersonShare.LISTENING,
            PersonShare.CALL_AVAILABILITY,
        ).inOrder()
        assertThat(PersonReception.openAt(RelationLevel.CLOSE)).containsExactly(
            PersonReception.BRING,
            PersonReception.TALKIE,
            PersonReception.TOGETHER,
            PersonReception.NEWS,
            PersonReception.BATTERY,
        ).inOrder()
    }

    @Test
    fun `le Sang ajoute ses partages sans deplacer les autres`() {
        assertThat(PersonShare.openAt(RelationLevel.BLOOD)).containsExactlyElementsIn(PersonShare.entries).inOrder()
        assertThat(PersonShare.openAt(RelationLevel.BLOOD)).containsAtLeast(PersonShare.STEPS, PersonShare.MOTION, PersonShare.FALL).inOrder()
    }

    @Test
    fun `chaque ligne s ouvre au niveau de la loi d acces`() {
        PersonShare.entries.forEach { share ->
            assertThat(RelationLevel.entries.filter { share in PersonShare.openAt(it) }.min()).isEqualTo(share.feature.minimumLevel)
        }
        PersonReception.entries.forEach { reception ->
            assertThat(RelationLevel.entries.filter { reception in PersonReception.openAt(it) }.min()).isEqualTo(reception.feature.minimumLevel)
        }
    }

    @Test
    fun `allume laisse passer, le blocage servi eteint`() {
        val settings = RelationPersonSettings(userId = "u1", talkieBlocked = true, newsNotify = false)

        assertThat(PersonReception.BRING.lets(settings)).isTrue()
        assertThat(PersonReception.TALKIE.lets(settings)).isFalse()
        assertThat(PersonReception.TOGETHER.lets(settings)).isTrue()
        assertThat(PersonReception.NEWS.lets(settings)).isFalse()
    }

    @Test
    fun `ce que le serveur ne sert pas n a pas d etat`() {
        val settings = RelationPersonSettings(userId = "u1")

        assertThat(PersonReception.NEWS.lets(settings)).isNull()
        assertThat(PersonReception.BATTERY.lets(settings)).isNull()
        assertThat(PersonReception.BRING.lets(null)).isNull()
    }

    @Test
    fun `l interrupteur s ecrit dans le vocabulaire du serveur`() {
        assertThat(PersonReception.TALKIE.write(lets = false)).isEqualTo(PersonReceptionWrite.Block(RelationReceptionSetting.TALKIE, blocked = true))
        assertThat(PersonReception.BRING.write(lets = true)).isEqualTo(PersonReceptionWrite.Block(RelationReceptionSetting.BRING, blocked = false))
        assertThat(PersonReception.NEWS.write(lets = true)).isEqualTo(PersonReceptionWrite.Subscribe(RelationSubscription.NEWS, subscribed = true))
        assertThat(PersonReception.BATTERY.write(lets = true)).isNull()
    }
}
