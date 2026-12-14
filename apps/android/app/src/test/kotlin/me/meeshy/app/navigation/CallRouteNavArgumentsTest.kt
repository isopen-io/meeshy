package me.meeshy.app.navigation

import androidx.navigation.NavType
import com.google.common.truth.Truth.assertThat
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * #23907 — les arguments de la route d'appel sont déclarés UNE fois, par [CallRoute.navArguments], que la destination
 * et ses témoins de navigation partagent : un type ou une nullabilité qui change se voit ici, jamais dans une copie.
 */
@RunWith(RobolectricTestRunner::class)
class CallRouteNavArgumentsTest {

    private val placeholders: List<String> =
        Regex("\\{([^}]+)\\}").findAll(CallRoute.PATTERN).map { it.groupValues[1] }.toList()

    private val textArguments = listOf(
        CallRoute.CONVERSATION_ID_ARG,
        CallRoute.PEER_NAME_ARG,
        CallRoute.CALL_ID_ARG,
        CallRoute.PEER_ID_ARG,
        CallRoute.GROUP_TITLE_ARG,
    )

    private val flagArguments = listOf(
        CallRoute.VIDEO_ARG,
        CallRoute.INCOMING_ARG,
        CallRoute.ANSWER_ARG,
        CallRoute.GROUP_ARG,
    )

    private fun argument(name: String) = CallRoute.navArguments.single { it.name == name }.argument

    @Test
    fun `#23907 the declared arguments are exactly the placeholders of the route pattern, in order`() {
        assertThat(CallRoute.navArguments.map { it.name }).containsExactlyElementsIn(placeholders).inOrder()
        assertThat(placeholders).containsExactlyElementsIn(textArguments + flagArguments)
    }

    @Test
    fun `#23907 every text argument is an optional string that defaults to null`() {
        textArguments.forEach { name ->
            val argument = argument(name)
            assertThat(argument.type).isEqualTo(NavType.StringType)
            assertThat(argument.isNullable).isTrue()
            assertThat(argument.isDefaultValuePresent).isTrue()
            assertThat(argument.defaultValue).isNull()
        }
    }

    @Test
    fun `#23907 every flag argument is a non-null boolean that defaults to false`() {
        flagArguments.forEach { name ->
            val argument = argument(name)
            assertThat(argument.type).isEqualTo(NavType.BoolType)
            assertThat(argument.isNullable).isFalse()
            assertThat(argument.isDefaultValuePresent).isTrue()
            assertThat(argument.defaultValue).isEqualTo(false)
        }
    }
}
