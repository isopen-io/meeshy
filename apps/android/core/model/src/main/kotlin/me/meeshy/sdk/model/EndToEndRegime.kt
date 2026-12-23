package me.meeshy.sdk.model

/**
 * Le régime « chiffré de bout en bout » tel que la passerelle le sert (#13110) :
 * `encryptionMode == "e2ee"` (casse et espaces ignorés), et le littéral que la
 * passerelle persiste dans `content` d'un message e2ee. Site unique pour l'Android
 * natif, qui ne lit ni n'écrit encore l'e2ee (#13015).
 */
object EndToEndRegime {
    const val MODE: String = "e2ee"
    const val CONTENT_PLACEHOLDER: String = "[Encrypted]"

    fun isEndToEnd(encryptionMode: String?): Boolean = encryptionMode?.trim()?.lowercase() == MODE

    private val SERVER_READABLE_MODES: Set<String> = setOf("server", "hybrid")

    /**
     * **La ligne est-elle scellée ?** (#24341) — LE prédicat de tout ce qui refuse la parole en clair de la passerelle sur un
     * message : le mode bout en bout, ou `isEncrypted` sans mode lisible par le serveur. Jamais le mode seul : la passerelle
     * sert une ligne scellée sans lui. Une ligne `server` / `hybrid` reste lisible par la passerelle, qui y sert légitimement
     * réactions et épingles — sauf si son contenu est le littéral scellé, que le coffre reconnaît
     * (`EndToEndPlaintextOverlay.isCandidate`, dont la forme par message est un sur-ensemble).
     */
    fun sealsRow(isEncrypted: Boolean?, encryptionMode: String?): Boolean =
        isEndToEnd(encryptionMode) || (isEncrypted == true && encryptionMode?.trim()?.lowercase() !in SERVER_READABLE_MODES)

    fun sealsRow(message: ApiMessage): Boolean =
        sealsRow(message.isEncrypted, message.encryptionMode) || (message.isEncrypted == true && message.content == CONTENT_PLACEHOLDER)
}

/**
 * #13106 — une pièce chiffrée sur l'appareil de l'expéditeur (#10789) : un blob opaque que
 * la ligne servie ne décrit pas. Telle quelle, elle ne se rend ni en fichier, ni en image, ni en audio, et rien ne la
 * télécharge ; ce qui se montre est la pièce que le contenu CHIFFRÉ décrit (`EndToEndPiecesProjection`, #13047).
 */
val ApiMessageAttachment.isEndToEndBlob: Boolean
    get() = EndToEndRegime.isEndToEnd(encryptionMode)
