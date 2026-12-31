package me.meeshy.ui.sticker

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyGridScope
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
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
import androidx.compose.ui.layout.layout
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.roundToInt
import kotlinx.coroutines.delay
import me.meeshy.sdk.model.scene.SceneContentCard
import me.meeshy.sdk.model.scene.SceneContentReach
import me.meeshy.sdk.model.scene.SceneLink
import me.meeshy.sdk.model.scene.SceneLinkFacts
import me.meeshy.sdk.model.scene.SceneLinkPose
import me.meeshy.sdk.model.scene.SceneLinkStyle
import me.meeshy.sdk.model.scene.SceneTypedLink
import me.meeshy.sdk.model.sticker.StickerFlatChip
import me.meeshy.sdk.model.sticker.StickerSheetChoice
import me.meeshy.sdk.model.sticker.StickerTemplateCatalog
import me.meeshy.ui.R
import me.meeshy.ui.component.contentcard.sceneContentLabel
import me.meeshy.ui.story.canvas.SceneTemplateArtwork
import me.meeshy.ui.story.canvas.rememberSceneContentFace
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/**
 * **Ce que la feuille gagne au-dessus d'une SCÈNE** (#26804, #26805, #26806) : un lien, une mention et la carte d'une
 * publication s'ouvrent au toucher, donc un message ou un commentaire n'en propose aucun.
 *
 * - [facts] : ce que l'hôte apprend d'une adresse — la publication d'un lien suivi, sinon le titre de la page. Ne lève pas :
 *   une adresse muette rend [SceneLinkFacts.None]. L'hôte garde la MÊME instance d'une composition à l'autre.
 * - [mention] : le sélecteur de personnes de l'hôte.
 */
@Immutable
public class StickerSceneShelf(
    public val facts: suspend (SceneTypedLink) -> SceneLinkFacts,
    public val mention: @Composable () -> Unit,
)

/** Les puces qu'une scène ajoute : chacune a son champ, la recherche de la vue s'efface. */
internal val SCENE_CHIPS: Set<StickerFlatChip> = setOf(StickerFlatChip.LINK, StickerFlatChip.MENTION, StickerFlatChip.PUBLICATION)

/** Les adresses tapées : la feuille les garde, aller voir une autre puce n'efface rien. */
@Stable
internal class StickerSceneInput(link: MutableState<String>, publication: MutableState<String>) {
    var link by link
    var publication by publication
}

@Composable
internal fun rememberStickerSceneInput(): StickerSceneInput {
    val link = rememberSaveable { mutableStateOf("") }
    val publication = rememberSaveable { mutableStateOf("") }
    return remember { StickerSceneInput(link, publication) }
}

/** Ce que l'hôte a appris de [link] ; `null` : pas encore lu. Une adresse nouvelle efface d'abord la réponse de l'ancienne. */
@Composable
private fun StickerSceneShelf.factsOf(link: SceneTypedLink?): SceneLinkFacts? {
    var read by remember(this, link) { mutableStateOf<SceneLinkFacts?>(null) }
    LaunchedEffect(this, link) {
        if (link == null) return@LaunchedEffect
        delay(TYPING_SETTLES_MILLIS)
        read = facts(link)
    }
    return read
}

/** Le texte tapé sous Instant est une adresse : les emplacements de ses formes de lien ; `null` : ce sont des mots. */
@Composable
internal fun StickerSceneShelf.linkSlotsOf(text: String): Map<String, String>? {
    val link = remember(text) { SceneLink.fromText(text) }
    val facts = factsOf(link)
    return link?.let { SceneLinkPose.slots(it, facts ?: SceneLinkFacts.None) }
}

/** La puce Lien : un champ, les six formes dessous. Sans adresse, un spécimen les montre sans rien poser. */
@Composable
internal fun StickerLinkPage(view: StickerFlatView, scene: StickerSceneShelf) {
    val typed = view.sceneInput.link
    val link = remember(typed) { SceneLink.typed(typed) }
    val facts = scene.factsOf(link)
    val specimen = mapOf(
        SceneLink.HOST_SLOT to stringResource(R.string.sticker_link_specimen_host),
        SceneLink.TITLE_SLOT to stringResource(R.string.sticker_link_specimen_title),
    )
    val slots = link?.let { SceneLinkPose.slots(it, facts ?: SceneLinkFacts.None) } ?: specimen
    StickerFlatGrid(view, onOpenShop = null) {
        fullRow("link:field") {
            StickerAddressField(
                typed = typed,
                onChange = { view.sceneInput.link = it },
                prompt = stringResource(R.string.sticker_link_placeholder),
                refusal = if (link == null) stringResource(R.string.sticker_link_refused) else null,
            )
        }
        linkForms(slots, enabled = link != null)
    }
}

/**
 * La puce Publication : on colle l'adresse d'un post, d'un réel, d'une story ou d'une humeur, sa carte se montre, un toucher la
 * pose. Un lien suivi se résout d'abord ; une publication indisponible se dit et ne se pose pas.
 */
@Composable
internal fun StickerPublicationPage(view: StickerFlatView, scene: StickerSceneShelf) {
    val typed = view.sceneInput.publication
    val link = remember(typed) { SceneLink.typed(typed) }
    val facts = scene.factsOf(link)
    val slots = link?.let { SceneLinkPose.slots(it, facts ?: SceneLinkFacts.None) }?.takeIf(SceneContentCard::isContentLink)
    val isReading = link != null && slots == null && facts == null && SceneLinkPose.toResolve(link.url) != null
    StickerFlatGrid(view, onOpenShop = null) {
        fullRow("publication:field") {
            StickerAddressField(
                typed = typed,
                onChange = { view.sceneInput.publication = it },
                prompt = stringResource(R.string.sticker_publication_placeholder),
                refusal = if (slots == null && !isReading) stringResource(R.string.sticker_publication_refused) else null,
            )
        }
        if (slots != null) fullRow("publication:card") { StickerPublicationChoice(slots) }
        if (isReading) fullRow("publication:reading") {
            Box(Modifier.fillMaxWidth().padding(MeeshySpacing.xl), contentAlignment = Alignment.Center) {
                CircularProgressIndicator(color = view.accent)
            }
        }
    }
}

/** Les six formes d'un lien, la case du double toucher : on choisit ici celle qui part la première. */
internal fun LazyGridScope.linkForms(slots: Map<String, String>, enabled: Boolean = true) {
    items(
        count = SceneLinkStyle.ordered.size,
        key = { "template:${SceneLinkStyle.ordered[it]}" },
        span = { GridItemSpan(minOf(LINK_FORM_SPAN, maxLineSpan)) },
        contentType = { "link" },
    ) { index -> StickerLinkForm(SceneLinkStyle.ordered[index], slots, enabled) }
}

@Composable
private fun StickerLinkForm(templateId: String, slots: Map<String, String>, enabled: Boolean) {
    val template = StickerTemplateCatalog.template(templateId) ?: return
    StickerChoiceCell(
        choice = StickerSheetChoice.Template(templateId, slots),
        label = stickerTemplateLabel(template, slots),
        side = StickerArtCellSize,
        modifier = Modifier.fillMaxWidth(),
        enabled = enabled,
    ) {
        Box(Modifier.padding(MeeshySpacing.xs).shrunkToFit().clearAndSetSemantics { }) {
            SceneTemplateArtwork(templateId, slots, side = LINK_FORM_SIDE)
        }
    }
}

@Composable
private fun StickerPublicationChoice(slots: Map<String, String>) {
    val ref = remember(slots) { SceneContentCard.of(SceneContentCard.TEMPLATE_ID, slots) } ?: return
    val face = rememberSceneContentFace(ref)
    Box(Modifier.fillMaxWidth().padding(vertical = MeeshySpacing.md), contentAlignment = Alignment.Center) {
        StickerChoiceCell(
            choice = StickerSheetChoice.Template(SceneContentCard.TEMPLATE_ID, slots),
            label = sceneContentLabel(ref, face),
            side = PUBLICATION_SIDE * (SceneContentCard.WIDTH / SceneContentCard.DESIGN_SIDE).toFloat(),
            enabled = SceneContentReach.mayOpen(face),
        ) {
            Box(Modifier.clearAndSetSemantics { }) {
                SceneTemplateArtwork(SceneContentCard.TEMPLATE_ID, slots, side = PUBLICATION_SIDE, face = face)
            }
        }
    }
}

/** Le champ d'une adresse : clavier d'adresse, ni majuscule ni correction, et ce qui la refuse dit dessous. */
@Composable
private fun StickerAddressField(typed: String, onChange: (String) -> Unit, prompt: String, refusal: String?) {
    val label = stringResource(R.string.sticker_link_field_a11y)
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm)) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(MeeshyRadius.pill))
                .background(MeeshyTheme.tokens.inputBackground)
                .heightIn(min = 48.dp)
                .padding(horizontal = MeeshySpacing.md),
            contentAlignment = Alignment.CenterStart,
        ) {
            BasicTextField(
                value = typed,
                onValueChange = { onChange(it.take(SceneLink.MAX_LENGTH)) },
                singleLine = true,
                textStyle = TextStyle(color = MeeshyTheme.tokens.textPrimary, fontSize = 15.sp),
                cursorBrush = SolidColor(MeeshyPalette.Indigo500),
                keyboardOptions = KeyboardOptions(
                    capitalization = KeyboardCapitalization.None,
                    autoCorrectEnabled = false,
                    keyboardType = KeyboardType.Uri,
                    imeAction = ImeAction.Done,
                ),
                modifier = Modifier.fillMaxWidth().semantics { contentDescription = label },
                decorationBox = { inner ->
                    if (typed.isEmpty()) Text(prompt, color = MeeshyTheme.tokens.textMuted, fontSize = 15.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    inner()
                },
            )
        }
        if (refusal != null && typed.isNotBlank()) {
            Text(
                text = refusal,
                color = MeeshyTheme.tokens.textSecondary,
                fontSize = 12.sp,
                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
            )
        }
    }
}

internal fun LazyGridScope.fullRow(key: String, content: @Composable () -> Unit) {
    item(key = key, span = { GridItemSpan(maxLineSpan) }, contentType = key) { content() }
}

/** Mesuré à sa taille propre, réduit s'il dépasse la case : un hôte de cinquante lettres reste entier dans sa vignette. */
private fun Modifier.shrunkToFit(): Modifier = layout { measurable, constraints ->
    val placeable = measurable.measure(Constraints())
    val factor = minOf(
        1f,
        constraints.maxWidth / placeable.width.coerceAtLeast(1).toFloat(),
        constraints.maxHeight / placeable.height.coerceAtLeast(1).toFloat(),
    )
    val width = (placeable.width * factor).roundToInt()
    val height = (placeable.height * factor).roundToInt()
    layout(width, height) {
        placeable.placeWithLayer((width - placeable.width) / 2, (height - placeable.height) / 2) {
            scaleX = factor
            scaleY = factor
        }
    }
}

private const val TYPING_SETTLES_MILLIS = 300L
private const val LINK_FORM_SPAN = 2
private val LINK_FORM_SIDE = 13.dp
private val PUBLICATION_SIDE = 48.dp
