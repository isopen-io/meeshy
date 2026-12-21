package me.meeshy.sdk.model.conversationlist

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class ConversationSearchRestLawTest {
    @Test
    fun `au repos champ vide la barre est compacte`() {
        assertThat(ConversationSearchRestLaw.isExpanded(focused = false, queryIsEmpty = true)).isFalse()
    }

    @Test
    fun `le focus l'agrandit`() {
        assertThat(ConversationSearchRestLaw.isExpanded(focused = true, queryIsEmpty = true)).isTrue()
    }

    @Test
    fun `une requete qui filtre la tient agrandie`() {
        assertThat(ConversationSearchRestLaw.isExpanded(focused = false, queryIsEmpty = false)).isTrue()
    }

    @Test
    fun `au repos la plaque occupe au plus la moitie de la largeur agrandie`() {
        assertThat(ConversationSearchRestLaw.plateFraction(expanded = true)).isEqualTo(1f)
        assertThat(ConversationSearchRestLaw.plateFraction(expanded = false)).isAtMost(0.5f)
        assertThat(ConversationSearchRestLaw.plateFraction(false) / ConversationSearchRestLaw.plateFraction(true)).isAtMost(0.5f)
    }
}
