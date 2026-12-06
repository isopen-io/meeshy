package me.meeshy.app.profile

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * Où vivent les outils de la personne sur sa fiche (#21930), iso iOS : la Vitrine ne lit que ses épisodes en direct
 * (batterie, téléphone injoignable) ; les interrupteurs de partage (chute, malaise, pas, inactivité, appel, dispo,
 * sommeil, déplacement) et ses lignes d'heure et de distance vivent sur la face Actions, dans l'ordre de
 * `ProfilePhoneSection` (`ProfileActionsPartContent.swift`).
 */
class ProfilePersonToolsTest {

    @Test
    fun `the vitrine reads only the live episodes, never a sharing switch`() {
        assertThat(ProfilePersonTools.VITRINE).containsExactly(
            ProfilePersonTool.BATTERY,
            ProfilePersonTool.PHONE_REACHABILITY,
        ).inOrder()
    }

    @Test
    fun `the actions face holds every tool of the person, in the iOS order of the phone section`() {
        assertThat(ProfilePersonTools.ACTIONS).containsExactly(
            ProfilePersonTool.FALL,
            ProfilePersonTool.UNWELL,
            ProfilePersonTool.DAILY_ACTIVITY,
            ProfilePersonTool.INACTIVITY,
            ProfilePersonTool.PHONE_CALL,
            ProfilePersonTool.CALL_AVAILABILITY,
            ProfilePersonTool.LOCAL_TIME,
            ProfilePersonTool.SLEEP,
            ProfilePersonTool.MOTION,
            ProfilePersonTool.BLOOD_DISTANCE,
            ProfilePersonTool.BATTERY,
            ProfilePersonTool.PHONE_REACHABILITY,
        ).inOrder()
    }

    @Test
    fun `no tool of the person is lost - each one has a face`() {
        assertThat(ProfilePersonTools.ACTIONS).containsAtLeastElementsIn(ProfilePersonTool.entries)
    }
}
