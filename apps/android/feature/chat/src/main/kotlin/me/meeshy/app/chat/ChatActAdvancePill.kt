package me.meeshy.app.chat

import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.game.GameActAdvance
import me.meeshy.sdk.model.game.MissionDifficulty
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.chrome.MeeshyGlassSurface
import me.meeshy.ui.motion.MeeshyAnimatedVisibility
import me.meeshy.ui.motion.meeshyPopIn
import me.meeshy.ui.motion.meeshyPopOut
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/**
 * La pastille effacée pendant le geste qui fait défiler le fil : [advance] et [hidden] ne sont lus qu'ici, l'écran de la
 * conversation ne recompose pas au début ni à la fin de chaque geste (#21924).
 */
@Composable
internal fun ChatActAdvancePill(advance: () -> GameActAdvance?, hidden: () -> Boolean, modifier: Modifier = Modifier) {
    ChatActAdvancePill(advance = advance().takeUnless { hidden() }, modifier = modifier)
}

/**
 * La pastille « Acte II · 3 sur 5 » (#17367, tranche Android #19717), posée sous la bande de l'en-tête de la
 * conversation — miroir d'iOS `ConversationActAdvancePill` et du web `ActAdvancePill`. Capsule de verre neutre du kit, jamais
 * sur la zone de saisie ni à la couleur d'accent, sans toucher. TalkBack la lit une fois à son arrivée (région vivante
 * polie : le focus reste sur la saisie). Elle arrive au rebond franc Meeshy ; réduire les animations : le fondu court.
 */
@Composable
internal fun ChatActAdvancePill(advance: GameActAdvance?, modifier: Modifier = Modifier) {
    // La dernière valeur reste peinte pendant la sortie ; « Réduire les animations » prend le fondu court du kit.
    val reduce = LocalReduceMotion.current
    MeeshyAnimatedVisibility(
        value = advance,
        modifier = modifier,
        enter = meeshyPopIn(reduce, initialScale = ACT_ADVANCE_SCALE),
        exit = meeshyPopOut(reduce, targetScale = ACT_ADVANCE_SCALE),
        label = "chatActAdvance",
    ) { shown ->
        MeeshyGlassSurface(shape = RoundedCornerShape(percent = 50)) {
            Text(
                text = actAdvanceLabel(shown),
                style = MaterialTheme.typography.labelMedium,
                fontWeight = FontWeight.SemiBold,
                color = MeeshyTheme.tokens.textPrimary,
                modifier = Modifier
                    .testTag("chat.act.advance")
                    .semantics { liveRegion = LiveRegionMode.Polite }
                    .padding(horizontal = MeeshySpacing.md, vertical = MeeshySpacing.xs + 2.dp),
            )
        }
    }
}

/** iOS `ConversationActAdvancePill` : `.scale(scale: 0.9)`, ici au rebond franc d'une arrivée qui célèbre. */
private const val ACT_ADVANCE_SCALE = 0.9f

@Composable
internal fun actAdvanceLabel(advance: GameActAdvance): String =
    stringResource(R.string.chat_act_advance, stringResource(advance.difficulty.actName()), advance.progress, advance.target)

private fun MissionDifficulty.actName(): Int = when (this) {
    MissionDifficulty.Easy -> R.string.chat_act_advance_easy
    MissionDifficulty.Medium -> R.string.chat_act_advance_medium
    MissionDifficulty.Hard -> R.string.chat_act_advance_hard
    MissionDifficulty.Gold -> R.string.chat_act_advance_gold
}
