package me.meeshy.ui.component.kit

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import me.meeshy.sdk.translation.TranslationEngineDecision.Refusal
import me.meeshy.sdk.translation.TranslationPrivacyNote
import me.meeshy.sdk.translation.TranslationRequest
import me.meeshy.sdk.translation.TranslationSheetLaw
import me.meeshy.sdk.translation.TranslationSheetLaw.RowState
import me.meeshy.ui.R
import me.meeshy.ui.accessibility.decorative
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyTheme
import java.text.NumberFormat
import java.text.Normalizer
import java.util.Locale

/** Ce que l'hôte sait faire d'un geste de la feuille. Un geste absent retire sa rangée. */
public class MeeshyTranslationSheetActions(
    /** Montrer une version déjà là ; `null` = l'original. */
    public val display: (String?) -> Unit,
    /** Demander une langue qui manque, ou redemander celle qui a échoué. */
    public val request: (String) -> Unit,
    public val transcribe: (() -> Unit)? = null,
    public val correctSpokenLanguage: (() -> Unit)? = null,
    public val report: (() -> Unit)? = null,
    /** Donner l'accord de traiter sa voix, quand c'est lui qui manque. */
    public val configureVoice: (() -> Unit)? = null,
    /** Basculer le réglage en tête de feuille (#26428) ; la valeur à écrire est dans [TranslationSheetLaw.Setting.writes]. */
    public val changeSetting: ((TranslationSheetLaw.Setting) -> Unit)? = null,
)

/** La feuille s'ouvre à mi-hauteur et monte jusqu'à la liste entière. Jumeau iOS : `MeeshyTranslationSheetMetrics`. */
public object MeeshyTranslationSheetMetrics {
    public val Height: MeeshyAnchoredSheetHeight = MeeshyAnchoredSheetHeight.Detents(listOf(0.55f, 0.9f), initial = 0)
    public const val MAXIMUM_FRACTION: Float = 0.9f
    public const val MAXIMUM_WIDTH_DP: Int = 560
    public const val ROW_HEIGHT_DP: Int = 48
    public const val RING_DP: Int = 24

    private val MARKS = Regex("\\p{M}+")

    /** La recherche ignore la casse et les accents : « francais » trouve « Français ». */
    public fun matches(row: TranslationSheetLaw.Row, search: String, name: String): Boolean {
        val needle = folded(search)
        return needle.isEmpty() || needle in folded(name) || row.language.lowercase() == needle
    }

    /** « Français » : le nom système, une capitale en tête de rangée. */
    public fun languageName(code: String, locale: Locale): String = spokenLanguage(code, locale).replaceFirstChar { it.titlecase(locale) }

    /** « français » : le nom tel que le système le dit au milieu d'une phrase. */
    public fun spokenLanguage(code: String, locale: Locale): String = Locale.forLanguageTag(code).getDisplayLanguage(locale).ifBlank { code }

    private fun folded(text: String): String = Normalizer.normalize(text.trim(), Normalizer.Form.NFD).replace(MARKS, "").lowercase()
}

/**
 * **La feuille de traduction** (K58), la même pour un message, un vocal, un post, un commentaire et une story. À poser dans
 * la boîte de l'hôte, après son contenu. [law] à `null` : ses langues arrivent. Jumeau iOS : `.meeshyTranslationSheet`.
 */
@Composable
public fun MeeshyTranslationSheetHost(
    isOpen: Boolean,
    law: TranslationSheetLaw?,
    actions: MeeshyTranslationSheetActions,
    onDismissRequest: () -> Unit,
    modifier: Modifier = Modifier,
    surface: MeeshyAnchoredSheetSurface = MeeshyAnchoredSheetSurface.Theme,
) {
    MeeshyAnchoredSheetHost(
        open = Unit.takeIf { isOpen },
        onDismissRequest = onDismissRequest,
        modifier = modifier,
        title = stringResource(R.string.kit_translation_sheet_title),
        height = MeeshyTranslationSheetMetrics.Height,
        maximumFraction = MeeshyTranslationSheetMetrics.MAXIMUM_FRACTION,
        surface = surface,
        maxWidth = MeeshyTranslationSheetMetrics.MAXIMUM_WIDTH_DP.dp,
    ) {
        MeeshyTranslationSheetContent(law, actions, usesMediaInk = surface == MeeshyAnchoredSheetSurface.Dark)
    }
}

/**
 * Le contenu de la feuille, sans sa fenêtre. Il ne décide rien : [TranslationSheetLaw] dit les rangées et leurs gestes. Un
 * bloc vide n'existe pas, rien n'est grisé.
 */
@Composable
public fun MeeshyTranslationSheetContent(
    law: TranslationSheetLaw?,
    actions: MeeshyTranslationSheetActions,
    modifier: Modifier = Modifier,
    usesMediaInk: Boolean = false,
) {
    val tokens = MeeshyTheme.tokens
    val inks = if (usesMediaInk) {
        SheetInks(Color.White, Color.White, MeeshyPalette.ErrorSoft, MeeshyGlassTone.Deep)
    } else {
        SheetInks(tokens.textPrimary, tokens.textSecondary, tokens.errorInk, MeeshyGlassTone.Theme)
    }
    Column(
        modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        if (law == null) SheetLoading() else SheetSections(law, actions, inks)
    }
}

private data class SheetInks(val primary: Color, val accent: Color, val error: Color, val tone: MeeshyGlassTone)

@Composable
private fun SheetLoading() {
    val spoken = stringResource(R.string.kit_translation_sheet_loading)
    Column(Modifier.fillMaxWidth().clearAndSetSemantics { contentDescription = spoken }, Arrangement.spacedBy(12.dp)) {
        listOf(0.35f, 0.7f, 0.55f).forEach { MeeshySkeleton(MeeshySkeletonShape.Line(it)) }
    }
}

@Composable
private fun SheetSections(law: TranslationSheetLaw, actions: MeeshyTranslationSheetActions, inks: SheetInks) {
    val setting = law.setting
    if (setting != null && actions.changeSetting != null) SheetSetting(setting, actions.changeSetting, inks)
    law.original?.let { original ->
        SheetSection(stringResource(R.string.kit_translation_sheet_original), inks) {
            SheetRow(original, actions, inks)
            actions.transcribe?.takeIf { law.canTranscribe }?.let { SheetVerb(stringResource(R.string.kit_translation_sheet_transcribe), inks, it) }
            actions.correctSpokenLanguage?.let { SheetVerb(stringResource(R.string.kit_translation_sheet_correct_spoken_language), inks, it) }
        }
    }
    SheetRows(stringResource(R.string.kit_translation_sheet_available), law.available, actions, inks)
    SheetRows(stringResource(R.string.kit_translation_sheet_running), law.running, actions, inks)
    SheetRows(stringResource(R.string.kit_translation_sheet_others), law.suggested, actions, inks)
    law.refusal?.let { MeeshyNote(refusalText(it), kind = if (it == Refusal.OFFLINE) MeeshyNoteKind.Neutral else MeeshyNoteKind.Security) }
    law.privacy?.let { MeeshyNote(privacyText(it), kind = MeeshyNoteKind.Security) }
    actions.report?.takeIf { law.canReport }?.let { SheetVerb(stringResource(R.string.kit_translation_sheet_report), inks, it) }
    if (law.others.isNotEmpty()) SheetDirectory(law.others, actions, inks)
}

/** « Toujours traduire cette conversation », ou « Traduire automatiquement en français » : l'interrupteur, avant les langues. */
@Composable
private fun SheetSetting(setting: TranslationSheetLaw.Setting, onChange: (TranslationSheetLaw.Setting) -> Unit, inks: SheetInks) {
    MeeshyToggleRow(
        title = translationSettingText(setting),
        onClick = { onChange(setting) },
        accessory = MeeshyToggleRowAccessory.Toggle(isOn = setting.isOn),
        tone = inks.tone,
    )
}

/** Le nom du réglage : le même partout où il se propose (la feuille, l'offre au-dessus du champ). */
@Composable
public fun translationSettingText(setting: TranslationSheetLaw.Setting): String = when (setting) {
    is TranslationSheetLaw.Setting.Conversation -> stringResource(R.string.kit_translation_sheet_setting_conversation)
    is TranslationSheetLaw.Setting.Account -> stringResource(
        R.string.kit_translation_sheet_setting_account,
        MeeshyTranslationSheetMetrics.spokenLanguage(setting.language, LocalConfiguration.current.locales[0]),
    )
}

@Composable
private fun SheetDirectory(others: List<TranslationSheetLaw.Row>, actions: MeeshyTranslationSheetActions, inks: SheetInks) {
    val locale = LocalConfiguration.current.locales[0]
    var search by rememberSaveable { mutableStateOf("") }
    val found = remember(others, search, locale) {
        others.filter { MeeshyTranslationSheetMetrics.matches(it, search, MeeshyTranslationSheetMetrics.languageName(it.language, locale)) }
    }
    val label = stringResource(R.string.kit_translation_sheet_search)
    MeeshyField(label = label, text = search, onChange = { search = it }, input = MeeshyFieldInput.Search, prompt = label, tone = inks.tone)
    SheetRows(stringResource(R.string.kit_translation_sheet_all_languages), found, actions, inks)
    if (found.isEmpty()) Text(stringResource(R.string.kit_translation_sheet_no_result), color = inks.accent, fontSize = 13.sp)
}

@Composable
private fun SheetRows(title: String, rows: List<TranslationSheetLaw.Row>, actions: MeeshyTranslationSheetActions, inks: SheetInks) {
    if (rows.isEmpty()) return
    SheetSection(title, inks) { rows.forEach { SheetRow(it, actions, inks) } }
}

@Composable
private fun SheetSection(title: String, inks: SheetInks, rows: @Composable () -> Unit) {
    Column(Modifier.fillMaxWidth()) {
        Text(title, color = inks.accent, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.semantics { heading() })
        rows()
    }
}

@Composable
private fun SheetVerb(title: String, inks: SheetInks, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = onClick).heightIn(min = MeeshyTranslationSheetMetrics.ROW_HEIGHT_DP.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) { Text(title, color = inks.accent, fontSize = 16.sp, fontWeight = FontWeight.SemiBold) }
}

/** Une langue, une rangée : son nom, ce qui lui arrive, et le seul geste qui a un effet. */
@Composable
private fun SheetRow(row: TranslationSheetLaw.Row, actions: MeeshyTranslationSheetActions, inks: SheetInks) {
    val locale = LocalConfiguration.current.locales[0]
    val name = when (row.language) {
        "" -> stringResource(R.string.kit_translation_sheet_original)
        else -> remember(row.language, locale) { MeeshyTranslationSheetMetrics.languageName(row.language, locale) }
    }
    Row(
        Modifier.fillMaxWidth().heightIn(min = MeeshyTranslationSheetMetrics.ROW_HEIGHT_DP.dp),
        Arrangement.spacedBy(12.dp),
        Alignment.CenterVertically,
    ) {
        val fill = Modifier.weight(1f)
        when (row.state) {
            RowState.RUNNING -> RunningLanguage(name, row, inks, locale, fill)
            RowState.FAILED -> RowTexts(name, failureText(row.failure), inks.error, row, inks, fill)
            RowState.ORIGINAL, RowState.AVAILABLE, RowState.OFFERED -> LanguageChoice(name, row, actions, inks, fill)
        }
        val configureVoice = actions.configureVoice?.takeIf { row.failure == TranslationRequest.Failure.CONSENT_REQUIRED }
        if (configureVoice != null) {
            val verb = stringResource(R.string.kit_translation_sheet_configure_voice)
            SheetRemedy(verb, verb, inks, configureVoice)
        } else if (row.canRetry) {
            SheetRemedy(stringResource(R.string.kit_translation_sheet_retry), stringResource(R.string.kit_translation_sheet_retry_in, name), inks) {
                actions.request(row.language)
            }
        }
    }
}

/** Le geste qui répare une rangée en échec. */
@Composable
private fun SheetRemedy(title: String, spoken: String, inks: SheetInks, onClick: () -> Unit) {
    Row(
        Modifier.clickable(role = Role.Button, onClick = onClick)
            .heightIn(min = MeeshyTranslationSheetMetrics.ROW_HEIGHT_DP.dp)
            .padding(horizontal = 8.dp)
            .semantics { contentDescription = spoken },
        verticalAlignment = Alignment.CenterVertically,
    ) { Text(title, color = inks.accent, fontSize = 16.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.clearAndSetSemantics {}) }
}

@Composable
private fun RunningLanguage(name: String, row: TranslationSheetLaw.Row, inks: SheetInks, locale: Locale, modifier: Modifier) {
    val stage = stageText(row.stage)
    val detail = row.progress?.let { "$stage · ${NumberFormat.getPercentInstance(locale).format(it)}" } ?: stage
    Row(modifier.semantics(mergeDescendants = true) {}, Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        RowTexts(name, detail, inks.accent, row, inks, Modifier.weight(1f))
        MeeshyProgressRing(
            progress = row.progress?.toFloat(),
            label = null,
            modifier = Modifier.decorative(),
            diameter = MeeshyTranslationSheetMetrics.RING_DP.dp,
            showsPercent = false,
            tone = inks.tone,
        )
    }
}

@Composable
private fun LanguageChoice(name: String, row: TranslationSheetLaw.Row, actions: MeeshyTranslationSheetActions, inks: SheetInks, modifier: Modifier) {
    val partial = if (row.failure == null) null else stringResource(R.string.kit_translation_sheet_partial)
    val spoken = if (row.state == RowState.OFFERED) stringResource(R.string.kit_translation_sheet_translate_into, name) else name
    Row(
        modifier
            .clickable(role = Role.Button) {
                when (row.state) {
                    RowState.OFFERED -> actions.request(row.language)
                    RowState.ORIGINAL -> actions.display(null)
                    else -> actions.display(row.language)
                }
            }
            .heightIn(min = MeeshyTranslationSheetMetrics.ROW_HEIGHT_DP.dp)
            .semantics {
                contentDescription = spoken
                selected = row.isDisplayed
                if (partial != null) stateDescription = partial
            },
        Arrangement.spacedBy(12.dp),
        Alignment.CenterVertically,
    ) {
        RowTexts(name, partial, inks.accent, row, inks, Modifier.weight(1f).clearAndSetSemantics {})
        if (row.isDisplayed) Icon(MeeshyIcons.Check, contentDescription = null, tint = inks.accent, modifier = Modifier.size(20.dp).decorative())
    }
}

@Composable
private fun RowTexts(name: String, detail: String?, detailColor: Color, row: TranslationSheetLaw.Row, inks: SheetInks, modifier: Modifier) {
    Column(modifier.padding(vertical = 4.dp), Arrangement.spacedBy(2.dp)) {
        Text(name, color = inks.primary, fontSize = 16.sp, fontWeight = if (row.isDisplayed) FontWeight.Bold else FontWeight.Normal)
        if (detail != null) Text(detail, color = detailColor, fontSize = 13.sp)
    }
}

@Composable
private fun stageText(stage: TranslationRequest.StageKind?): String = stringResource(
    when (stage) {
        TranslationRequest.StageKind.TRANSCRIPTION -> R.string.kit_translation_sheet_stage_transcription
        TranslationRequest.StageKind.VOICE -> R.string.kit_translation_sheet_stage_voice
        TranslationRequest.StageKind.TEXT, null -> R.string.kit_translation_sheet_stage_text
    },
)

@Composable
private fun failureText(failure: TranslationRequest.Failure?): String = stringResource(
    when (failure) {
        TranslationRequest.Failure.UNSUPPORTED_PAIR -> R.string.kit_translation_sheet_failure_unsupported_pair
        TranslationRequest.Failure.TIMEOUT -> R.string.kit_translation_sheet_failure_timeout
        TranslationRequest.Failure.OFFLINE -> R.string.kit_translation_sheet_failure_offline
        TranslationRequest.Failure.CONSENT_REQUIRED -> R.string.kit_translation_sheet_failure_consent_required
        TranslationRequest.Failure.NOT_ALLOWED -> R.string.kit_translation_sheet_failure_not_allowed
        TranslationRequest.Failure.CONTENT_GONE -> R.string.kit_translation_sheet_failure_content_gone
        TranslationRequest.Failure.UNAVAILABLE, TranslationRequest.Failure.REJECTED, null -> R.string.kit_translation_sheet_failure_generic
    },
)

@Composable
private fun refusalText(refusal: Refusal): String = stringResource(
    when (refusal) {
        Refusal.DELETED -> R.string.kit_translation_sheet_refusal_deleted
        Refusal.PROTECTED -> R.string.kit_translation_sheet_refusal_protected
        Refusal.ENCRYPTED -> R.string.kit_translation_sheet_refusal_encrypted
        Refusal.OFFLINE -> R.string.kit_translation_sheet_refusal_offline
    },
)

@Composable
private fun privacyText(note: TranslationPrivacyNote): String = stringResource(
    when (note) {
        TranslationPrivacyNote.ON_DEVICE -> R.string.kit_translation_sheet_privacy_on_device
        TranslationPrivacyNote.MEESHY_SERVER -> R.string.kit_translation_sheet_privacy_meeshy_server
    },
)
