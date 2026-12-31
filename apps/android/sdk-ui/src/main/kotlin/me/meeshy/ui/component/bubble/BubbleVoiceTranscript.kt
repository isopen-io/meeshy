package me.meeshy.ui.component.bubble

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.unit.dp
import me.meeshy.sdk.model.AudioPlayerChrome
import me.meeshy.sdk.model.AudioPlayerChromePlan
import me.meeshy.sdk.model.AudioTranscriptionBlock
import me.meeshy.sdk.model.AudioTranscriptionReveal
import me.meeshy.sdk.model.MessageTranscriptionSegment
import me.meeshy.sdk.model.VoiceTranscriptLaw
import me.meeshy.sdk.translation.TranslationAction
import me.meeshy.ui.R
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.MeeshySkeletonBox
import me.meeshy.ui.component.audio.AudioTranscriptFoot
import me.meeshy.ui.component.audio.AudioTranscriptionSlot
import me.meeshy.ui.component.audio.AudioTranscriptionText
import me.meeshy.ui.component.audio.TranscriptUnfolding
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.motion.meeshyContentTransform
import me.meeshy.ui.motion.meeshyPopIn
import me.meeshy.ui.motion.meeshyPopOut
import me.meeshy.ui.theme.MeeshySpacing

/**
 * Les langues qu'un vocal offre en drapeaux (#26780). Aucune là où l'hôte ne sait pas en changer, sur un vocal protégé, ni
 * sur une note talkie, qui ne se lit pas.
 */
internal fun BubbleAudio.offeredLanguages(isChoiceOffered: Boolean): List<String> =
    if (!isChoiceOffered || isProtected || !presentation.showsTranscription) {
        emptyList()
    } else {
        VoiceTranscriptLaw.languages(originalLanguage, translatedLanguages)
    }

/** Un drapeau de ce lecteur fait déjà le geste de traduction du message (#26779). */
internal fun BubbleAudio.offers(translation: TranslationAction): Boolean =
    VoiceTranscriptLaw.flagsOffer(translation, heard = playedLanguage, offered = offeredLanguages(isChoiceOffered = true))

/** Ce que le lecteur prête à sa transcription : sa posture et ses encres. */
internal class VoiceTranscriptLook(val chrome: AudioPlayerChrome, val ink: Color, val accent: Color)

/**
 * **La transcription sous le lecteur, et son pied** (iOS `AudioPlayerView.transcriptionBlock`) : le squelette, « Transcrire »
 * ou le texte, puis les drapeaux des langues et le dépliant. Les drapeaux restent quand le texte est replié ou masqué
 * derrière « Transcrire ». L'état déplié est celui du VOCAL : changer de langue ou défiler ne replie rien (#26780).
 */
@Composable
internal fun BubbleVoiceTranscript(
    audio: BubbleAudio,
    playback: BubbleAudioPlayback?,
    block: AudioTranscriptionBlock.Kind,
    isRequestInFlight: Boolean,
    languages: List<String>,
    look: VoiceTranscriptLook,
    autoReveal: Boolean,
    callbacks: BubbleCallbacks,
) {
    val haptics = rememberMeeshyHaptics()
    val segments = remember(audio) { audio.karaokeSegments }
    val folded = remember(segments, look.chrome) {
        if (AudioPlayerChromePlan.plan(look.chrome).foldsTranscription) VoiceTranscriptLaw.fold(segments.map { it.text }) else null
    }
    var isRevealed by remember(audio.attachmentId) { mutableStateOf(false) }
    var isUnfolded by rememberSaveable(audio.attachmentId) { mutableStateOf(false) }
    val showsCta = AudioTranscriptionReveal.shouldShowRevealCta(hasTranscription = true, autoReveal = autoReveal, manuallyRevealed = isRevealed)
    val shown = remember(segments, folded, isUnfolded) {
        if (folded == null || !folded.isLong || isUnfolded) segments else VoiceTranscriptLaw.excerpt(segments, folded.shown)
    }
    val isLong = block == AudioTranscriptionBlock.Kind.TRANSCRIPT && !showsCta && folded?.isLong == true
    Column {
        AudioTranscriptionSlot(
            kind = block,
            skeleton = { PendingTranscriptSkeleton(inFlight = isRequestInFlight) },
            request = {
                RevealTranscriptionCta(
                    onColor = look.ink,
                    onReveal = {
                        haptics.light()
                        callbacks.onRequestTranscription?.invoke(audio)
                    },
                )
            },
            transcript = {
                RevealableTranscript(
                    audio = audio,
                    playback = playback,
                    segments = segments,
                    shown = shown,
                    showsCta = showsCta,
                    look = look,
                    onReveal = {
                        haptics.light()
                        isRevealed = true
                    },
                    onSeek = callbacks.onAudioSeek,
                )
            },
        )
        if (languages.isNotEmpty() || isLong) {
            AudioTranscriptFoot(
                languages = languages,
                heardLanguage = audio.playedLanguage,
                unfolding = if (!isLong) null else TranscriptUnfolding(isUnfolded) {
                    haptics.light()
                    isUnfolded = !isUnfolded
                },
                ink = look.ink,
                accent = look.accent,
                onSelect = { code -> callbacks.onShowLanguage?.invoke(code) },
                modifier = Modifier.padding(bottom = MeeshySpacing.xs),
            )
        }
    }
}

/** Le texte, révélé d'office pour ses propres messages, derrière « Transcrire » sinon ; un mot touché y place la lecture. */
@Composable
private fun RevealableTranscript(
    audio: BubbleAudio,
    playback: BubbleAudioPlayback?,
    segments: List<MessageTranscriptionSegment>,
    shown: List<MessageTranscriptionSegment>,
    showsCta: Boolean,
    look: VoiceTranscriptLook,
    onReveal: () -> Unit,
    onSeek: ((BubbleAudio, Double) -> Unit)?,
) {
    val live = playback?.takeIf { it.attachmentId == audio.attachmentId }
    val frame = BubbleAudioKaraoke.frame(segments, live)
    val seek: ((Double) -> Unit)? = if (live == null || onSeek == null) null else ({ seconds -> onSeek(audio, seconds) })
    val reduceMotion = LocalReduceMotion.current
    AnimatedContent(
        targetState = showsCta,
        transitionSpec = { meeshyContentTransform(reduceMotion, meeshyPopIn(reduceMotion) togetherWith meeshyPopOut(reduceMotion)) },
        label = "bubbleVoiceTranscriptReveal",
        modifier = Modifier.padding(bottom = MeeshySpacing.xs),
    ) { cta ->
        if (cta) {
            RevealTranscriptionCta(onColor = look.ink, onReveal = onReveal)
        } else {
            AudioTranscriptionText(
                segments = shown,
                chrome = look.chrome,
                activeIndex = frame.activeIndex,
                ink = look.ink,
                accent = look.accent,
                onSeek = seek,
            ) {
                KaraokeTranscript(segments = shown, frame = frame, onColor = look.ink, onSeek = seek, maxLines = Int.MAX_VALUE)
            }
        }
    }
}

/**
 * Trois lignes qui pulsent à la place de la transcription attendue (iOS `transcriptionBlock`, squelette). Quand une
 * demande tourne ([inFlight]) le lecteur d'écran annonce « Transcription en cours » ; l'attente passive reste muette.
 */
@Composable
private fun PendingTranscriptSkeleton(inFlight: Boolean = false) {
    val label = if (inFlight) stringResource(R.string.media_audio_transcribing) else null
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(bottom = MeeshySpacing.xs)
            .clearAndSetSemantics { label?.let { contentDescription = it } },
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
    ) {
        PENDING_LINE_FRACTIONS.forEach { fraction ->
            MeeshySkeletonBox(modifier = Modifier.fillMaxWidth(fraction).height(PendingLineHeight))
        }
    }
}

private val PENDING_LINE_FRACTIONS = listOf(1f, 0.85f, 0.6f)
private val PendingLineHeight = 10.dp
