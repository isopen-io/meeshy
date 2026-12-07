package me.meeshy.ui.format

import java.text.NumberFormat
import java.util.Locale

/**
 * Un entier écrit dans la locale du lecteur, avec UN formateur par locale et par fil : `NumberFormat.getIntegerInstance`
 * reconstruit ses tables à chaque appel, et chaque rangée de la liste composée au défilement le payait (trace S8, #13985).
 */
public object IntegerText {
    private val formatters = ThreadLocal.withInitial { HashMap<Locale, NumberFormat>() }

    public fun format(value: Long, locale: Locale): String =
        formatters.get().getOrPut(locale) { NumberFormat.getIntegerInstance(locale) }.format(value)

    public fun format(value: Int, locale: Locale): String = format(value.toLong(), locale)
}
