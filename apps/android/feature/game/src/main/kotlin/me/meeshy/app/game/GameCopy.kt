package me.meeshy.app.game

import android.content.res.Resources
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import java.text.NumberFormat
import java.util.regex.Matcher
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale
import me.meeshy.sdk.model.game.GameAgreement
import me.meeshy.sdk.model.game.GameNumberFormat
import me.meeshy.sdk.model.game.GameOrdinal
import me.meeshy.sdk.model.game.GameText
import me.meeshy.sdk.model.game.GameTextArg
import me.meeshy.sdk.model.game.GameTextForm

/**
 * CE QUE LE JEU DIT, habillé dans la langue de l'interface. Les lois
 * (`GameCopyLaws`, `GameMissionTitles`, `GameErrorTexts`) rendent des
 * descripteurs [GameText] ; ici seulement ils deviennent des phrases.
 *
 * Les nombres sont formatés par la locale AVANT d'entrer dans la phrase (un
 * seul trou par nombre) ; l'accord se choisit sur l'entier
 * ([GameAgreement.isSingular]). Une ressource introuvable rend une chaîne vide,
 * jamais le nom d'une clé.
 */
object GameCopy {

    private const val SEPARATOR = " "

    fun resolve(
        resources: Resources,
        text: GameText,
        locale: Locale = resources.configuration.locales[0],
    ): String = when (text.key.form) {
        GameTextForm.Join -> text.args.joinToString(separator(resources, text.key.androidName, locale)) { argument(resources, it, locale) }
        GameTextForm.Plain -> plain(resources, text.key.androidName, text.args, locale)
        GameTextForm.Agreement -> agreed(resources, text, locale)
        GameTextForm.Plural -> plural(resources, text, locale)
        GameTextForm.Ordinal -> ordinal(resources, text, locale)
    }

    /** Une clé `Join` sans nom se joint par une espace ; avec un nom, par la ressource qu'il désigne (« , », « ، »). */
    private fun separator(resources: Resources, name: String, locale: Locale): String =
        if (name.isEmpty()) SEPARATOR else plain(resources, name, emptyList(), locale)

    /** « 1st », « 2nd », « 1re » : la ressource se choisit par la catégorie ordinale de la langue ([GameOrdinal]). */
    private fun ordinal(resources: Resources, text: GameText, locale: Locale): String {
        val count = text.args.filterIsInstance<GameTextArg.Count>().firstOrNull()?.value ?: 0
        val form = GameOrdinal.category(count, locale.language).suffix
        return plain(resources, "${text.key.androidName}_$form", text.args, locale)
    }

    private fun plain(resources: Resources, name: String, args: List<GameTextArg>, locale: Locale): String {
        val id = GameStringIds.string(name) ?: return ""
        return resources.getString(id, *args.map { argument(resources, it, locale) }.toTypedArray())
    }

    private fun agreed(resources: Resources, text: GameText, locale: Locale): String {
        val count = text.args.filterIsInstance<GameTextArg.Count>().firstOrNull()?.value ?: 0
        val form = if (GameAgreement.isSingular(count, locale.language)) "one" else "other"
        return plain(resources, "${text.key.androidName}_$form", text.args, locale)
    }

    private val countPlaceholder = Regex("%(?:1\\$)?d")

    /** `%d` écrirait « 103571 » : le gabarit pluriel est choisi par la catégorie, le nombre y entre formaté par la locale. */
    private fun plural(resources: Resources, text: GameText, locale: Locale): String {
        val count = text.args.filterIsInstance<GameTextArg.Count>().firstOrNull()?.value ?: 0
        val id = GameStringIds.plural(text.key.androidName) ?: return ""
        val grouped = Matcher.quoteReplacement(GameNumberFormat.formatCount(count, locale))
        return resources.getQuantityText(id, count).toString().replace(countPlaceholder, grouped)
    }

    private fun argument(resources: Resources, argument: GameTextArg, locale: Locale): String = when (argument) {
        is GameTextArg.Count -> GameNumberFormat.formatCount(argument.value, locale)
        is GameTextArg.Compact -> GameNumberFormat.tightCount(argument.value, locale)
        is GameTextArg.Verbatim -> argument.value
        is GameTextArg.Day -> day(argument.isoDay, locale)
        is GameTextArg.Month -> month(argument.isoMonth, locale)
        is GameTextArg.Decimal -> decimal(argument.value, locale)
        is GameTextArg.Nested -> resolve(resources, argument.text, locale)
    }

    /** Un jour civil `AAAA-MM-JJ`, écrit par la locale ; une clé illisible se dit telle quelle, jamais une exception. */
    fun day(isoDay: String, locale: Locale): String = runCatching {
        DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM).withLocale(locale).format(LocalDate.parse(isoDay))
    }.getOrDefault(isoDay)

    /** Un mois civil `AAAA-MM`, écrit par la locale ; une clé illisible se dit telle quelle. */
    fun month(isoMonth: String, locale: Locale): String = runCatching {
        DateTimeFormatter.ofPattern("LLLL y", locale).format(java.time.YearMonth.parse(isoMonth))
    }.getOrDefault(isoMonth)

    /** Deux décimales au plus, dans la locale (« 1,25 »). */
    fun decimal(value: Double, locale: Locale): String =
        NumberFormat.getNumberInstance(locale).apply { minimumFractionDigits = 0; maximumFractionDigits = 2 }.format(value)

    /** « 14:00 – 16:00 », écrit par la locale (12 h ou 24 h de l'appareil), jamais à la main. */
    fun windowRange(startMillis: Long, endMillis: Long, locale: Locale, zone: ZoneId = ZoneId.systemDefault()): String {
        val format = DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT).withLocale(locale).withZone(zone)
        return format.format(Instant.ofEpochMilli(startMillis)) + " – " + format.format(Instant.ofEpochMilli(endMillis))
    }

    /** Une heure du jour (minutes depuis minuit), écrite par la locale. */
    fun clock(minuteOfDay: Int, locale: Locale): String =
        DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT).withLocale(locale)
            .format(LocalTime.MIDNIGHT.plusMinutes(minuteOfDay.toLong()))
}

/** La phrase du descripteur, dans la langue de l'interface courante. */
@Composable
fun gameString(text: GameText): String {
    val resources = LocalContext.current.resources
    val configuration = LocalConfiguration.current
    return remember(text, configuration) { GameCopy.resolve(resources, text, configuration.locales[0]) }
}
