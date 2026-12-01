package me.meeshy.sdk.model.game

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** « Pour toi » se voit (#21268) : sa plage tant qu'elle n'est pas faite, et l'avis « hors plage » une minute. */
class GamePersonalWindowNoticeTest {

    private val at = 1_000_000L

    @Test
    fun `la plage se dit tant que la mission n'est pas faite et qu'elle est lisible`() {
        val window = MissionWindow(startMillis = 10L, endMillis = 20L)
        assertThat(GamePersonalWindowNotice.windowShown(window, completed = false)).isTrue()
        assertThat(GamePersonalWindowNotice.windowShown(window, completed = true)).isFalse()
        assertThat(GamePersonalWindowNotice.windowShown(MissionWindow(null, 20L), completed = false)).isFalse()
        assertThat(GamePersonalWindowNotice.windowShown(MissionWindow(10L, null), completed = false)).isFalse()
    }

    @Test
    fun `l'avis hors plage se montre une minute, avant ou apres la plage`() {
        val upcoming = MissionPhase.Upcoming(startsInMillis = 5_000)
        assertThat(GamePersonalWindowNotice.outsideShown(at, upcoming, nowMillis = at)).isTrue()
        assertThat(GamePersonalWindowNotice.outsideShown(at, upcoming, nowMillis = at + 59_999)).isTrue()
        assertThat(GamePersonalWindowNotice.outsideShown(at, upcoming, nowMillis = at + 60_000)).isFalse()
        assertThat(GamePersonalWindowNotice.outsideShown(at, MissionPhase.Missed, nowMillis = at + 1_000)).isTrue()
    }

    @Test
    fun `jamais pendant la plage, jamais une fois la mission faite, jamais sans avis`() {
        assertThat(GamePersonalWindowNotice.outsideShown(at, MissionPhase.Running(remainingMillis = 1), at)).isFalse()
        assertThat(GamePersonalWindowNotice.outsideShown(at, MissionPhase.Done, at)).isFalse()
        assertThat(GamePersonalWindowNotice.outsideShown(at, MissionPhase.Finished, at)).isFalse()
        assertThat(GamePersonalWindowNotice.outsideShown(null, MissionPhase.Missed, at)).isFalse()
        assertThat(GamePersonalWindowNotice.outsideShown(at, null, at)).isFalse()
    }

    @Test
    fun `ce qu'il reste a montrer de l'avis`() {
        assertThat(GamePersonalWindowNotice.remainingMillis(at, at + 10_000)).isEqualTo(50_000)
        assertThat(GamePersonalWindowNotice.remainingMillis(at, at + 70_000)).isEqualTo(0)
        assertThat(GamePersonalWindowNotice.remainingMillis(null, at)).isEqualTo(0)
    }
}
