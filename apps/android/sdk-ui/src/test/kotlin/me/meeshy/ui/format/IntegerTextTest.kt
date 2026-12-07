package me.meeshy.ui.format

import com.google.common.truth.Truth.assertThat
import java.text.NumberFormat
import java.util.Locale
import org.junit.Test

class IntegerTextTest {

    @Test
    fun writesTheIntegerAsTheReaderLocaleDoes() {
        listOf(Locale.FRANCE, Locale.US, Locale.GERMANY, Locale.forLanguageTag("ar-EG")).forEach { locale ->
            assertThat(IntegerText.format(1_234_567, locale))
                .isEqualTo(NumberFormat.getIntegerInstance(locale).format(1_234_567))
        }
    }

    @Test
    fun twoLocalesNeverShareAFormatter() {
        val french = IntegerText.format(5_529, Locale.FRANCE)
        val american = IntegerText.format(5_529, Locale.US)

        assertThat(american).isEqualTo("5,529")
        assertThat(french).isNotEqualTo(american)
        assertThat(IntegerText.format(5_529, Locale.FRANCE)).isEqualTo(french)
    }
}
