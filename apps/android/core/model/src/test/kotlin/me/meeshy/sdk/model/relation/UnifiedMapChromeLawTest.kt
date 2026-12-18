package me.meeshy.sdk.model.relation

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.relation.UnifiedMapChromePart as Part
import me.meeshy.sdk.model.relation.UnifiedMapChromePresence.ABSENT
import me.meeshy.sdk.model.relation.UnifiedMapChromePresence.FADED
import me.meeshy.sdk.model.relation.UnifiedMapChromePresence.SHOWN
import me.meeshy.sdk.model.relation.UnifiedMapSituation as Situation
import org.junit.Test

/** Quel chrome se montre (#24074) : le tableau d'iOS, case par case. */
class UnifiedMapChromeLawTest {

    private fun row(part: Part, moving: Boolean = false) = Situation.entries.map { UnifiedMapChromeLaw.presence(part, it, moving) }

    @Test
    fun `la situation suit la priorite recherche, fiche, zone, ma fiche, repos`() {
        assertThat(Situation.resolve(showsCards = true, showsSelfCard = true, zoneIsOpen = true, isSearching = true)).isEqualTo(Situation.SEARCH)
        assertThat(Situation.resolve(showsCards = true, showsSelfCard = true, zoneIsOpen = true)).isEqualTo(Situation.PERSON_CARD)
        assertThat(Situation.resolve(showsCards = false, showsSelfCard = true, zoneIsOpen = true)).isEqualTo(Situation.ZONE)
        assertThat(Situation.resolve(showsCards = false, showsSelfCard = true, zoneIsOpen = false)).isEqualTo(Situation.SELF_CARD)
        assertThat(Situation.resolve(showsCards = false, showsSelfCard = false, zoneIsOpen = false)).isEqualTo(Situation.REST)
    }

    @Test
    fun `le titre, la sortie et les bannieres sont toujours la, geste compris`() {
        listOf(Part.PLACE_TITLE, Part.CLOSE_BUTTON, Part.NOTICES).forEach { part ->
            assertThat(row(part)).containsExactly(SHOWN, SHOWN, SHOWN, SHOWN, SHOWN)
            assertThat(row(part, moving = true)).containsExactly(SHOWN, SHOWN, SHOWN, SHOWN, SHOWN)
        }
    }

    @Test
    fun `le tableau au repos du doigt, dans l'ordre repos, fiche, ma fiche, zone, recherche`() {
        assertThat(Situation.entries).containsExactly(Situation.REST, Situation.PERSON_CARD, Situation.SELF_CARD, Situation.ZONE, Situation.SEARCH).inOrder()
        assertThat(row(Part.VIEWERS_CAPSULE)).containsExactly(SHOWN, SHOWN, ABSENT, SHOWN, ABSENT).inOrder()
        assertThat(row(Part.KIND_CHIPS)).containsExactly(SHOWN, ABSENT, SHOWN, SHOWN, ABSENT).inOrder()
        assertThat(row(Part.RAIL)).containsExactly(SHOWN, ABSENT, SHOWN, ABSENT, ABSENT).inOrder()
        assertThat(row(Part.MODE_BUTTON)).containsExactly(SHOWN, ABSENT, SHOWN, ABSENT, ABSENT).inOrder()
        listOf(Part.STYLE_BUTTON, Part.LOCATE_BUTTON, Part.STAFF_BUTTON).forEach { part ->
            assertThat(row(part)).containsExactly(SHOWN, SHOWN, SHOWN, SHOWN, ABSENT).inOrder()
        }
        assertThat(row(Part.SELF_HANDLE)).containsExactly(SHOWN, ABSENT, ABSENT, ABSENT, ABSENT).inOrder()
    }

    @Test
    fun `pendant le geste, ce qui se montrait s'estompe et ce qui etait absent le reste`() {
        assertThat(row(Part.VIEWERS_CAPSULE, moving = true)).containsExactly(FADED, FADED, ABSENT, FADED, ABSENT).inOrder()
        assertThat(row(Part.RAIL, moving = true)).containsExactly(FADED, ABSENT, FADED, ABSENT, ABSENT).inOrder()
        assertThat(row(Part.SELF_HANDLE, moving = true)).containsExactly(FADED, ABSENT, ABSENT, ABSENT, ABSENT).inOrder()
    }

    @Test
    fun `une piece estompee garde sa place, ne prend plus le doigt et se tait`() {
        assertThat(FADED.opacity).isEqualTo(0f)
        assertThat(FADED.takesTouches).isFalse()
        assertThat(FADED.isMounted).isTrue()
        assertThat(SHOWN.opacity).isEqualTo(1f)
        assertThat(SHOWN.takesTouches).isTrue()
        assertThat(ABSENT.isMounted).isFalse()
    }

    @Test
    fun `le fondu dure 120 ms a l'aller, 220 au retour, et 200 pour un titre qui change`() {
        assertThat(UnifiedMapChromeLaw.fadeMillis(FADED)).isEqualTo(120)
        assertThat(UnifiedMapChromeLaw.fadeMillis(SHOWN)).isEqualTo(220)
        assertThat(UnifiedMapChromeLaw.TITLE_FADE_MS).isEqualTo(200)
    }

    @Test
    fun `la densite d'iOS, la cible a 48 dp`() {
        assertThat(UnifiedMapDensity.CHROME_BUTTON_DP).isEqualTo(36)
        assertThat(UnifiedMapDensity.ACTION_DISC_DP).isEqualTo(36)
        assertThat(UnifiedMapDensity.ACTION_LABEL_SP).isEqualTo(11)
        assertThat(UnifiedMapDensity.ACTION_MIN_HEIGHT_DP).isEqualTo(56)
        assertThat(UnifiedMapDensity.CARD_AVATAR_DP).isEqualTo(40)
        assertThat(UnifiedMapDensity.PERSON_ROW_HEIGHT_DP).isEqualTo(52)
        assertThat(UnifiedMapDensity.ROW_AVATAR_DP).isEqualTo(36)
        assertThat(UnifiedMapDensity.CARD_SPACING_DP).isEqualTo(8)
        assertThat(UnifiedMapDensity.CARD_PADDING_DP).isEqualTo(12)
        assertThat(UnifiedMapDensity.CARD_BADGE_DP).isEqualTo(22)
        assertThat(UnifiedMapDensity.TARGET_DP).isEqualTo(48)
    }
}
