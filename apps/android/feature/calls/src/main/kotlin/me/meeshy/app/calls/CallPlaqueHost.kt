package me.meeshy.app.calls

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.ContentTransform
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.delay
import me.meeshy.feature.calls.R
import me.meeshy.sdk.model.call.CallChromeStow
import me.meeshy.sdk.model.call.CallPlaque
import me.meeshy.sdk.model.call.CallPlaqueKind
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing

/**
 * #24220 — LA PLAQUE de l'appel (miroir de iOS `CallPlaqueRow`) : ce que l'appel dit ou demande, à UN seul endroit —
 * la barre du bas, juste au-dessus de la pilule —, une plaque à la fois, la suivante de la file ([CallToastBus.plaques])
 * prenant la place quand la première part. Une annonce se ferme seule au bout de [CallPlaque.ANNOUNCEMENT_MILLIS] (ou par ✕) ; une
 * demande offre ses deux réponses et attend ; une attente n'offre qu'« Annuler », sur la ligne de ses mots.
 *
 * Accessibilité : le conteneur est une région vivante — polie pour ce que l'appel annonce, assertive pour l'échec de mon
 * geste — donc TalkBack lit la plaque quand elle paraît, sans prendre le focus. La couleur ne porte jamais le sens seule :
 * les mots le disent. Toutes les cibles tiennent 48 dp.
 *
 * Loi 17.10 : elle monte du bord bas et y redescend ; sous « Réduire les animations » ([rememberCallReduceMotion]) elle
 * ne fait que fondre, court ([CallChromeStow.fadeMillis]) — aucun déplacement.
 */
@Composable
internal fun CallPlaqueHost(
    bus: CallToastBus,
    modifier: Modifier = Modifier,
) {
    val queue by bus.plaques.collectAsStateWithLifecycle()
    val plaque = queue.current
    val reduceMotion = rememberCallReduceMotion()
    val millis = CallChromeStow.fadeMillis(reduceMotion)
    val slides = CallChromeStow.leavesByItsEdge(isVisible = false, reduceMotion = reduceMotion)

    LaunchedEffect(plaque) {
        val shown = plaque ?: return@LaunchedEffect
        val after = shown.autoDismissAfterMillis ?: return@LaunchedEffect
        delay(after)
        bus.dismiss(shown.id)
    }

    AnimatedContent(
        targetState = plaque,
        modifier = modifier
            .padding(horizontal = MeeshySpacing.lg)
            .semantics { liveRegion = if (plaque?.urgent == true) LiveRegionMode.Assertive else LiveRegionMode.Polite },
        transitionSpec = { plaqueSwap(millis, slides) },
        contentKey = { it?.id },
        label = "callPlaque",
    ) { shown ->
        shown?.let { CallPlaqueRow(it, bus) }
    }
}

private fun plaqueSwap(millis: Int, slides: Boolean): ContentTransform {
    val enter = fadeIn(tween(millis)) + if (slides) slideInVertically(tween(millis)) { it } else EnterTransition.None
    val exit = fadeOut(tween(millis)) + if (slides) slideOutVertically(tween(millis)) { it } else ExitTransition.None
    return enter togetherWith exit
}

@Composable
private fun CallPlaqueRow(plaque: CallPlaque, bus: CallToastBus) {
    val tappable = plaque.kind == CallPlaqueKind.Announcement && bus.isTappable(plaque.id)
    CallGlassPlate(shape = RoundedCornerShape(MeeshyRadius.xl)) {
        CallToneScrim()
        Column(
            horizontalAlignment = Alignment.End,
            modifier = Modifier
                .padding(start = MeeshySpacing.lg, end = MeeshySpacing.sm, top = MeeshySpacing.xs, bottom = MeeshySpacing.xs)
                .then(if (tappable) Modifier.clickable(role = Role.Button) { bus.activate(plaque.id) } else Modifier),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm)) {
                Text(
                    text = plaque.text,
                    style = MaterialTheme.typography.labelLarge,
                    fontWeight = FontWeight.Medium,
                    color = CallPalette.Ink,
                    maxLines = 3,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f).padding(vertical = MeeshySpacing.sm),
                )
                when (val kind = plaque.kind) {
                    is CallPlaqueKind.Waiting -> CallPlaqueChip(kind.cancel) { bus.answer(plaque.id, accepted = false) }
                    CallPlaqueKind.Announcement -> CallPlaqueClose { bus.dismiss(plaque.id) }
                    is CallPlaqueKind.Request -> Unit
                }
            }
            (plaque.kind as? CallPlaqueKind.Request)?.let { request ->
                Row(horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm)) {
                    CallPlaqueChip(request.decline) { bus.answer(plaque.id, accepted = false) }
                    CallPlaqueChip(request.accept, emphasised = true) { bus.answer(plaque.id, accepted = true) }
                }
            }
        }
    }
}

@Composable
private fun CallPlaqueChip(title: String, emphasised: Boolean = false, onClick: () -> Unit) {
    Text(
        text = title,
        style = MaterialTheme.typography.labelMedium,
        fontWeight = if (emphasised) FontWeight.Bold else FontWeight.SemiBold,
        color = CallPalette.Ink,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
        modifier = Modifier
            .minimumInteractiveComponentSize()
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = MeeshySpacing.md, vertical = MeeshySpacing.xs),
    )
}

@Composable
private fun CallPlaqueClose(onClick: () -> Unit) {
    Icon(
        imageVector = MeeshyIcons.Close,
        contentDescription = stringResource(R.string.call_action_close),
        tint = CallPalette.InkSecondary,
        modifier = Modifier
            .minimumInteractiveComponentSize()
            .clickable(role = Role.Button, onClick = onClick)
            .padding(MeeshySpacing.sm),
    )
}
