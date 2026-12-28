package me.meeshy.sdk.model

/** La vue unique déclarée par la pièce : son drapeau booléen OU le bit du bitfield. */
val ApiMessageAttachment.declaresViewOnce: Boolean
    get() = isViewOnce == true || MessageEffectFlags.has(effectFlags ?: 0L, MessageEffectFlags.VIEW_ONCE)

/** Le flou déclaré par la pièce : son drapeau booléen OU le bit du bitfield. */
val ApiMessageAttachment.declaresBlur: Boolean
    get() = isBlurred == true || MessageEffectFlags.has(effectFlags ?: 0L, MessageEffectFlags.BLURRED)

/**
 * Les effets que l'AFFICHAGE respecte : ceux du message, plus la vue unique et le flou que déclare l'une de ses pièces
 * (#26446). Dans une conversation chiffrée, la protection d'une pièce voyage avec son contenu scellé et la rangée servie
 * n'en dit rien : lire le seul message montrerait la pièce en clair.
 */
val ApiMessage.displayEffects: MessageEffects
    get() {
        val resolved = effects
        val viewOnce = if (ConversationEventDeltas.holdsViewOnce(this)) MessageEffectFlags.VIEW_ONCE else 0L
        val blurred = if (isBlurred == true || attachments.any { it.declaresBlur }) MessageEffectFlags.BLURRED else 0L
        return resolved.copy(flags = resolved.flags or viewOnce or blurred)
    }
