package me.meeshy.sdk.media

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import org.junit.Test

/** Plusieurs médias déjà dans le téléphone ne posent qu'une question (#24442), qui les vise tous. */
class AlreadyInPhoneRequestTest {

    private val copied = mutableListOf<String>()

    private fun request(name: String, isWritten: Boolean = true) = AlreadyInPhoneRequest("content://$name", "image/jpeg") {
        copied += name
        isWritten
    }

    @Test
    fun `sans média déjà présent, aucune question`() {
        assertThat(AlreadyInPhoneRequest.together(emptyList())).isNull()
    }

    @Test
    fun `un seul garde sa question, avec son adresse`() {
        val only = request("a")
        assertThat(AlreadyInPhoneRequest.together(listOf(only))).isSameInstanceAs(only)
        assertThat(only.count).isEqualTo(1)
    }

    @Test
    fun `plusieurs n'en posent qu'une, et leur copie les écrit tous`() = runTest {
        val several = checkNotNull(AlreadyInPhoneRequest.together(listOf(request("a"), request("b"))))
        assertThat(several.count).isEqualTo(2)
        assertThat(several.existingUri).isNull()

        assertThat(several.saveCopy()).isTrue()
        assertThat(copied).containsExactly("a", "b").inOrder()
    }

    @Test
    fun `une copie qui échoue n'empêche pas les suivantes, et se dit`() = runTest {
        val several = checkNotNull(AlreadyInPhoneRequest.together(listOf(request("a", isWritten = false), request("b"))))
        assertThat(several.saveCopy()).isFalse()
        assertThat(copied).containsExactly("a", "b").inOrder()
    }
}
