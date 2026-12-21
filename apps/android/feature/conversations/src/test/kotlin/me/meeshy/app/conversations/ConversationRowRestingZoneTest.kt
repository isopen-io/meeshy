package me.meeshy.app.conversations

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.conversationlist.ConversationListSectionDefaults
import me.meeshy.ui.theme.LentilleMetrics
import me.meeshy.ui.theme.MeeshySpacing
import org.junit.Test

/**
 * #22018 — la première conversation AFFICHÉE est celle que les disques laissent libre au repos ; #21994 — ses trois
 * lignes (nom, aperçu, date) tiennent dans les 84 dp d'iOS, à la hauteur de ligne du texte, pas à celle du corps
 * Material (24 sp) que le nom et la date héritaient.
 */
class ConversationRowRestingZoneTest {

    private fun section(kind: ConversationSectionKind, vararg ids: String, categoryId: String? = null) =
        ConversationSection(kind = kind, items = ids.map { ApiConversation(id = it) }, categoryId = categoryId)

    @Test
    fun `sans en-tetes de section, la premiere conversation est la premiere de la liste`() {
        val sections = listOf(section(ConversationSectionKind.ALL, "a", "b"))
        assertThat(ConversationRowMetrics.firstShownRowId(sections, expandedSections = emptySet())).isEqualTo("a")
    }

    @Test
    fun `une section repliee ne compte pas, la premiere ouverte donne la premiere conversation`() {
        val sections = listOf(
            section(ConversationSectionKind.PINNED, "p1"),
            section(ConversationSectionKind.ALL, "o1", "o2"),
        )
        val onlyOthers = setOf(ConversationListSectionDefaults.OTHER_ID)
        assertThat(ConversationRowMetrics.firstShownRowId(sections, expandedSections = onlyOthers)).isEqualTo("o1")
        assertThat(ConversationRowMetrics.firstShownRowId(sections, expandedSections = emptySet())).isNull()
    }

    @Test
    fun `les trois lignes et le rembourrage tiennent dans la hauteur iOS de 84 dp`() {
        val lines = ConversationRowMetrics.nameLineHeight.value +
            ConversationRowMetrics.line2LineHeight.value +
            ConversationRowMetrics.timeLineHeight.value
        val content = lines + MeeshySpacing.xxs.value * 2 + LentilleMetrics.Row.paddingVertical.value * 2
        assertThat(content).isAtMost(LentilleMetrics.Row.height.value)
    }
}
