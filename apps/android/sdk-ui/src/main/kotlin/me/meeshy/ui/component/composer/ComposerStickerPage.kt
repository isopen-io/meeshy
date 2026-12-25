package me.meeshy.ui.component.composer

import androidx.compose.runtime.Composable
import androidx.compose.runtime.staticCompositionLocalOf
import java.io.File
import me.meeshy.sdk.model.MessageSticker
import me.meeshy.sdk.model.sticker.ref.ProviderMediaRef

/**
 * Un sticker choisi, PRÊT à partir (#14334, iOS `sendStickerImage`) : son image ([file], [mimeType], [width] × [height]),
 * rendu de repli que lisent le web et tout client qui ne redessine pas, et sa recette [sticker] (`MessageSticker` — un
 * emoji, un gabarit et ses emplacements, un film de Mee, un sticker de pack), `null` pour une image sans recette (« Mes
 * stickers »). La conversation et le commentaire (#22970) l'envoient d'un geste ; un hôte sans envoi en garde l'image.
 */
public data class ComposerStickerPick(
    val file: File,
    val mimeType: String,
    val sticker: MessageSticker?,
    val width: Int? = null,
    val height: Int? = null,
)

/**
 * Les stickers dans leur onglet du panneau d'ajout (#24440) : l'application fournit la page (elle vit avec les stickers de
 * la scène, qu'aucun module de conversation ne connaît). `current` : la page est à l'écran, une page montée d'avance ne lit
 * rien. `onPick` rend le sticker prêt, le panneau restant ouvert ; sans fournisseur, l'onglet ne s'affiche pas.
 */
public typealias ComposerStickerPage = @Composable (current: Boolean, onPick: (ComposerStickerPick) -> Unit) -> Unit

public val LocalComposerStickerPage = staticCompositionLocalOf<ComposerStickerPage?> { null }

/** Envoie un GIF ou un sticker de fournisseur PAR RÉFÉRENCE (#22993) ; `false` : rien n'est parti. */
public typealias ComposerStickerReferenceSend = (ProviderMediaRef) -> Boolean

/** Posé par la conversation qui sait recevoir une référence ; `null` — chiffrée de bout en bout, commentaire — : pas de puce GIF. */
public val LocalComposerStickerReferenceSend = staticCompositionLocalOf<ComposerStickerReferenceSend?> { null }
