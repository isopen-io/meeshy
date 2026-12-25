package me.meeshy.app.chat.appearance

import androidx.compose.animation.Crossfade
import androidx.compose.animation.ExperimentalAnimationApi
import androidx.compose.animation.core.tween
import androidx.compose.animation.core.updateTransition
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import me.meeshy.sdk.mediahub.BackgroundPhotoSource
import me.meeshy.sdk.model.appearance.AppearanceCatalog
import me.meeshy.sdk.model.appearance.AppearanceDesign
import me.meeshy.sdk.model.appearance.ConversationAppearance
import me.meeshy.sdk.model.appearance.ConversationBackground
import me.meeshy.sdk.model.appearance.ConversationBackgroundResolution
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.appearance.AppearanceDesignView
import me.meeshy.ui.appearance.rememberPowerSaver
import me.meeshy.ui.component.lottie.PackLottieLayer
import me.meeshy.ui.component.chrome.ConversationAnimatedBackground
import me.meeshy.ui.theme.MeeshyTheme
import me.meeshy.ui.theme.hexColor

/**
 * Ce que le fil lit du choix personnel du lecteur : l'accent EFFECTIF (le personnel s'il est choisi, sinon l'accent
 * calculé de la conversation) et le fond à peindre. Immuable pour la composition ; un nouveau choix en crée un neuf.
 *
 * Sans choix, le fond est celui posé pour tous ([shared], #26356). Sans lui, ou quand le fond élu ne se peint pas, c'est
 * le fond signature du TYPE de la conversation ([conversationType], #24350, miroir de `backdropViewOf` web) ; [signature]
 * (le fond Signature animé d'avant) ne se peint que si ce dessin manque.
 */
@Stable
internal class ConversationAppearanceHost(
    val accentHex: String?,
    val appearance: ConversationAppearance,
    val catalog: AppearanceCatalog?,
    val photoSource: (String) -> BackgroundPhotoSource,
    val photoHeaders: (BackgroundPhotoSource) -> Map<String, String>,
    val isDark: Boolean,
    val signature: SignatureBackground? = null,
    /** `null` tant que la conversation n'est pas lue : rien ne se devine, Signature reste. */
    val conversationType: String? = null,
    val shared: ConversationBackground? = null,
    /** D'où vient le film d'un fond vidéo ; `null` (l'aperçu des réglages) : seule son image fixe se montre. */
    val films: BackgroundFilms? = null,
) {
    /** Le fond signature du type de la conversation, s'il est connu et que le catalogue le porte. */
    val typeSignature: AppearanceDesign? by lazy(LazyThreadSafetyMode.NONE) {
        conversationType?.let { type -> catalog?.conversationDefaultWallpaper(type) }
    }

    val resolution: ConversationBackgroundResolution by lazy(LazyThreadSafetyMode.NONE) {
        catalog?.let { ConversationBackgroundResolution.resolve(appearance, isDark, it, typeSignature, shared) } ?: ConversationBackgroundResolution.Signature
    }

    /** Ce qui se peint à la place d'un choix qui ne se peint plus (fichier disparu) : le fond du type, sinon Signature. */
    val fallbackResolution: ConversationBackgroundResolution
        get() = ConversationBackgroundResolution.signatureOf(typeSignature)

    /** L'accent PERSONNEL choisi (jamais le calculé) : il colore la bulle envoyée ; `null` = indigo de marque. */
    val personalAccentHex: String?
        get() = catalog?.let { ConversationBackgroundResolution.personalAccentHex(appearance, isDark, it) }

    fun withSignature(signature: SignatureBackground?): ConversationAppearanceHost =
        ConversationAppearanceHost(accentHex, appearance, catalog, photoSource, photoHeaders, isDark, signature, conversationType, shared, films)

    companion object {
        val NONE = ConversationAppearanceHost(null, ConversationAppearance.DEFAULT, null, { BackgroundPhotoSource(null, "") }, { emptyMap() }, false)
    }
}

/** Suit le fond et l'accent de la conversation ouverte : le choix du lecteur, sinon le fond posé pour tous. */
@Composable
internal fun rememberConversationAppearance(
    conversationId: String,
    computedAccentHex: String?,
    viewModel: ConversationAppearanceViewModel = hiltViewModel(),
    films: ConversationBackgroundFilmViewModel = hiltViewModel(),
): ConversationAppearanceHost {
    val ui by viewModel.state.collectAsStateWithLifecycle()
    LaunchedEffect(conversationId) { if (conversationId.isNotBlank()) viewModel.start(conversationId) }
    val isDark = MeeshyTheme.isDark
    return remember(ui.appearance, ui.shared, ui.catalog, ui.conversationType, computedAccentHex, isDark) {
        val accent = if (computedAccentHex == null) null else {
            ui.catalog?.let { ConversationBackgroundResolution.effectiveAccentHex(ui.appearance, computedAccentHex, isDark, it) } ?: computedAccentHex
        }
        ConversationAppearanceHost(
            accent, ui.appearance, ui.catalog, viewModel::photoSource, viewModel::photoHeaders, isDark,
            conversationType = ui.conversationType,
            shared = ui.shared,
            films = films,
        )
    }
}

/**
 * Le fond posé sous le fil : le choix du lecteur, sinon celui de tous, sinon le fond signature du type ; Signature sans
 * dessin ne peint rien (le fond de marque est dessous). Un changement fond en 180 ms, un voile ou un flou réglé ailleurs
 * s'applique sur place. [drift] (#24363) : la distance défilée par le fil, que suit une tuile droite — `null` la garde fixe.
 */
@OptIn(ExperimentalAnimationApi::class)
@Composable
internal fun ConversationBackgroundLayer(host: ConversationAppearanceHost, drift: ThreadBackdropDrift? = null) {
    val shown = host.resolution
    if (shown == ConversationBackgroundResolution.Signature && host.signature == null) return
    updateTransition(shown, label = "conversation-background").Crossfade(
        animationSpec = tween(180),
        contentKey = { it.contentKey },
    ) { resolution -> ConversationBackgroundPaint(resolution, host, drift) }
}

/**
 * Peint UNE résolution de fond, sans fondu : le fil la pose sous son fondu, l'aperçu de la feuille Apparence la
 * repeint à chaque pas du voile et du flou (#24154) — un fondu par pas de curseur ferait clignoter l'aperçu.
 */
@Composable
internal fun ConversationBackgroundPaint(
    resolution: ConversationBackgroundResolution,
    host: ConversationAppearanceHost,
    drift: ThreadBackdropDrift? = null,
) {
    val base = Modifier.fillMaxSize().clearAndSetSemantics { }
    when (resolution) {
        ConversationBackgroundResolution.Signature -> host.signature?.let { ConversationAnimatedBackground(it.plan, hexColor(it.accentHex), hexColor(it.secondaryHex)) }
        // Dessin et couche se taisent chacun pour TalkBack : la boîte ne recouvre pas leur sémantique (#13952).
        is ConversationBackgroundResolution.Designed -> Box(Modifier.fillMaxSize().clipToBounds()) {
            // « Réduire les animations » : la tuile reste fixe, comme sur le web (`prefers-reduced-motion`).
            val reduceMotion = LocalReduceMotion.current
            val follows = drift?.takeUnless { reduceMotion }
            val scrolled = remember(follows) { follows?.let { tracked -> { tracked.distancePx } } }
            AppearanceDesignView(resolution.design, host.isDark, host.accentHex ?: "#6366F1", Modifier.fillMaxSize(), scrolled)
            PackLottieLayer(
                resolution.design.lottie,
                Modifier.fillMaxSize(),
                animates = ConversationBackgroundResolution.animatesLottieLayer(host.appearance, lowPower = rememberPowerSaver()) && !LocalReduceMotion.current,
                contentScale = ContentScale.Crop,
            )
        }
        is ConversationBackgroundResolution.Solid -> Box(base.background(me.meeshy.ui.theme.hexColor(resolution.hex)))
        is ConversationBackgroundResolution.Photo -> ConversationPhotoLayer(resolution, host, base, drift)
        is ConversationBackgroundResolution.Video -> ConversationVideoLayer(resolution, host, base, drift)
    }
}
