package me.meeshy.sdk.model.avatar

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import kotlin.math.hypot
import org.junit.Test

/**
 * OÙ ET À QUELLE TAILLE se pose ce qu'un avatar porte (#22623) : chaque valeur vient de la loi des ornements, lue sur
 * l'EMPREINTE. Les valeurs de contrôle sont celles de `docs/product/avatar-ornements-tailles.md`.
 */
class AvatarBadgeLayoutTest {

    private companion object {
        val DECORATED_SIZES = listOf(28f, 32f, 36f, 44f, 52f, 72f, 88f, 104f, 112f)
    }

    private fun layout(nominal: Float) = AvatarBadgeLayout(nominal)

    @Test
    fun `a 44 - lisere 2, presence 11,44, humeur 18,48, cercle 15,84, pile 20,24 x 9,64 sans niveau, telephone 13,2, orbite 8`() {
        val at = layout(44f)

        assertThat(at.rim).isEqualTo(2f)
        assertThat(at.presenceDiameter()).isWithin(0.001f).of(11.44f)
        assertThat(at.mood.width).isWithin(0.001f).of(18.48f)
        assertThat(at.circleDiameter).isWithin(0.001f).of(15.84f)
        assertThat(checkNotNull(at.battery).width).isWithin(0.001f).of(20.24f)
        assertThat(checkNotNull(at.battery).height).isWithin(0.01f).of(9.64f)
        assertThat(at.batteryShowsLevel).isFalse()
        assertThat(checkNotNull(at.phone).width).isWithin(0.001f).of(13.2f)
        assertThat(checkNotNull(at.orbit).fontSize).isEqualTo(8f)
    }

    @Test
    fun `a 52 - presence 13,52, humeur 21,84, cercle 18,72, pile 23,92 x 11,39 avec niveau, orbite 9`() {
        val at = layout(52f)

        assertThat(at.presenceDiameter()).isWithin(0.001f).of(13.52f)
        assertThat(at.mood.width).isWithin(0.001f).of(21.84f)
        assertThat(at.circleDiameter).isWithin(0.001f).of(18.72f)
        assertThat(checkNotNull(at.battery).width).isWithin(0.001f).of(23.92f)
        assertThat(checkNotNull(at.battery).height).isWithin(0.01f).of(11.39f)
        assertThat(at.batteryShowsLevel).isTrue()
        assertThat(checkNotNull(at.orbit).fontSize).isEqualTo(9f)
    }

    @Test
    fun `a 88 - presence 18,3, humeur 29,57, cercle 25,34, pile 32,38 x 15,42, orbite 12`() {
        val at = layout(88f)

        assertThat(at.presenceDiameter()).isWithin(0.01f).of(18.3f)
        assertThat(at.mood.width).isWithin(0.01f).of(29.57f)
        assertThat(at.circleDiameter).isWithin(0.01f).of(25.34f)
        assertThat(checkNotNull(at.battery).width).isWithin(0.01f).of(32.38f)
        assertThat(checkNotNull(at.battery).height).isWithin(0.01f).of(15.42f)
        assertThat(checkNotNull(at.orbit).fontSize).isEqualTo(12f)
    }

    @Test
    fun `les seuils - cercle des 28, pile et telephone des 36, orbite des 40, niveau quand la pile est assez large`() {
        assertThat(layout(27.9f).circle).isNull()
        assertThat(layout(28f).circle).isNotNull()
        assertThat(layout(35.9f).battery).isNull()
        assertThat(layout(35.9f).phone).isNull()
        assertThat(layout(36f).battery).isNotNull()
        assertThat(layout(36f).phone).isNotNull()
        assertThat(layout(39.9f).orbit).isNull()
        assertThat(layout(40f).orbit).isNotNull()
        assertThat(layout(47f).batteryShowsLevel).isFalse()
        assertThat(layout(48f).batteryShowsLevel).isTrue()
    }

    @Test
    fun `le regard se pose en haut cote fin des 28, sur le cercle de l'empreinte, face a la pastille de cercle`() {
        assertThat(layout(27.9f).peek).isNull()
        listOf(28f, 40f, 44f, 48f, 88f).forEach { nominal ->
            val at = layout(nominal)
            val peek = checkNotNull(at.peek)
            val half = nominal / 2f

            assertThat(hypot(peek.centerX - half, peek.centerY - half)).isWithin(0.01f).of(half)
            assertThat(peek.centerX).isGreaterThan(half)
            assertThat(peek.centerY).isLessThan(half)
        }
    }

    @Test
    fun `a 44 le regard fait 17,6 et son emoji 11,97, lisere de 2 en plus`() {
        val at = layout(44f)

        assertThat(checkNotNull(at.peek).width).isWithin(0.001f).of(21.6f)
        assertThat(at.peekGlyph).isWithin(0.001f).of(11.968f)
    }

    @Test
    fun `presence et humeur se posent a toutes les tailles, meme la plus petite`() {
        val tiny = layout(20f)

        assertThat(tiny.presenceDiameter()).isEqualTo(6f)
        assertThat(tiny.mood.width).isEqualTo(9f)
        assertThat(tiny.moodGlyph).isWithin(0.001f).of(5.85f)
    }

    @Test
    fun `le point et la pastille de cercle sont centres sur le cercle de l'empreinte, a 45 degres, de part et d'autre`() {
        listOf(28f, 44f, 52f, 88f, 160f).forEach { nominal ->
            val at = layout(nominal)
            val dot = at.presence()
            val circle = checkNotNull(at.circle)
            val half = nominal / 2f

            assertThat(hypot(dot.centerX - half, dot.centerY - half)).isWithin(0.01f).of(half)
            assertThat(dot.centerX).isWithin(0.001f).of(dot.centerY)
            assertThat(dot.centerX).isGreaterThan(half)
            assertThat(hypot(circle.centerX - half, circle.centerY - half)).isWithin(0.01f).of(half)
            assertThat(circle.centerX).isLessThan(half)
            assertThat(circle.centerY).isWithin(0.001f).of(dot.centerY)
        }
    }

    @Test
    fun `le lisere entoure le badge sans entamer son diametre`() {
        val at = layout(44f)

        assertThat(at.presence().width).isWithin(0.001f).of(at.presenceDiameter() + 2 * at.rim)
        assertThat(checkNotNull(at.circle).width).isWithin(0.001f).of(at.circleDiameter + 2 * at.rim)
    }

    @Test
    fun `ici grossit le point sans le deplacer`() {
        val at = layout(44f)

        assertThat(at.presenceDiameter(here = true)).isWithin(0.001f).of(13.2f)
        assertThat(at.presence(here = true).centerX).isWithin(0.001f).of(at.presence().centerX)
        assertThat(at.presence(here = true).centerY).isWithin(0.001f).of(at.presence().centerY)
    }

    @Test
    fun `l'humeur prend le coin du point - son angle bas-fin deborde l'empreinte du debord de la loi`() {
        val at = layout(44f)
        val law = AvatarAdornments.resolve(44.0)

        assertThat(at.mood.x + at.mood.width).isWithin(0.001f).of(44f + law.mood.overhang.toFloat())
        assertThat(at.mood.y + at.mood.height).isWithin(0.001f).of(44f + law.mood.overhang.toFloat())
        assertThat(at.moodGlyph).isWithin(0.001f).of(18.48f * 0.65f)
    }

    @Test
    fun `la hierarchie tient a toutes les tailles - point, puis cercle, puis humeur`() {
        listOf(28f, 36f, 44f, 52f, 88f, 160f).forEach { nominal ->
            val at = layout(nominal)

            assertThat(at.presenceDiameter()).isLessThan(at.circleDiameter)
            assertThat(at.circleDiameter).isAtMost(at.mood.width)
        }
    }

    @Test
    fun `la pile et le telephone injoignable partagent le coin haut-debut, en leger debord`() {
        val at = layout(52f)
        val battery = checkNotNull(at.battery)
        val phone = checkNotNull(at.phone)

        assertThat(battery.x).isWithin(0.001f).of(-4.16f)
        assertThat(battery.y).isWithin(0.001f).of(-2.08f)
        assertThat(phone.x).isEqualTo(battery.x)
        assertThat(phone.y).isEqualTo(battery.y)
        assertThat(phone.width).isWithin(0.001f).of(15.6f)
    }

    @Test
    fun `une decoration ne change la taille de rien et ecarte chaque badge dans son coin`() {
        val bare = AvatarBadgeLayout(52f)
        val framed = AvatarBadgeLayout(52f, outerRadius = 36.4f)

        assertThat(sizes(framed)).isEqualTo(sizes(bare))
        assertThat(framed.presence().x).isGreaterThan(bare.presence().x)
        assertThat(framed.presence().y).isGreaterThan(bare.presence().y)
        assertThat(framed.mood.x).isGreaterThan(bare.mood.x)
        assertThat(framed.mood.y).isGreaterThan(bare.mood.y)
        assertThat(checkNotNull(framed.circle).x).isLessThan(checkNotNull(bare.circle).x)
        assertThat(checkNotNull(framed.circle).y).isGreaterThan(checkNotNull(bare.circle).y)
        assertThat(checkNotNull(framed.peek).x).isGreaterThan(checkNotNull(bare.peek).x)
        assertThat(checkNotNull(framed.peek).y).isLessThan(checkNotNull(bare.peek).y)
        assertThat(checkNotNull(framed.battery).x).isLessThan(checkNotNull(bare.battery).x)
        assertThat(checkNotNull(framed.battery).y).isLessThan(checkNotNull(bare.battery).y)
        assertThat(checkNotNull(framed.phone).x).isLessThan(checkNotNull(bare.phone).x)
        assertThat(checkNotNull(framed.phone).y).isLessThan(checkNotNull(bare.phone).y)
        assertThat(checkNotNull(framed.orbit).radius).isGreaterThan(checkNotNull(bare.orbit).radius)
        assertThat(checkNotNull(framed.orbit).radius).isWithin(0.001f).of(36.4f + 1.5f + 4.5f)
    }

    @Test
    fun `a toutes les tailles aucun badge ne se pose sur ce que la decoration peint`() {
        DECORATED_SIZES.forEach { nominal ->
            listOf(nominal / 2f, nominal / 2f * 1.2f, nominal / 2f * 1.4f).forEach { painted ->
                val at = AvatarBadgeLayout(nominal, outerRadius = painted)
                val discs = listOfNotNull(at.presence(), at.presence(here = true), at.circle, at.peek)

                discs.forEach { disc ->
                    val inner = hypot(disc.centerX - nominal / 2f, disc.centerY - nominal / 2f) - disc.width / 2f
                    assertWithMessage("$nominal sous $painted").that(inner).isWithin(0.02f).of(painted)
                }
                val mood = hypot(at.mood.centerX - nominal / 2f, at.mood.centerY - nominal / 2f) - at.mood.width / 2f
                assertWithMessage("humeur, $nominal sous $painted").that(mood).isWithin(0.02f).of(painted + at.rim)
                at.battery?.let { battery ->
                    val corner = hypot(battery.x + battery.width - nominal / 2f, battery.y + battery.height - nominal / 2f)
                    assertWithMessage("batterie, $nominal sous $painted").that(corner).isGreaterThan(painted)
                }
            }
        }
    }

    @Test
    fun `une decoration qui ne sort pas du visage ne deplace rien`() {
        val bare = AvatarBadgeLayout(44f)
        val inside = AvatarBadgeLayout(44f, outerRadius = 8f)

        assertThat(inside.presence()).isEqualTo(bare.presence())
        assertThat(inside.mood).isEqualTo(bare.mood)
        assertThat(inside.circle).isEqualTo(bare.circle)
        assertThat(inside.peek).isEqualTo(bare.peek)
        assertThat(inside.battery).isEqualTo(bare.battery)
        assertThat(inside.phone).isEqualTo(bare.phone)
    }

    @Test
    fun `le debord a reserver est celui du badge du bas qui sort le plus loin, lisere compris`() {
        DECORATED_SIZES.forEach { nominal ->
            val at = AvatarBadgeLayout(nominal, outerRadius = nominal / 2f)
            val lowest = listOfNotNull(at.presence(here = true), at.circle).map { it.y + it.height } + (at.mood.y + at.mood.height + at.rim)

            assertWithMessage("$nominal").that(at.spill).isWithin(0.001f).of(lowest.max() - nominal)
            assertWithMessage("$nominal").that(at.spill).isGreaterThan(AvatarBadgeLayout(nominal).spill)
        }
        assertThat(AvatarBadgeLayout(0f).spill).isEqualTo(0f)
    }

    private fun sizes(at: AvatarBadgeLayout): List<Float?> = listOf(
        at.rim, at.presence().width, at.presence(here = true).width, at.mood.width, at.moodGlyph, at.circle?.width, at.circleGlyph,
        at.peek?.width, at.peekGlyph, at.battery?.width, at.battery?.height, at.phone?.width, at.orbit?.fontSize,
    )

    @Test
    fun `l'orbite d'un avatar de 44 passe au-dela de l'anneau de story - rayon 33, carre 82, portee 15`() {
        val orbit = checkNotNull(layout(44f).orbit)

        assertThat(orbit.radius).isEqualTo(33f)
        assertThat(orbit.side).isEqualTo(82f)
        assertThat(orbit.reach).isEqualTo(15f)
    }

    @Test
    fun `la zone tactile du point reste centree sur lui et ne recouvre jamais le centre du visage`() {
        listOf(20f, 32f, 44f, 88f).forEach { nominal ->
            val at = layout(nominal)
            val zone = at.presenceTouchZone(maximum = 32f, centerClearance = 2f)

            assertThat(zone.centerX).isWithin(0.001f).of(at.presence().centerX)
            assertThat(zone.centerY).isWithin(0.001f).of(at.presence().centerY)
            assertThat(zone.width).isAtMost(32f)
            assertThat(zone.x).isAtLeast(nominal / 2f + 2f - 0.001f)
            assertThat(zone.y).isAtLeast(nominal / 2f + 2f - 0.001f)
        }
    }

    @Test
    fun `un rectangle mire de bas en haut garde sa taille et son debord, de l'autre cote`() {
        val at = layout(44f)
        val raised = at.mood.flippedVertically(44f)

        assertThat(raised.x).isEqualTo(at.mood.x)
        assertThat(raised.width).isEqualTo(at.mood.width)
        assertThat(raised.height).isEqualTo(at.mood.height)
        assertThat(raised.y).isWithin(0.001f).of(-(at.mood.y + at.mood.height - 44f))
    }

    @Test
    fun `le jumeau d'un badge, mire dans le coin oppose, a sa taille et son debord`() {
        val at = layout(88f)
        val twin = at.mood.flippedVertically(88f).flippedHorizontally(88f)

        assertThat(twin.width).isEqualTo(at.mood.width)
        assertThat(twin.height).isEqualTo(at.mood.height)
        assertThat(twin.x).isWithin(0.001f).of(88f - at.mood.x - at.mood.width)
        assertThat(twin.y).isWithin(0.001f).of(twin.x)
        assertThat(twin.x).isLessThan(0f)
    }

    @Test
    fun `la cible tactile d'un badge est centree sur lui et ne descend jamais sous son minimum`() {
        val mood = layout(88f).mood
        val target = mood.touchTarget(48f)

        assertThat(target.width).isEqualTo(48f)
        assertThat(target.height).isEqualTo(48f)
        assertThat(target.centerX).isWithin(0.001f).of(mood.centerX)
        assertThat(target.centerY).isWithin(0.001f).of(mood.centerY)

        val untouched = mood.touchTarget(12f)
        assertThat(untouched.width).isEqualTo(mood.width)
        assertThat(untouched.x).isWithin(0.001f).of(mood.x)
        assertThat(untouched.y).isWithin(0.001f).of(mood.y)
    }

    @Test
    fun `un badge ramene dans l'empreinte garde sa taille et ne deborde plus`() {
        val at = layout(44f)
        val law = at.presence()
        val inside = law.containedIn(44f)

        assertThat(law.x + law.width).isGreaterThan(44f)
        assertThat(inside.width).isEqualTo(law.width)
        assertThat(inside.height).isEqualTo(law.height)
        assertThat(inside.x + inside.width).isWithin(0.001f).of(44f)
        assertThat(inside.y + inside.height).isWithin(0.001f).of(44f)
        assertThat(at.circle!!.containedIn(44f).x).isAtLeast(0f)
    }

    @Test
    fun `une empreinte nulle ou invalide ne pose rien`() {
        val none = layout(0f)

        assertThat(none.presenceDiameter()).isEqualTo(0f)
        assertThat(none.mood.width).isEqualTo(0f)
        assertThat(none.circle).isNull()
        assertThat(none.battery).isNull()
        assertThat(none.phone).isNull()
        assertThat(none.orbit).isNull()
    }

    @Test
    fun `la zone de toucher de l'oeil est centree sur lui, et le centre du visage reste a l'avatar`() {
        val at = layout(44f)
        val eye = at.peek!!
        val zone = at.peekTouchZone(48f)!!

        assertThat(zone.width).isEqualTo(48f)
        assertThat(zone.height).isEqualTo(48f)
        assertThat(zone.centerX).isWithin(0.001f).of(eye.centerX)
        assertThat(zone.centerY).isWithin(0.001f).of(eye.centerY)

        assertThat(at.peekOwnsTouch(22f, 22f)).isFalse()
        listOf(eye.x to eye.centerY, eye.centerX to eye.y + eye.height, eye.centerX to eye.centerY, 60f to -10f).forEach { (x, y) ->
            assertThat(at.peekOwnsTouch(x, y)).isTrue()
        }
        assertThat(layout(12f).peekTouchZone(48f)).isNull()
        assertThat(layout(12f).peekOwnsTouch(12f, 0f)).isFalse()
    }
}
