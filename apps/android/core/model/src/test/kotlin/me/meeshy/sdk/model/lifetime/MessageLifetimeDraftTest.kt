package me.meeshy.sdk.model.lifetime

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import org.junit.Test

/** La zone libre de la durée de vie : des minutes tapées, d'une minute à cinq ans, et le bouton qui ne paraît que pour un vrai changement. */
class MessageLifetimeDraftTest {

    private fun typed(text: String, current: Int? = 3_600) = MessageLifetimeDraft.of(current).typing(text)

    @Test
    fun `le champ s ouvre sur la duree en cours, vide quand elle est desactivee`() {
        assertThat(MessageLifetimeDraft.of(3_600).digits).isEqualTo("60")
        assertThat(MessageLifetimeDraft.of(null).digits).isEmpty()
        assertThat(MessageLifetimeDraft.of(null).typed).isEqualTo(TypedLifetime.Blank)
    }

    @Test
    fun `la duree en cours ne s applique pas une seconde fois`() {
        assertThat(MessageLifetimeDraft.of(3_600).applicable).isNull()
        assertThat(typed("60").applicable).isNull()
        assertThat(typed("90").applicable).isEqualTo(5_400)
    }

    @Test
    fun `une duree desactivee accepte toute duree tapee`() {
        assertThat(typed("60", current = null).applicable).isEqualTo(3_600)
    }

    @Test
    fun `sous une minute et au dela de cinq ans rien ne s applique et la saisie le dit`() {
        assertThat(typed("0").typed).isEqualTo(TypedLifetime.TooShort)
        assertThat(typed("0").applicable).isNull()
        assertThat(typed("2628000").applicable).isEqualTo(MessageLifetime.MAX_SECONDS)
        assertThat(typed("2628001").typed).isEqualTo(TypedLifetime.TooLong)
        assertThat(typed("99999999").typed).isEqualTo(TypedLifetime.TooLong)
        assertThat(typed("2628001").applicable).isNull()
    }

    @Test
    fun `seuls les chiffres comptent, espaces de milliers et chiffres arabes compris`() {
        listOf("20 160", "20\u00A0160", "20,160", "20.160", "٢٠١٦٠", "020160").forEach { text ->
            assertWithMessage(text).that(typed(text).digits).isEqualTo("20160")
        }
        assertThat(typed("-5").digits).isEqualTo("5")
        assertThat(typed("abc").typed).isEqualTo(TypedLifetime.Blank)
        assertThat(typed("abc").applicable).isNull()
    }

    @Test
    fun `une saisie interminable s arrete sans deborder`() {
        assertThat(typed("123456789012345678901234567890").digits).isEqualTo("12345678")
        assertThat(typed("123456789012345678901234567890").typed).isEqualTo(TypedLifetime.TooLong)
    }

    @Test
    fun `la duree changee ailleurs remplit un champ que personne n a touche`() {
        assertThat(MessageLifetimeDraft.of(3_600).following(43_200).digits).isEqualTo("720")
        assertThat(MessageLifetimeDraft.of(3_600).following(null).digits).isEmpty()
    }

    @Test
    fun `une saisie en cours survit au changement fait ailleurs`() {
        val draft = typed("90").following(5_400)

        assertThat(draft.digits).isEqualTo("90")
        assertThat(draft.applicable).isNull()
        assertThat(typed("90").following(43_200).applicable).isEqualTo(5_400)
    }
}
