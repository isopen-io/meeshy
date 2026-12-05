package me.meeshy.sdk.model.chrome

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class ListTailFollowTest {

    @Test
    fun `le premier remplissage se pose sur le dernier message sans glisser`() {
        assertThat(ListTailFollow.glides(previousCount = 0, count = 8, reduce = false)).isFalse()
    }

    @Test
    fun `un message qui arrive dans une liste deja remplie y glisse`() {
        assertThat(ListTailFollow.glides(previousCount = 8, count = 9, reduce = false)).isTrue()
    }

    @Test
    fun `reduire les animations pose toujours la liste sans glisser`() {
        assertThat(ListTailFollow.glides(previousCount = 8, count = 9, reduce = true)).isFalse()
    }

    @Test
    fun `une liste videe ne suit aucune fin`() {
        assertThat(ListTailFollow.follows(count = 0)).isFalse()
        assertThat(ListTailFollow.follows(count = 1)).isTrue()
    }
}
