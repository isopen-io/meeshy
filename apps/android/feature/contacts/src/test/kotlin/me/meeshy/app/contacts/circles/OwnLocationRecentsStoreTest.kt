package me.meeshy.app.contacts.circles

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.relation.OwnLocationShareRecents
import org.junit.Test

class OwnLocationRecentsStoreTest {
    private fun store(stored: MutableMap<String, String> = mutableMapOf()) =
        OwnLocationRecentsStore(read = { stored[it] }, write = { key, value -> stored[key] = value })

    @Test
    fun `rien de retenu, aucun recent`() {
        assertThat(store().ids).isEmpty()
    }

    @Test
    fun `un partage envoye revient en tete a l'ouverture suivante`() {
        val stored = mutableMapOf<String, String>()
        store(stored).remember(listOf("ada"))

        val next = store(stored).remember(listOf("bob"))

        assertThat(next).containsExactly("bob", "ada").inOrder()
        assertThat(store(stored).ids).containsExactly("bob", "ada").inOrder()
    }

    @Test
    fun `la memoire reste bornee`() {
        val stored = mutableMapOf<String, String>()
        val kept = store(stored)

        (1..12).forEach { kept.remember(listOf("u$it")) }

        assertThat(kept.ids).hasSize(OwnLocationShareRecents.LIMIT)
        assertThat(kept.ids.first()).isEqualTo("u12")
    }
}
