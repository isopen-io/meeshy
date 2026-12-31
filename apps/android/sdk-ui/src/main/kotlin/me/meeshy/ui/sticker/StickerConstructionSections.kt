package me.meeshy.ui.sticker

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyGridScope
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import java.util.Locale
import me.meeshy.sdk.model.scene.SceneLink
import me.meeshy.sdk.model.scene.SceneLinkStyle
import me.meeshy.sdk.model.sticker.MeeInstantCatalog
import me.meeshy.sdk.model.sticker.MeeSlot
import me.meeshy.sdk.model.sticker.StickerSheetChoice
import me.meeshy.sdk.model.sticker.StickerSlotFiller
import me.meeshy.sdk.model.sticker.StickerTemplate
import me.meeshy.sdk.model.sticker.StickerTemplateCatalog
import me.meeshy.sdk.model.sticker.StickerTemplateFamily
import me.meeshy.ui.R
import me.meeshy.ui.component.kit.MeeshyGlassTone
import me.meeshy.ui.component.kit.MeeshyProgressRing
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/** Une vignette de « Mes stickers » : son identifiant et ce que Coil sait charger (le fichier local). */
@Immutable
public data class StickerLibraryThumb(public val id: String, public val model: Any?)

/**
 * « Mes stickers » tels que l'hôte les sert. [onPaste] : coller l'image du presse-papiers ; [onLift] : détourer le sujet
 * d'une photo. Chacun n'est remis que s'il AGIT ici (presse-papiers sans image, détourage non servi ⇒ `null`, la porte
 * n'est pas dessinée). [arriving] : les images choisies qui se préparent, montrées sous leur anneau (#26812).
 */
@Immutable
public class StickerLibraryShelf(
    public val items: List<StickerLibraryThumb>,
    public val onPaste: (() -> Unit)?,
    public val onLift: (() -> Unit)?,
    public val arriving: List<StickerLibraryThumb> = emptyList(),
)

/**
 * Ce qu'on écrit sous la puce Instant (#23116, `StickerInstantFieldsBand` d'iOS) : le message, l'heure préremplie à
 * l'ouverture, le lieu et la météo. Seules ces quatre données s'écrivent dans un dessin d'Android ; un champ de plus ne
 * changerait aucun sticker. Un champ effacé montre son vide et rend à l'envoi ce que l'appareil sait.
 */
@Stable
internal class StickerInstantInput(
    message: MutableState<String>,
    time: MutableState<String?>,
    place: MutableState<String>,
    weather: MutableState<String>,
    private val deviceTime: String?,
) {
    var message by message
    private var typedTime by time
    var place by place
    var weather by weather

    var time: String
        get() = typedTime ?: deviceTime.orEmpty()
        set(value) { typedTime = value }

    val slots: Map<MeeSlot, String>
        get() = MeeInstantCatalog.typedSlots(message, time.ifBlank { deviceTime.orEmpty() }, place, weather)
}

@Composable
internal fun rememberStickerInstantInput(construction: StickerConstruction?): StickerInstantInput {
    val locale = LocalConfiguration.current.locales[0] ?: Locale.getDefault()
    val message = rememberSaveable { mutableStateOf("") }
    val time = rememberSaveable { mutableStateOf<String?>(null) }
    val place = rememberSaveable { mutableStateOf("") }
    val weather = rememberSaveable { mutableStateOf("") }
    return remember(construction?.openedAt, locale) {
        val device = construction?.let { StickerSlotFiller.timeSlots(it.openedAt, it.zone, locale)[StickerSlotFiller.TIME] }
        StickerInstantInput(message, time, place, weather, device)
    }
}

/**
 * La puce Instant : les données d'abord, les Instants de Mee et Meo, puis les cadres à MOTS — ils montrent les mots tapés et
 * ne se posent qu'avec eux — et les décorations d'HEURE, figées à l'ouverture : ce qu'on voit est ce qui se pose.
 *
 * [typedLink] : sur une scène, le message tapé EST une adresse (#26804) ; ses formes de lien, en tête, prennent la place des
 * cadres à mots, qui n'en feraient rien de cliquable. [posesLinks] : l'hôte pose des liens, une adresse ne se coupe pas.
 */
internal fun LazyGridScope.instantContent(
    construction: StickerConstruction,
    input: StickerInstantInput,
    locale: Locale,
    typedLink: Map<String, String>? = null,
    posesLinks: Boolean = false,
) {
    item(key = "instant:fields", span = { GridItemSpan(maxLineSpan) }, contentType = "field") {
        StickerInstantFields(input, withMoment = construction.instants, keepsAddresses = posesLinks)
    }
    if (typedLink != null) {
        header("custom:link", R.string.sticker_text_is_link)
        linkForms(typedLink)
    }
    if (construction.instants) meeInstantSections(input.slots)
    if (typedLink == null) {
        header("custom:text", R.string.sticker_custom_text)
        templateCells(TEXT_TEMPLATES) { StickerSlotFiller.slotsFor(it, construction.openedAt, construction.zone, locale, input.message) }
    }
    header("custom:time", R.string.sticker_custom_time)
    templateCells(TIME_TEMPLATES) { StickerSlotFiller.slotsFor(it, construction.openedAt, construction.zone, locale, "") }
}

private val TEXT_TEMPLATES by lazy { drawn(StickerTemplateFamily.TEXT) }
private val TIME_TEMPLATES by lazy { drawn(StickerTemplateFamily.TIME) }

private fun drawn(family: StickerTemplateFamily) = StickerTemplateCatalog.templates(family).filter { StickerTemplateArtwork.knows(it.id) }

@Composable
private fun StickerInstantFields(input: StickerInstantInput, withMoment: Boolean, keepsAddresses: Boolean) {
    Column(verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm)) {
        StickerDatumField(
            input.message, { input.message = it }, stringResource(R.string.sticker_text_placeholder),
            stringResource(R.string.sticker_text_field_a11y), Modifier.fillMaxWidth(), keepsAddresses,
        )
        if (withMoment) Row(horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm)) {
            val time = stringResource(R.string.sticker_instant_field_heure)
            val place = stringResource(R.string.sticker_instant_field_lieu)
            val weather = stringResource(R.string.sticker_instant_field_meteo)
            StickerDatumField(input.time, { input.time = it }, time, time, Modifier.weight(1f))
            StickerDatumField(input.place, { input.place = it }, place, place, Modifier.weight(1f))
            StickerDatumField(input.weather, { input.weather = it }, weather, weather, Modifier.weight(1f))
        }
    }
}

private fun LazyGridScope.header(key: String, title: Int) {
    item(key = "header:$key", span = { GridItemSpan(maxLineSpan) }, contentType = "header") { StickerPageHeader(stringResource(title)) }
}

private fun LazyGridScope.templateCells(templates: List<StickerTemplate>, slotsOf: (StickerTemplate) -> Map<String, String>?) {
    items(templates.size, key = { "template:${templates[it].id}" }, contentType = { "template" }) { index ->
        val template = templates[index]
        val slots = slotsOf(template)
        val name = stickerTemplateLabel(template, slots.orEmpty())
        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
            StickerChoiceCell(
                choice = StickerSheetChoice.Template(template.id, slots.orEmpty()),
                label = name,
                side = StickerArtCellSize,
                enabled = slots != null,
            ) {
                Box(Modifier.padding(2.dp), contentAlignment = Alignment.Center) {
                    StickerTemplateArtwork(template.id, slots ?: emptyMap(), body = 9.dp)
                }
            }
        }
    }
}

internal fun LazyGridScope.libraryShelf(library: StickerLibraryShelf) {
    item(key = "library:header", span = { GridItemSpan(maxLineSpan) }, contentType = "libraryHeader") {
        LibraryHeader(library)
    }
    items(library.arriving.size, key = { "library:arriving:${library.arriving[it].id}" }, contentType = { "arriving" }) { index ->
        ArrivingSticker(library.arriving[index])
    }
    if (library.items.isEmpty()) {
        if (library.arriving.isNotEmpty()) return
        item(key = "library:empty", span = { GridItemSpan(maxLineSpan) }, contentType = "empty") {
            Text(
                text = stringResource(R.string.sticker_library_empty),
                color = MeeshyTheme.tokens.textMuted,
                fontSize = 13.sp,
                textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth().padding(vertical = MeeshySpacing.md),
            )
        }
        return
    }
    items(library.items.size, key = { "library:${library.items[it].id}" }, contentType = { "library" }) { index ->
        val thumb = library.items[index]
        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
            StickerChoiceCell(StickerSheetChoice.Library(thumb.id), stringResource(R.string.sticker_library_item_a11y), StickerArtCellSize) {
                AsyncImage(model = thumb.model, contentDescription = null, contentScale = ContentScale.Fit, modifier = Modifier.padding(4.dp))
            }
        }
    }
}

@Composable
private fun ArrivingSticker(thumb: StickerLibraryThumb) {
    Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
        AsyncImage(model = thumb.model, contentDescription = null, contentScale = ContentScale.Fit, modifier = Modifier.size(StickerArtCellSize).padding(4.dp))
        MeeshyProgressRing(progress = null, label = stringResource(R.string.media_preparing), diameter = 32.dp, scrim = true, tone = MeeshyGlassTone.Plain)
    }
}

@Composable
private fun LibraryHeader(library: StickerLibraryShelf) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(top = MeeshySpacing.sm),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
    ) {
        StickerPageHeader(stringResource(R.string.sticker_library_title), Modifier.weight(1f))
        library.onPaste?.let { paste ->
            val label = stringResource(R.string.sticker_library_paste)
            AssistChip(
                onClick = paste,
                label = { Text(label) },
                leadingIcon = { Icon(MeeshyIcons.AddPhoto, contentDescription = null) },
                modifier = Modifier.heightIn(min = 48.dp).semantics { contentDescription = label },
            )
        }
        library.onLift?.let { lift ->
            val label = stringResource(R.string.sticker_library_lift_a11y)
            AssistChip(
                onClick = lift,
                label = { Text(stringResource(R.string.sticker_library_lift)) },
                leadingIcon = { Icon(MeeshyIcons.Cut, contentDescription = null) },
                modifier = Modifier.heightIn(min = 48.dp).semantics { contentDescription = label },
            )
        }
    }
}

@Composable
private fun StickerDatumField(
    typed: String,
    onChange: (String) -> Unit,
    prompt: String,
    label: String,
    modifier: Modifier,
    keepsAddresses: Boolean = false,
) {
    Box(
        modifier = modifier
            .clip(RoundedCornerShape(MeeshyRadius.pill))
            .background(MeeshyTheme.tokens.inputBackground)
            .heightIn(min = 48.dp)
            .padding(horizontal = MeeshySpacing.md),
        contentAlignment = Alignment.CenterStart,
    ) {
        BasicTextField(
            value = typed,
            onValueChange = { onChange(if (keepsAddresses && SceneLink.fromText(it) != null) it else it.take(MAX_WORDS)) },
            singleLine = true,
            textStyle = TextStyle(color = MeeshyTheme.tokens.textPrimary, fontSize = 15.sp),
            cursorBrush = SolidColor(MeeshyPalette.Indigo500),
            modifier = Modifier.fillMaxWidth().semantics { contentDescription = label },
            decorationBox = { inner ->
                if (typed.isEmpty()) Text(prompt, color = MeeshyTheme.tokens.textMuted, fontSize = 15.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                inner()
            },
        )
    }
}

private const val MAX_WORDS = 80

/** Les aiguilles lisent l'heure en nombres, un lien son adresse entière : ce ne sont pas des mots à dire. */
private val MACHINE_SLOTS = setOf(StickerSlotFiller.HOUR, StickerSlotFiller.MINUTE, SceneLink.URL_SLOT)

/** Ce que TalkBack dit d'un gabarit : son nom, puis les valeurs qu'il montre (« Néon — Salut », « Heure numérique — 14:07 »). */
@Composable
internal fun stickerTemplateLabel(template: StickerTemplate, slots: Map<String, String>): String {
    val name = stickerTemplateName(template.id) ?: template.fallbackEmoji
    val shown = template.slots.filterNot { it.name in MACHINE_SLOTS }.mapNotNull { slots[it.name]?.takeIf(String::isNotBlank) }
    return if (shown.isEmpty()) name else "$name — ${shown.joinToString(", ")}"
}

/** Le nom d'un gabarit tel que TalkBack le dit ; `null` pour un gabarit hors du catalogue dessiné. */
@Composable
public fun stickerTemplateName(templateId: String): String? = when (templateId) {
    "text.speechBubble" -> R.string.sticker_template_text_speech_bubble
    "text.thoughtBubble" -> R.string.sticker_template_text_thought_bubble
    "text.stickyNote" -> R.string.sticker_template_text_sticky_note
    "text.ribbon" -> R.string.sticker_template_text_ribbon
    "text.badge" -> R.string.sticker_template_text_badge
    "text.neon" -> R.string.sticker_template_text_neon
    "text.tag" -> R.string.sticker_template_text_tag
    "text.signboard" -> R.string.sticker_template_text_signboard
    "text.tape" -> R.string.sticker_template_text_tape
    "text.stamp" -> R.string.sticker_template_text_stamp
    "time.digital" -> R.string.sticker_template_time_digital
    "time.analog" -> R.string.sticker_template_time_analog
    "time.ribbon" -> R.string.sticker_template_time_ribbon
    "time.calendarDay" -> R.string.sticker_template_time_calendar_day
    SceneLinkStyle.CARD -> R.string.sticker_template_link_card
    SceneLinkStyle.PILL -> R.string.sticker_template_link_pill
    SceneLinkStyle.BUTTON -> R.string.sticker_template_link_button
    SceneLinkStyle.OUTLINE -> R.string.sticker_template_link_outline
    SceneLinkStyle.DARK -> R.string.sticker_template_link_dark
    SceneLinkStyle.NOTE -> R.string.sticker_template_link_note
    else -> null
}?.let { stringResource(it) }
