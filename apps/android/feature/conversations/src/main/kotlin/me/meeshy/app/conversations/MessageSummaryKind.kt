package me.meeshy.app.conversations

import me.meeshy.sdk.model.LastMessageSummaryKind
import me.meeshy.sdk.model.media.MediaKindLabel
import me.meeshy.sdk.model.media.MediaKindStrings
import me.meeshy.sdk.model.preview.PreviewEffect

/**
 * Classifies how the row should summarize a conversation's last message —
 * Android port of iOS `LastMessageSummaryKind` (SSOT:
 * `packages/MeeshySDK/Sources/MeeshySDK/Models/LastMessageSummaryKind.swift`).
 *
 * Priority order — first match wins — mirrors iOS exactly:
 *   1. `expiresAt <= now`   → [EXPIRED] (the content is gone; every other flag
 *                             loses to it).
 *   1 bis. `isEncrypted`     → [ENCRYPTED] (#13110) — Android-only arm: the native app
 *                             opens no end-to-end message yet (#13015), the gateway
 *                             serves no text, and the row says so instead of « no
 *                             message yet ».
 *   2. `isBlurred`           → [HIDDEN] (moderation/blur outranks an active
 *                             ephemeral so blurred content never leaks).
 *   3. `isViewOnce`          → [VIEW_ONCE].
 *   4. `expiresAt` in future → [EPHEMERAL_ACTIVE].
 *   5. otherwise             → [STANDARD].
 *
 * The comparison is inclusive at the boundary (`<=`), matching iOS's
 * `expiresAt <= now`, so a message whose expiry hits precisely at the sampled
 * instant already reads as EXPIRED — one less way a row can flash old content.
 */
typealias MessageSummaryKind = LastMessageSummaryKind

/**
 * A row's summary line: the display [text] plus the classifier [kind] that drives
 * the Compose styling (icon, italic, colour). Typing/draft paths produce
 * `SummaryLine(text, kind = STANDARD)` — those live-activity signals are always
 * accent-styled by the row, not by the kind.
 */
data class SummaryLine(
    val text: String,
    val kind: MessageSummaryKind,
    /** The effect line 2 APPLIES (#16975): veil, frozen finish, one-shot entrance; `null` = none. */
    val effect: PreviewEffect? = null,
    /** The last message id, which keys the one-shot entrance. */
    val messageId: String? = null,
    /** The line shows the translation of a message, never of a protected one (#26432, `isTranslatedPreview`). */
    val isTranslated: Boolean = false,
)

/**
 * Les cinq libellés de média de l'aperçu de liste, tous tirés de la source unique
 * [MediaKindLabel.summary] — aucune copie locale (« 📷 Photo », « 🎥 Vidéo »,
 * « 🎙️ Message vocal », « 📎 Fichier », « 📍 Position »).
 */
fun LastMessagePreviewLabels.withMediaKinds(strings: MediaKindStrings): LastMessagePreviewLabels = copy(
    photo = MediaKindLabel.summary(MediaKindLabel.Kind.PHOTO, strings),
    video = MediaKindLabel.summary(MediaKindLabel.Kind.VIDEO, strings),
    voice = MediaKindLabel.summary(MediaKindLabel.Kind.AUDIO, strings),
    file = MediaKindLabel.summary(MediaKindLabel.Kind.FILE, strings),
    location = MediaKindLabel.summary(MediaKindLabel.Kind.LOCATION, strings),
    mediaKinds = strings,
)
