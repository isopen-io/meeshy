package me.meeshy.app.game.progression

import androidx.annotation.StringRes
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInParent
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import me.meeshy.app.game.GamePageScaffold
import me.meeshy.app.game.reveal.RevealCopy
import me.meeshy.app.game.reveal.toGameMaterial
import me.meeshy.feature.game.R
import me.meeshy.sdk.model.game.GameNumberFormat
import me.meeshy.sdk.model.game.engagement.BadgeGuideFamilyGroup
import me.meeshy.sdk.model.game.engagement.BadgeGuideResolver
import me.meeshy.sdk.model.game.engagement.GameBadgeTiers
import me.meeshy.sdk.model.game.rules.GameRulesFocus
import me.meeshy.sdk.model.game.rules.GlossaryKey
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.MeeshyInfoNote
import me.meeshy.ui.component.MeeshyInfoNoted
import me.meeshy.ui.component.kit.MeeshyChip
import me.meeshy.ui.component.kit.MeeshyChipRow
import me.meeshy.ui.component.kit.MeeshyChipRowLayout
import me.meeshy.ui.component.kit.MeeshyChipRowMode
import me.meeshy.ui.component.kit.MeeshyChipRowSurface
import me.meeshy.ui.component.game.GameMedalFamily
import me.meeshy.ui.component.game.GameMedalGlyph
import me.meeshy.ui.component.game.GameMedalView
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/**
 * Les sections du carnet des règles, dans l'ordre de la page : celles que le sommaire nomme et qu'une entrée peut viser
 * (iOS `GameRulesSection`, web `RULES_SECTIONS` — mêmes valeurs) ; sans section, il s'ouvre en haut.
 */
enum class GameRulesSection(val wire: String, @StringRes val tocTitle: Int) {
    Regles("regles", R.string.game_rules_toc_regles),
    Concepts("concepts", R.string.game_rules_toc_concepts),
    Badges("badges", R.string.game_rules_toc_badges),
    Atlas("atlas", R.string.game_rules_toc_atlas),
    Etapes("etapes", R.string.game_rules_toc_etapes),
    ;

    companion object {
        fun fromWire(value: String?): GameRulesSection? = entries.firstOrNull { it.wire == value }
    }
}

/**
 * « COMMENT ÇA MARCHE » (iOS `GameRulesPage`) — le carnet des règles : Mee et Meo, les huit règles, chaque concept en
 * clair, les médailles, l'atlas illustré (paliers, Meesh, trésor, blasons, Flammes, ligues, médailles, trophées, raretés),
 * puis les sept étapes de l'intégration. Une page qui EXPLIQUE, sans geste ni lecture réseau :
 * elle s'ouvre instantanément, hors ligne comme en ligne, et ne se tire pas pour rafraîchir. Ouverte à une section
 * ([focused]), elle y défile ; sans section, elle s'ouvre en haut. Ouverte à une règle ([focusedRule]) ou à l'entrée
 * d'un concept du glossaire ([focusedConcept], « Comment ça marche » de sa fiche — iOS `focusedConcept`, #22031),
 * elle la pose sous l'en-tête et la teinte un instant.
 */
@Composable
fun GameRulesScreen(
    onBack: () -> Unit,
    focused: GameRulesSection? = null,
    focusedRule: Int? = null,
    focusedConcept: GlossaryKey? = null,
) {
    val scroll = rememberScrollState()
    val reduceMotion = LocalReduceMotion.current
    val density = LocalDensity.current
    val viewportPx = with(density) { LocalConfiguration.current.screenHeightDp.dp.toPx() }
    var topY by remember { mutableStateOf<Float?>(null) }
    val sectionYs = remember { mutableStateMapOf<GameRulesSection, Float>() }
    val rulesY = sectionYs[GameRulesSection.Regles]
    val ruleYs = remember { mutableStateMapOf<Int, Float>() }
    var highlighted by remember { mutableStateOf<Int?>(null) }
    val conceptsY = sectionYs[GameRulesSection.Concepts]
    val conceptYs = remember { mutableStateMapOf<GlossaryKey, Float>() }
    var highlightedConcept by remember { mutableStateOf<GlossaryKey?>(null) }
    var focusDone by remember { mutableStateOf(false) }
    val anchorPx = viewportPx * GameRulesFocus.ANCHOR
    val scope = rememberCoroutineScope()
    val jump: (GameRulesSection) -> Unit = { section ->
        val top = topY
        val target = sectionYs[section]
        if (top != null && target != null) {
            val offset = (target - top - anchorPx).toInt().coerceAtLeast(0)
            scope.launch { if (reduceMotion) scroll.scrollTo(offset) else scroll.animateScrollTo(offset, tween(GameRulesFocus.SCROLL_MILLIS)) }
        }
    }
    LaunchedEffect(focused, focusedRule, focusedConcept, topY, sectionYs.size, ruleYs.size, conceptYs.size) {
        if (focusDone) return@LaunchedEffect
        val top = topY ?: return@LaunchedEffect
        val target = when {
            focused != null -> sectionYs[focused]
            focusedConcept != null -> conceptsY?.let { list -> conceptYs[focusedConcept]?.let { list + it } }
            focusedRule != null -> rulesY?.let { list -> ruleYs[focusedRule]?.let { list + it } }
            else -> null
        } ?: return@LaunchedEffect
        focusDone = true
        val offset = (target - top - anchorPx).toInt().coerceAtLeast(0)
        if (focused == null && focusedConcept != null) highlightedConcept = focusedConcept
        if (focused == null && focusedConcept == null && focusedRule != null) highlighted = focusedRule
        if (reduceMotion) scroll.scrollTo(offset) else scroll.animateScrollTo(offset, tween(GameRulesFocus.SCROLL_MILLIS))
        if (highlighted != null || highlightedConcept != null) {
            delay(GameRulesFocus.HOLD_MILLIS.toLong())
            highlighted = null
            highlightedConcept = null
        }
    }
    GamePageScaffold(
        title = stringResource(R.string.game_rules_page_title),
        onBack = onBack,
        isRefreshing = false,
        onRefresh = null,
        scroll = scroll,
    ) {
        val placed: (GameRulesSection) -> Modifier = { section ->
            Modifier.padding(top = MeeshySpacing.md).onGloballyPositioned { sectionYs[section] = it.positionInParent().y }
        }
        RulesIntro(Modifier.onGloballyPositioned { topY = it.positionInParent().y })
        RulesTableOfContents(onSelect = jump, modifier = Modifier.padding(top = MeeshySpacing.md))
        RulesList(
            placed(GameRulesSection.Regles),
            highlighted = highlighted,
            reduceMotion = reduceMotion,
            onRulePositioned = { index, y -> ruleYs[index] = y },
        )
        RulesGlossary(
            placed(GameRulesSection.Concepts),
            highlighted = highlightedConcept,
            reduceMotion = reduceMotion,
            onEntryPositioned = { key, y -> conceptYs[key] = y },
        )
        Box(placed(GameRulesSection.Badges)) { RulesBadgesSection() }
        RulesAtlas(placed(GameRulesSection.Atlas))
        RulesSteps(placed(GameRulesSection.Etapes))
    }
}

/**
 * LE SOMMAIRE DU CARNET (iOS `GameRulesTableOfContents`, web `nav data-rules-toc`, #18425) — une entrée par section, dans
 * l'ordre de la page, nommée d'un mot court. Toucher une entrée la pose à l'écran : la rangée ne garde aucune sélection, ce
 * sont des actions.
 */
@Composable
internal fun RulesTableOfContents(onSelect: (GameRulesSection) -> Unit, modifier: Modifier = Modifier) {
    MeeshyChipRow(
        chips = GameRulesSection.entries.map { MeeshyChip(id = it, title = stringResource(it.tocTitle)) },
        selection = emptySet(),
        label = stringResource(R.string.game_rules_toc_label),
        onChange = { _, _ -> },
        modifier = modifier.fillMaxWidth().testTag(RULES_TOC_TAG),
        mode = MeeshyChipRowMode.Actions,
        layout = MeeshyChipRowLayout.Wrap,
        surface = MeeshyChipRowSurface.Theme,
        onAction = onSelect,
    )
}

/**
 * LA SECTION MÉDAILLES DU CARNET (iOS `GameRulesBadgesSection`) : ce qu'est une médaille (UN geste compté), les sept
 * matières et leurs seuils, le ruban dès l'Or, l'empreinte d'une médaille éteinte, et les vingt médailles par famille,
 * chacune avec SON pictogramme et ce qui compte pour elle — tirés de la loi partagée, jamais recopiés.
 */
@Composable
internal fun RulesBadgesSection() {
    val tokens = MeeshyTheme.tokens
    var openRibbon by rememberSaveable { mutableStateOf<String?>(null) }
    Column(Modifier.fillMaxWidth().testTag(RULES_BADGES_TAG), verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm)) {
        Text(
            stringResource(R.string.game_rules_badges_title),
            Modifier.semantics { heading() },
            style = MaterialTheme.typography.titleLarge,
            fontWeight = FontWeight.Bold,
            color = tokens.textPrimary,
        )
        MeeshyInfoNoted(
            note = MeeshyInfoNote(
                question = stringResource(R.string.game_rules_badges_ribbon_question),
                text = stringResource(R.string.game_rules_badges_ribbon),
            ),
            openNoteId = openRibbon,
            onOpenNoteIdChange = { openRibbon = it },
            tint = tokens.textMuted,
        ) {
            Paragraph(stringResource(R.string.game_rules_badges_ladder), muted = false)
        }
        RulesMaterials()
        Paragraph(stringResource(R.string.game_rules_badges_imprint), muted = true)
        Text(
            stringResource(R.string.game_rules_badges_families),
            Modifier.semantics { heading() }.padding(top = MeeshySpacing.xs),
            style = MaterialTheme.typography.bodyLarge,
            fontWeight = FontWeight.Bold,
            color = tokens.textPrimary,
        )
        BadgeGuideResolver.catalog.forEach { group -> RulesFamily(group) }
    }
}

@Composable
private fun Paragraph(text: String, muted: Boolean) {
    Text(text, style = MaterialTheme.typography.bodyMedium, color = if (muted) MeeshyTheme.tokens.textMuted else MeeshyTheme.tokens.textPrimary)
}

/** Les sept matières, du cuivre au prisme : le nom, autant d'étoiles que le rang, le seuil — lus en une phrase. */
@Composable
private fun RulesMaterials() {
    val tokens = MeeshyTheme.tokens
    val locale = LocalConfiguration.current.locales[0]
    val max = GameBadgeTiers.materials.size
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(MeeshyRadius.md)).background(tokens.backgroundSecondary).padding(MeeshySpacing.md),
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
    ) {
        GameBadgeTiers.materials.forEachIndexed { index, entry ->
            val name = stringResource(materialName(entry.key))
            val threshold = GameNumberFormat.formatCount(entry.threshold, locale)
            val spoken = listOf(
                name,
                stringResource(R.string.game_badge_rung_upcoming, threshold),
                stringResource(R.string.game_badge_a11y_stars, GameNumberFormat.formatCount(index + 1, locale), GameNumberFormat.formatCount(max, locale)),
            ).joinToString(", ")
            Row(
                Modifier.fillMaxWidth().clearAndSetSemantics { contentDescription = spoken },
                horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                MaterialSwatch(entry.key, lit = true, size = 20.dp)
                Text(name, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = tokens.textPrimary)
                Spacer(Modifier.weight(1f))
                Text("★".repeat(index + 1), style = MaterialTheme.typography.labelSmall, color = MeeshyPalette.Indigo500, maxLines = 1)
                Text(threshold, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = tokens.textPrimary)
            }
        }
    }
}

@Composable
private fun RulesFamily(group: BadgeGuideFamilyGroup) {
    val tokens = MeeshyTheme.tokens
    val res = LocalContext.current.resources
    Column(verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xs)) {
        FamilyHeading(group.family)
        Column(
            Modifier.fillMaxWidth().clip(RoundedCornerShape(MeeshyRadius.md)).background(tokens.backgroundSecondary).padding(MeeshySpacing.md),
            verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
        ) {
            group.guides.forEach { guide ->
                Row(
                    Modifier.fillMaxWidth().semantics(mergeDescendants = true) {},
                    horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    GameMedalView(
                        family = GameMedalFamily.of(guide.family),
                        glyph = GameMedalGlyph.of(guide.axis),
                        material = guide.rungs.first().material.toGameMaterial(),
                        progress = 0.0,
                        surface = tokens.backgroundSecondary,
                        muted = tokens.textMuted,
                        modifier = Modifier.width(36.dp),
                    )
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(RevealCopy.axisTitle(res, guide.axis), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = tokens.textPrimary)
                        Text(stringResource(axisCounts(guide.axis)), style = MaterialTheme.typography.bodySmall, color = tokens.textMuted)
                    }
                }
            }
        }
    }
}

internal const val RULES_BADGES_TAG = "game.rules.badges"
internal const val RULES_TOC_TAG = "game.rules.toc"
