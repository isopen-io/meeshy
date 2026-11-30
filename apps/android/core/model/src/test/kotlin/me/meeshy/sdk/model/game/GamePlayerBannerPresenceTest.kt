package me.meeshy.sdk.model.game

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * Miroir des témoins de `PlayerBannerStore` iOS (`PlayerBannerTests`, § « Le bandeau revient quand quelque chose
 * change », #17366) et de `PlayerBannerPlacement` (#9536), rejoués sur la loi pure d'Android (#21093).
 */
class GamePlayerBannerPresenceTest {

    private val launch = 1_790_000_000_000L

    private fun at(seconds: Double): Long = launch + (seconds * 1000).toLong()

    private fun moment(done: Int = 0, chest: Boolean = false, risk: Boolean = false) =
        GameBannerMoment(actsDone = done, attention = GameAttention(chestReady = chest, flameAtRisk = risk))

    /** Le bandeau ouvert avec l'app, sa première lecture faite, puis ses trente secondes écoulées. */
    private fun afterTheOpening(first: GameBannerMoment = moment(done = 1)): GamePlayerBannerPresence =
        GamePlayerBannerPresence.launched(launch).read(first, launch).closedIfDue(at(31.0))

    @Test
    fun `le bandeau est la a l'ouverture de l'app, trente secondes, puis s'en va`() {
        val presence = GamePlayerBannerPresence.launched(launch).read(moment(done = 1), launch)
        assertThat(presence.lingering).isTrue()
        assertThat(presence.remainingMs(launch)).isEqualTo(30_000L)
        assertThat(presence.closedIfDue(at(29.0)).lingering).isTrue()
        assertThat(presence.closedIfDue(at(30.0)).lingering).isFalse()
    }

    @Test
    fun `un acte realise apres l'ouverture rappelle le bandeau quelques secondes, puis il repart seul`() {
        val gone = afterTheOpening()
        assertThat(gone.lingering).isFalse()

        val recalled = gone.read(moment(done = 2), at(40.0))
        assertThat(recalled.lingering).isTrue()
        assertThat(recalled.remainingMs(at(40.0))).isEqualTo(GameBannerRecall.DURATION_MS)
        assertThat(recalled.generation).isGreaterThan(gone.generation)

        assertThat(recalled.closedIfDue(at(44.0)).lingering).isTrue()
        assertThat(recalled.closedIfDue(at(46.0)).lingering).isFalse()
    }

    @Test
    fun `l'Offrande prete puis la Flamme a risque rappellent le bandeau`() {
        val offering = afterTheOpening(moment(done = 2)).read(moment(done = 3, chest = true), at(40.0))
        assertThat(offering.lingering).isTrue()

        val gone = offering.closedIfDue(at(46.0))
        assertThat(gone.lingering).isFalse()
        assertThat(gone.read(moment(done = 3, chest = true, risk = true), at(50.0)).lingering).isTrue()
    }

    @Test
    fun `pendant l'ouverture, un rappel ne raccourcit rien`() {
        val presence = GamePlayerBannerPresence.launched(launch).read(moment(done = 1), launch)
        val read = presence.read(moment(done = 2), launch)
        assertThat(read.remainingMs(launch)).isEqualTo(30_000L)
        assertThat(read.generation).isEqualTo(presence.generation)
    }

    @Test
    fun `ce qui s'est deja montre, ou qui retombe, ne rappelle rien`() {
        val gone = afterTheOpening(moment(done = 3, chest = true))
        assertThat(gone.read(moment(done = 3, chest = true), at(40.0)).lingering).isFalse()
        assertThat(gone.read(moment(done = 0), at(40.0)).lingering).isFalse()
    }

    @Test
    fun `la premiere lecture ne rappelle rien`() {
        val presence = GamePlayerBannerPresence.launched(launch).closedIfDue(at(31.0))
        assertThat(presence.read(moment(done = 2, chest = true), at(40.0)).lingering).isFalse()
    }

    @Test
    fun `tirer la liste rappelle le bandeau, sauf sous Jeu masque`() {
        val gone = afterTheOpening()
        val pulled = gone.recalled(at(40.0), hidden = false)
        assertThat(pulled.lingering).isTrue()
        assertThat(pulled.remainingMs(at(40.0))).isEqualTo(GameBannerRecall.DURATION_MS)

        val again = pulled.closedIfDue(at(46.0))
        assertThat(again.recalled(at(50.0), hidden = true).lingering).isFalse()
    }

    @Test
    fun `sous Jeu masque, un bloc relu ne rappelle rien`() {
        assertThat(afterTheOpening().read(null, at(40.0)).read(moment(done = 2), at(41.0)).lingering).isFalse()
    }

    @Test
    fun `un second rappel relance les secondes`() {
        val first = afterTheOpening().recalled(at(40.0), hidden = false)
        val second = first.recalled(at(43.0), hidden = false)
        assertThat(second.remainingMs(at(43.0))).isEqualTo(GameBannerRecall.DURATION_MS)
        assertThat(second.generation).isGreaterThan(first.generation)
    }

    @Test
    fun `une vraie absence rouvre le bandeau trente secondes`() {
        val away = afterTheOpening().wentAway(at(40.0))
        val backAt = at(40.0) + GamePlayerBannerOpening.REAL_ABSENCE_MS
        val back = away.cameBack(backAt)
        assertThat(back.lingering).isTrue()
        assertThat(back.remainingMs(backAt)).isEqualTo(GamePlayerBannerOpening.LINGERS_MS)
        assertThat(back.generation).isGreaterThan(away.generation)
    }

    @Test
    fun `un retour court ne rouvre rien, et ferme un bandeau dont le temps est passe pendant l'absence`() {
        val opened = GamePlayerBannerPresence.launched(launch).read(moment(done = 1), launch)
        val back = opened.wentAway(at(10.0)).cameBack(at(45.0))
        assertThat(back.lingering).isFalse()
        assertThat(back.generation).isEqualTo(opened.generation)
    }

    @Test
    fun `un retour court pendant l'ouverture la laisse courir`() {
        val back = GamePlayerBannerPresence.launched(launch).wentAway(at(5.0)).cameBack(at(8.0))
        assertThat(back.lingering).isTrue()
        assertThat(back.remainingMs(at(8.0))).isEqualTo(22_000L)
    }

    @Test
    fun `le bandeau du joueur n'a la place que libre, sur un ecran principal, jeu visible et ouverture en cours`() {
        assertThat(GamePlayerBannerPlacement.shows(hosted = true, free = true, hidden = false, lingering = true)).isTrue()
        assertThat(GamePlayerBannerPlacement.shows(hosted = true, free = false, hidden = false, lingering = true)).isFalse()
        assertThat(GamePlayerBannerPlacement.shows(hosted = false, free = true, hidden = false, lingering = true)).isFalse()
        assertThat(GamePlayerBannerPlacement.shows(hosted = true, free = true, hidden = true, lingering = true)).isFalse()
        assertThat(GamePlayerBannerPlacement.shows(hosted = true, free = true, hidden = false, lingering = false)).isFalse()
    }
}
