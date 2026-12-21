package me.meeshy.sdk.model.composer

import me.meeshy.sdk.model.ComposerLanguageState

/** Le palier du texte du champ : il décide où chaque icône de la ligne se pose (B1–B3). */
public enum class ComposerLineStage { SHORT, LONG, VERY_LONG }

/**
 * **La barre de saisie tient sur UNE ligne, et la ligne se libère quand le texte grandit** — miroir d'iOS
 * `ComposerOneLineLayout` (planche du 2026-12-17, `docs/product/barre-de-saisie-une-ligne/README.md` § A, B, C).
 *
 * Au repos : `(+)` · champ [baguette · texte · emoji · @ · langue au focus] · caméra · micro · bouton de droite.
 *
 * **La caméra et le micro sortent du champ** (#25394, miroir iOS #25386, retour porteur du 2026-12-21) : deux portes
 * rondes posées À CÔTÉ de la capsule, au repos comme au focus. Baguette, emoji, @ et langue restent dans le champ.
 * - **court** : tout est dans le champ ;
 * - **long** : le micro part, la baguette monte au-dessus de (+), l'emoji devient le sticker à droite ;
 * - **très long** : @ monte à son tour, le champ ne porte plus que du texte.
 *
 * La loi décide, les vues lisent (J3) : aucune vue ne recompte le texte ni ne compare un seuil.
 */
public object ComposerOneLineLayout {
    /** Au-delà, le micro part, la baguette monte et l'emoji devient le sticker (B2). */
    public const val LONG_THRESHOLD: Int = 12

    /** Au-delà, @ monte à son tour et le champ n'a plus d'icône (B3). */
    public const val VERY_LONG_THRESHOLD: Int = 60

    /** Un palier ne redescend qu'une fois le texte repassé d'au moins ce nombre de caractères sous son seuil (B5). */
    public const val HYSTERESIS: Int = 6

    /** La pastille de langue part au-delà de ce nombre de mots : le seuil est CELUI du détecteur (A4, H1). */
    public const val LANGUAGE_WORD_LIMIT: Int = ComposerLanguageState.WORD_LOCK_THRESHOLD

    /** Le palier d'un texte, sans mémoire. */
    public fun stage(characterCount: Int): ComposerLineStage = when {
        characterCount > VERY_LONG_THRESHOLD -> ComposerLineStage.VERY_LONG
        characterCount > LONG_THRESHOLD -> ComposerLineStage.LONG
        else -> ComposerLineStage.SHORT
    }

    /** Le palier avec la mémoire du précédent : il monte dès le seuil franchi, redescend sous le seuil moins [HYSTERESIS]. */
    public fun stage(characterCount: Int, previous: ComposerLineStage): ComposerLineStage {
        val raw = stage(characterCount)
        if (raw >= previous) return raw
        return minOf(previous, stage(characterCount + HYSTERESIS))
    }

    /** Le palier d'un texte compté en caractères perçus (un emoji composé compte pour un). */
    public fun stage(text: String, previous: ComposerLineStage): ComposerLineStage =
        stage(ComposerTextFormat.graphemeCount(text), previous)

    /** Ce que l'hôte sait ouvrir : une icône sans action n'est jamais posée (loi 8). */
    public data class Offer(
        val voice: Boolean = true,
        val effects: Boolean = true,
        val emoji: Boolean = true,
        val mentions: Boolean = true,
        val camera: Boolean = true,
        val language: Boolean = true,
    )

    /** L'état de la barre que la loi lit. */
    public data class Context(
        val stage: ComposerLineStage = ComposerLineStage.SHORT,
        val fieldFocused: Boolean = false,
        val wordCount: Int = 0,
        val recording: Boolean = false,
        /** Un vocal arrêté est joint au message (I7). */
        val audioAttached: Boolean = false,
        val hasText: Boolean = false,
        /** Un message déjà envoyé est en cours de modification : sa langue reste modifiable (H2). */
        val editing: Boolean = false,
        val offer: Offer = Offer(),
    )

    /** Où une icône se pose. */
    public enum class Spot { FIELD, ABOVE_ADD, ABSENT }

    /** Ce que porte la fin du champ : la langue avec le focus (A3, A4), rien. La photo en est sortie (#25394). */
    public enum class FieldEnd { LANGUAGE, NONE }

    /** Ce qui se pose au-dessus de (+), du haut vers le bas. */
    public enum class AboveAdd { MENTION, WAND }

    public data class Placement(
        /** Le micro, porte ronde À CÔTÉ du champ (#25394). */
        val mic: Boolean,
        /** La caméra, porte ronde à côté du champ, au repos comme au focus : toucher ouvre la caméra, l'appui long la
         *  photothèque (A2) ; pendant une prise, la photothèque (I5). */
        val camera: Boolean = false,
        val wand: Spot,
        val emoji: Boolean,
        val mention: Spot,
        val fieldEnd: FieldEnd,
        /** L'emoji du champ est devenu le sticker à droite du champ (B2, C1). */
        val stickerOnRight: Boolean,
    ) {
        /** La colonne au-dessus de (+), dans l'ordre où elle se lit du haut vers le bas (B3). */
        val aboveAdd: List<AboveAdd>
            get() = listOfNotNull(
                AboveAdd.MENTION.takeIf { mention == Spot.ABOVE_ADD },
                AboveAdd.WAND.takeIf { wand == Spot.ABOVE_ADD },
            )

        /** Le champ ne porte plus que du texte (B3). */
        val fieldHasNoIcon: Boolean
            get() = wand != Spot.FIELD && !emoji && mention != Spot.FIELD && fieldEnd == FieldEnd.NONE

        /** Les portes rondes posées à côté du champ. */
        val besideDoors: Int
            get() = listOf(camera, mic).count { it }
    }

    public fun placement(context: Context): Placement {
        val offer = context.offer
        val short = context.stage == ComposerLineStage.SHORT
        val veryLong = context.stage == ComposerLineStage.VERY_LONG
        val keepsLanguage = context.editing && context.fieldFocused
        return Placement(
            mic = offer.voice && short && !context.recording && !(context.audioAttached && context.hasText),
            camera = offer.camera,
            wand = when {
                !offer.effects -> Spot.ABSENT
                short -> Spot.FIELD
                else -> Spot.ABOVE_ADD
            },
            emoji = offer.emoji && short,
            mention = when {
                !offer.mentions -> Spot.ABSENT
                veryLong -> Spot.ABOVE_ADD
                else -> Spot.FIELD
            },
            fieldEnd = if (veryLong && !keepsLanguage) FieldEnd.NONE else fieldEnd(context),
            stickerOnRight = offer.emoji && !short,
        )
    }

    private fun fieldEnd(context: Context): FieldEnd {
        val offer = context.offer
        if (!context.fieldFocused || context.recording) return FieldEnd.NONE
        val languageOpen = context.editing || context.wordCount <= LANGUAGE_WORD_LIMIT
        return if (offer.language && languageOpen) FieldEnd.LANGUAGE else FieldEnd.NONE
    }

    /** Envoyer paraît sans clavier logiciel, ou avec le panneau d'emojis, où Retour n'envoie pas (A5, C2). */
    public fun sendVisible(hasContent: Boolean, softwareKeyboardShown: Boolean, emojiKeyboard: Boolean): Boolean =
        hasContent && (!softwareKeyboardShown || emojiKeyboard)

    /** Le texte garde au moins cette largeur : en deçà, le champ n'a plus de place où toucher pour écrire (A1, J2). */
    public const val MIN_TEXT_DP: Float = 64f

    /**
     * Ce que la ligne MESURE (jamais une estimation) : sa largeur, ce qui borde le champ hors de lui — (+) à gauche,
     * le bouton de droite (sticker, Envoyer, coche) ou le compteur — et la pastille de langue, dimensionnée en sp, donc
     * plus large aux grandes tailles de police. Une largeur inconnue (`<= 0`) ne fait rien céder.
     */
    public data class Room(
        val rowWidthDp: Float,
        val plus: Boolean = true,
        val trailing: Boolean = false,
        val languagePillDp: Float = ComposerOneLineGeometry.LANGUAGE_PILL_DP,
        /** Au repos ([ComposerRestLaw]), le champ ne prend pas plus que cette largeur ; hors repos, aucune borne. */
        val fieldCapDp: Float = Float.POSITIVE_INFINITY,
    )

    /**
     * **Le texte garde toujours de quoi s'écrire**, sur le téléphone le plus étroit : tant que [textWidthDp] passe sous
     * [MIN_TEXT_DP], une porte cède, la plus redondante d'abord : la baguette et @ montent au-dessus de (+), là où le
     * palier long les pose déjà (B2, B3), puis l'emoji du champ (l'onglet Emoji du panneau de (+) le garde, et le clavier
     * a les siens), puis la caméra posée à côté du champ (#25394) — elle garde un chemin VISIBLE, sa tuile dans le panneau
     * de (+), et l'appui long de (+) (G5) —, et en tout dernier recours le micro, quand une police agrandie ne laisse plus
     * rien au texte. La langue ne cède jamais. **Une cession ne vaut que si elle rend de la place** : quand aucune ne suffit, la ligne garde
     * celle qui laisse le plus de texte, jamais une colonne au-dessus de (+) qui coûte plus qu'elle ne libère.
     */
    public fun fit(placement: Placement, room: Room): Placement {
        if (room.rowWidthDp <= 0f) return placement
        return YIELDS.fold(placement) { kept, yieldOne ->
            val yielded = yieldOne(kept)
            when {
                textWidthDp(kept, room) >= MIN_TEXT_DP -> kept
                textWidthDp(yielded, room) > textWidthDp(kept, room) -> yielded
                else -> kept
            }
        }
    }

    /** La largeur que le texte reçoit dans le champ, une fois la ligne, ses bords et les portes du champ servis. */
    public fun textWidthDp(placement: Placement, room: Room): Float {
        val side = ComposerOneLineGeometry.SIDE_DOOR_DP + ComposerOneLineGeometry.GAP_DP
        val column = if (room.plus || placement.aboveAdd.isNotEmpty()) side else 0f
        val trailing = if (room.trailing) side else 0f
        val beside = placement.besideDoors.let { doors ->
            doors * (ComposerOneLineGeometry.SIDE_DOOR_DP + ComposerOneLineGeometry.BESIDE_GAP_DP)
        }
        val field = room.rowWidthDp - 2 * ComposerOneLineGeometry.ROW_INSET_DP - column - trailing - beside
        return minOf(field, room.fieldCapDp) - fieldChromeDp(placement, room)
    }

    private fun fieldChromeDp(placement: Placement, room: Room): Float {
        val door = ComposerOneLineGeometry.FIELD_DOOR_DP
        val inset = ComposerOneLineGeometry.DOOR_TEXT_INSET_DP
        val bare = ComposerOneLineGeometry.BARE_TEXT_INSET_DP
        val leadingDoors = listOf(placement.wand == Spot.FIELD).count { it }
        val trailingDoors = listOf(placement.emoji, placement.mention == Spot.FIELD).count { it }
        val language = if (placement.fieldEnd == FieldEnd.LANGUAGE) room.languagePillDp else 0f
        val leading = if (leadingDoors > 0) leadingDoors * door + inset else bare
        val trailing = if (trailingDoors > 0 || language > 0f) trailingDoors * door + language + inset else bare
        return leading + trailing
    }

    private val YIELDS: List<(Placement) -> Placement> = listOf(
        { it.copy(wand = if (it.wand == Spot.FIELD) Spot.ABOVE_ADD else it.wand) },
        { it.copy(mention = if (it.mention == Spot.FIELD) Spot.ABOVE_ADD else it.mention) },
        { it.copy(emoji = false) },
        { it.copy(camera = false) },
        { it.copy(mic = false) },
    )
}

/**
 * **Le bouton de droite** — miroir d'iOS `ComposerTrailingSlot` et `ComposerSendVisibility` (C1, C2, décision 21) :
 * en édition la coche, avec du contenu Envoyer, sinon le sticker s'il est offert. L'affichage retire Envoyer tant que
 * le clavier logiciel le remplace (sa touche Retour envoie), et le sticker revient alors à sa place.
 */
public object ComposerTrailingSlot {
    public enum class Item { STICKER, SAVE_EDIT, SEND }

    public fun items(isRecording: Boolean, hasSticker: Boolean, isEditing: Boolean = false, canSend: Boolean = false): List<Item> =
        when {
            isRecording -> if (canSend) listOf(Item.SEND) else emptyList()
            isEditing -> listOf(Item.SAVE_EDIT)
            canSend -> listOf(Item.SEND)
            hasSticker -> listOf(Item.STICKER)
            else -> emptyList()
        }

    public fun visible(
        items: List<Item>,
        softwareKeyboardShown: Boolean,
        hasSticker: Boolean = false,
        emojiKeyboard: Boolean = false,
        recording: Boolean = false,
    ): List<Item> {
        if (ComposerVoiceBandLaw.sendsWhileRecording(recording)) return items
        val sendShown = ComposerOneLineLayout.sendVisible(
            hasContent = true,
            softwareKeyboardShown = softwareKeyboardShown,
            emojiKeyboard = emojiKeyboard,
        )
        if (Item.SEND !in items || sendShown) return items
        val kept = items - Item.SEND
        return if (hasSticker && Item.STICKER !in kept) kept + Item.STICKER else kept
    }
}
