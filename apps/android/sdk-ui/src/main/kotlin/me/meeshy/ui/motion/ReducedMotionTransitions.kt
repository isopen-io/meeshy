package me.meeshy.ui.motion

import androidx.compose.animation.ContentTransform
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.FiniteAnimationSpec
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.togetherWith
import androidx.compose.ui.graphics.TransformOrigin
import me.meeshy.sdk.model.accessibility.MotionSpecs
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.theme.MeeshyMotionRecipe
import me.meeshy.ui.theme.MeeshyMotionToken

/** Le fondu court (iOS `MeeshyMotion.reducedFade`, 150 ms) qui remplace glissement, depliage et echelle sous reduction. */
public fun meeshyReducedFadeIn(): EnterTransition = fadeIn(tween(MotionSpecs.REDUCED_FADE_MILLIS))

/** Sortie symetrique de [meeshyReducedFadeIn]. */
public fun meeshyReducedFadeOut(): ExitTransition = fadeOut(tween(MotionSpecs.REDUCED_FADE_MILLIS))

/** L'entree [full] de l'appelant, ou le fondu court sous reduction : aucun deplacement quand on reduit les animations. */
public fun meeshyEnter(reduce: Boolean, full: EnterTransition): EnterTransition =
    if (reduce) meeshyReducedFadeIn() else full

/** La sortie [full] de l'appelant, ou le fondu court sous reduction. */
public fun meeshyExit(reduce: Boolean, full: ExitTransition): ExitTransition =
    if (reduce) meeshyReducedFadeOut() else full

/** La permutation d'un `AnimatedContent` : [full], ou un fondu enchaine court sous reduction. */
public fun meeshyContentTransform(reduce: Boolean, full: ContentTransform): ContentTransform =
    if (reduce) meeshyReducedFadeIn() togetherWith meeshyReducedFadeOut() else full

/** La spec [full] (ressort, tween), remplacee par `snap()` sous reduction : l'etat final est immediat. */
public fun <T> meeshySpec(reduce: Boolean, full: FiniteAnimationSpec<T>): FiniteAnimationSpec<T> =
    if (reduce) snap() else full

/** L'echelle de depart du rebond (iOS `AnyTransition.meeshyPopDefaultScale`). */
public const val MEESHY_POP_SCALE: Float = 0.86f

/** Le ressort d'un jeton de la table, en spec finie : la conversion iOS -> Compose, jamais un litteral. */
private fun popSpring(token: MeeshyMotionToken) = MeeshyMotionRecipe.resolve(token, reduce = false).let { values ->
    MeeshyMotion.springFor<Float>(requireNotNull(values.response), requireNotNull(values.damping))
}

/**
 * LE REBOND D'APPARITION (iOS `meeshyPopTransition`) : le composant grandit depuis [initialScale] en depassant sa taille,
 * sur le ressort `morph` (amorti a 0,7), et fond en meme temps. Sous reduction, le fondu court.
 */
public fun meeshyPopIn(
    reduce: Boolean,
    initialScale: Float = MEESHY_POP_SCALE,
    transformOrigin: TransformOrigin = TransformOrigin.Center,
): EnterTransition = meeshyEnter(
    reduce,
    scaleIn(popSpring(MeeshyMotionToken.Morph), initialScale, transformOrigin) + fadeIn(popSpring(MeeshyMotionToken.Rise)),
)

/** La disparition symetrique de [meeshyPopIn] : le composant se retracte sur le ressort `rise`, plus sec, et fond. */
public fun meeshyPopOut(
    reduce: Boolean,
    targetScale: Float = MEESHY_POP_SCALE,
    transformOrigin: TransformOrigin = TransformOrigin.Center,
): ExitTransition = meeshyExit(
    reduce,
    scaleOut(popSpring(MeeshyMotionToken.Rise), targetScale, transformOrigin) + fadeOut(popSpring(MeeshyMotionToken.Rise)),
)
