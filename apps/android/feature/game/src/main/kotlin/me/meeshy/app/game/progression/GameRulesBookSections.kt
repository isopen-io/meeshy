package me.meeshy.app.game.progression

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInParent
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import me.meeshy.feature.game.R
import me.meeshy.sdk.model.game.GameNumberFormat
import me.meeshy.sdk.model.game.rules.GameRulesBook
import me.meeshy.sdk.model.game.rules.GameRulesFocus
import me.meeshy.sdk.model.game.rules.GameRulesLanding
import me.meeshy.sdk.model.game.rules.GlossaryKey
import me.meeshy.sdk.model.game.rules.GuideFilms
import me.meeshy.sdk.model.game.rules.GuideSpeaker
import me.meeshy.sdk.model.game.rules.OnboardingStep
import me.meeshy.sdk.model.game.rules.OnboardingStepKey
import me.meeshy.ui.component.MeeshyInfoNote
import me.meeshy.ui.component.MeeshyInfoNoted
import me.meeshy.ui.component.game.MeeFigure
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/** Mee salue, Meo fait signe, et la phrase entre eux dit ce que le carnet contient (iOS `GameRulesPage.intro`). */
@Composable
internal fun RulesIntro(modifier: Modifier = Modifier) {
    Row(modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm), verticalAlignment = Alignment.Bottom) {
        MeeFigure(filmId = INTRO_MEE_FILM, side = INTRO_SIDE, modifier = Modifier.clearAndSetSemantics {})
        Text(
            stringResource(R.string.game_rules_intro),
            Modifier.weight(1f),
            style = MaterialTheme.typography.bodyLarge,
            fontWeight = FontWeight.Medium,
            color = MeeshyTheme.tokens.textPrimary,
        )
        MeeFigure(filmId = INTRO_MEO_FILM, side = INTRO_SIDE, mirrored = true, modifier = Modifier.clearAndSetSemantics {})
    }
}

/** « Les règles en une page » (iOS `GameRulesPage.rules`) : huit règles numérotées, titre et phrase, lues d'un tenant. */
@Composable
internal fun RulesList(
    modifier: Modifier = Modifier,
    highlighted: Int? = null,
    reduceMotion: Boolean = false,
    onRulePositioned: (Int, Float) -> Unit = { _, _ -> },
    landers: RulesLanders? = null,
) {
    val tokens = MeeshyTheme.tokens
    val locale = LocalConfiguration.current.locales[0]
    var openNote by rememberSaveable { mutableStateOf<String?>(null) }
    val onOpenNoteChange: (String?) -> Unit = { openNote = it }
    Column(modifier.fillMaxWidth().testTag(RULES_RULES_TAG), verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm)) {
        SectionTitle(stringResource(R.string.game_rules_section_rules), Modifier.landingAt(landers, GameRulesLanding.Section(GameRulesSection.Regles)))
        GameRulesBook.ruleIndices.forEach { index ->
            val copy = RulesBookCopy.rule(index)
            val tint by animateFloatAsState(
                targetValue = if (highlighted == index) GameRulesFocus.TINT_ALPHA else 0f,
                animationSpec = if (reduceMotion) snap() else tween(GameRulesFocus.FADE_MILLIS),
                label = "rules.rule.tint",
            )
            Row(
                Modifier
                    .fillMaxWidth()
                    .onGloballyPositioned { onRulePositioned(index, it.positionInParent().y) }
                    .clip(RoundedCornerShape(MeeshyRadius.md))
                    .background(MeeshyPalette.Indigo500.copy(alpha = tint))
                    .padding(MeeshySpacing.xs)
                    .testTag(rulesRuleTag(index)),
                horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
                verticalAlignment = Alignment.Top,
            ) {
                Box(
                    Modifier.size(32.dp).clip(CircleShape).background(MeeshyPalette.Indigo500.copy(alpha = 0.16f)).clearAndSetSemantics {},
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        GameNumberFormat.formatCount(index, locale),
                        style = MaterialTheme.typography.bodyLarge,
                        fontWeight = FontWeight.Bold,
                        color = MeeshyPalette.Indigo500,
                    )
                }
                val info = copy.info?.let { MeeshyInfoNote(question = stringResource(it.question), text = stringResource(it.detail)) }
                MeeshyInfoNoted(
                    note = info,
                    openNoteId = openNote,
                    onOpenNoteIdChange = onOpenNoteChange,
                    modifier = Modifier.weight(1f),
                    tint = tokens.textMuted,
                ) {
                    Column(
                        Modifier.landingAt(landers, GameRulesLanding.Rule(index)).semantics(mergeDescendants = true) {},
                        verticalArrangement = Arrangement.spacedBy(2.dp),
                    ) {
                        Text(stringResource(copy.title), style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Bold, color = tokens.textPrimary)
                        Text(stringResource(copy.body), style = MaterialTheme.typography.bodyMedium, color = tokens.textMuted)
                    }
                }
            }
        }
    }
}

/**
 * « Chaque concept, en clair » (iOS `GameRulesGlossarySection`) : chaque concept de Progression et ce qui le complète,
 * un par un — ce que c'est, à quoi ça sert, comment ça se gagne. Aucune entrée ne porte de geste. L'entrée visée par
 * une ouverture à un concept ([highlighted]) se teinte un instant, comme une règle visée ; sans animation sous
 * « Réduire les animations ».
 */
@Composable
internal fun RulesGlossary(
    modifier: Modifier = Modifier,
    highlighted: GlossaryKey? = null,
    reduceMotion: Boolean = false,
    onEntryPositioned: (GlossaryKey, Float) -> Unit = { _, _ -> },
    landers: RulesLanders? = null,
) {
    val tokens = MeeshyTheme.tokens
    Column(modifier.fillMaxWidth().testTag(RULES_CONCEPTS_TAG), verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm)) {
        SectionTitle(stringResource(R.string.game_rules_section_concepts), Modifier.landingAt(landers, GameRulesLanding.Section(GameRulesSection.Concepts)))
        GameRulesBook.glossary.forEach { key ->
            val tint by animateFloatAsState(
                targetValue = if (highlighted == key) GameRulesFocus.TINT_ALPHA else 0f,
                animationSpec = if (reduceMotion) snap() else tween(GameRulesFocus.FADE_MILLIS),
                label = "rules.concept.tint",
            )
            Column(
                Modifier
                    .fillMaxWidth()
                    .onGloballyPositioned { onEntryPositioned(key, it.positionInParent().y) }
                    .clip(RoundedCornerShape(MeeshyRadius.md))
                    .background(tokens.backgroundSecondary)
                    .background(MeeshyPalette.Indigo500.copy(alpha = tint))
                    .padding(MeeshySpacing.md)
                    .landingAt(landers, GameRulesLanding.Concept(key))
                    .semantics(mergeDescendants = true) {}
                    .testTag(rulesConceptTag(key)),
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                Text(stringResource(RulesBookCopy.name(key)), style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Bold, color = tokens.textPrimary)
                Text(stringResource(RulesBookCopy.body(key)), style = MaterialTheme.typography.bodyMedium, color = tokens.textMuted)
            }
        }
    }
}

/** « Les sept étapes » (iOS `GameRulesPage.steps`) : les cartes de l'intégration en entier, avec qui les dit. */
@Composable
internal fun RulesSteps(modifier: Modifier = Modifier, landers: RulesLanders? = null) {
    val locale = LocalConfiguration.current.locales[0]
    val total = GameNumberFormat.formatCount(GameRulesBook.onboardingSteps.size, locale)
    Column(modifier.fillMaxWidth().testTag(RULES_STEPS_TAG), verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm)) {
        SectionTitle(stringResource(R.string.game_rules_section_steps), Modifier.landingAt(landers, GameRulesLanding.Section(GameRulesSection.Etapes)))
        GameRulesBook.onboardingSteps.forEach { step ->
            RulesStepCard(step, stringResource(R.string.game_guide_step_of, GameNumberFormat.formatCount(step.index, locale), total))
        }
    }
}

@Composable
private fun RulesStepCard(step: OnboardingStep, position: String) {
    val tokens = MeeshyTheme.tokens
    val copy = RulesBookCopy.step(step.key)
    Row(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(MeeshyRadius.md))
            .background(tokens.backgroundSecondary)
            .padding(MeeshySpacing.md)
            .semantics(mergeDescendants = true) {}
            .testTag(rulesStepTag(step.key)),
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
        verticalAlignment = Alignment.Top,
    ) {
        StepFigures(step)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(position.uppercase(LocalConfiguration.current.locales[0]), style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.SemiBold, color = tokens.textMuted)
            Text(stringResource(copy.what), style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Bold, color = tokens.textPrimary)
            Text(stringResource(copy.means), style = MaterialTheme.typography.bodyMedium, color = tokens.textPrimary)
        }
    }
}

/** Les colibris d'une étape, fixes : un seul en grand, le duo en plus petit et serré (iOS `stepFigures`). */
@Composable
private fun StepFigures(step: OnboardingStep) {
    val films = GuideFilms.of(step.speaker, step.mood)
    val side = if (step.speaker == GuideSpeaker.Duo) 40.dp else 52.dp
    Row(Modifier.clearAndSetSemantics {}) {
        films.mee?.let { MeeFigure(filmId = it, side = side, animates = false) }
        films.meo?.let {
            val overlap = if (films.mee != null) Modifier.offset(x = (-6).dp) else Modifier
            MeeFigure(filmId = it, side = side, modifier = overlap, animates = false, mirrored = true)
        }
    }
}

@Composable
private fun SectionTitle(text: String, modifier: Modifier = Modifier) {
    Text(
        text,
        modifier.semantics { heading() },
        style = MaterialTheme.typography.titleLarge,
        fontWeight = FontWeight.Bold,
        color = MeeshyTheme.tokens.textPrimary,
    )
}

private const val INTRO_MEE_FILM = "mee-bonjour"
private const val INTRO_MEO_FILM = "meo-salut"
private val INTRO_SIDE = 84.dp

internal const val RULES_RULES_TAG = "game.rules.section.rules"
internal const val RULES_CONCEPTS_TAG = "game.rules.section.concepts"
internal const val RULES_STEPS_TAG = "game.rules.section.steps"

internal fun rulesRuleTag(index: Int): String = "game.rules.rule.$index"

internal fun rulesConceptTag(key: GlossaryKey): String = "game.rules.concept.${key.wire}"

internal fun rulesStepTag(key: OnboardingStepKey): String = "game.rules.step.${key.wire}"
