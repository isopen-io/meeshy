package me.meeshy.core.kernel.kept

internal fun keptMessage(content: String = "Bonjour", pieces: List<KernelKeptPiece> = emptyList()) = KernelKeptMessage(
    keptAt = "2026-12-23T10:00:00.000Z",
    sentAt = "2026-12-22T09:30:00.000Z",
    messageType = "text",
    text = KernelKeptText(content, "fr", listOf(KernelKeptTranslation("en", "Hello"))),
    author = KernelKeptAuthor(displayName = "Awa", userId = "65f0c0c0c0c0c0c0c0c0c0c0"),
    pieces = pieces,
    ref = KernelKeptOrigin(conversationId = "c1", messageId = "m1", wasE2EE = true),
)

internal fun keptPiece(name: String, offset: Long = 0, size: Long = 0) =
    KernelKeptPiece(role = KernelKeptPiece.ORIGINAL, offset = offset, size = size, mimeType = "application/octet-stream", name = name)
