package me.meeshy.app.contacts

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.friend.FriendsOrderChoice
import me.meeshy.sdk.model.friend.FriendsOrderKey
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/** Le tri de mes amis gardé sur l'appareil (vue Amis v3, L3) : la clé et le sens reviennent, rien d'illisible n'est cru. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class FriendsOrderPreferencesTest {

    private val stored = mutableMapOf<String, String>()
    private val preferences = FriendsOrderPreferences(read = { stored[it] }, write = { key, value -> stored[key] = value })

    @Test
    fun `rien de garde ne dit aucun choix`() {
        assertThat(preferences.choice).isNull()
    }

    @Test
    fun `un choix se garde avec son sens et se relit`() {
        preferences.choice = FriendsOrderChoice(FriendsOrderKey.STREAK, reversed = true)

        assertThat(stored).containsExactly(
            FriendsOrderPreferences.KEY, "streak",
            FriendsOrderPreferences.REVERSED, "true",
        )
        assertThat(preferences.choice).isEqualTo(FriendsOrderChoice(FriendsOrderKey.STREAK, reversed = true))
    }

    @Test
    fun `une cle inconnue ne retient rien`() {
        stored[FriendsOrderPreferences.KEY] = "karma"
        stored[FriendsOrderPreferences.REVERSED] = "true"

        assertThat(preferences.choice).isNull()
    }

    @Test
    fun `un sens illisible vaut le sens naturel`() {
        stored[FriendsOrderPreferences.KEY] = "circle"
        stored[FriendsOrderPreferences.REVERSED] = "peut-etre"

        assertThat(preferences.choice).isEqualTo(FriendsOrderChoice(FriendsOrderKey.CIRCLE))
    }

    @Test
    fun `effacer le choix ne touche pas ce qui est garde`() {
        preferences.choice = FriendsOrderChoice(FriendsOrderKey.ACTIVITY)
        preferences.choice = null

        assertThat(preferences.choice).isEqualTo(FriendsOrderChoice(FriendsOrderKey.ACTIVITY))
    }

    @Test
    fun `le choix garde sur l'appareil revient a l'ouverture suivante`() {
        val context = RuntimeEnvironment.getApplication()
        FriendsOrderPreferences.of(context).choice = FriendsOrderChoice(FriendsOrderKey.CIRCLE, reversed = true)

        assertThat(FriendsOrderPreferences.of(context).choice).isEqualTo(FriendsOrderChoice(FriendsOrderKey.CIRCLE, reversed = true))
    }
}
