package me.meeshy.sdk.model.sticker

/**
 * Les trois types de sticker (#23115), miroir de `STICKER_KINDS` (`packages/shared/types/sticker-catalogue.ts`) et de
 * `StickerKind` d'iOS : `normal`, `instant` (il écrit une valeur du moment dans son dessin) ou `duo` (une moitié qui se
 * combine à une autre). Mee & Meo ensemble est normal. Le type se CALCULE, il ne voyage pas.
 */
enum class StickerKind(val raw: String) { NORMAL("normal"), INSTANT("instant"), DUO("duo") }

val MeeSticker.stickerKind: StickerKind get() = StickerKind.NORMAL

val MeeInstant.stickerKind: StickerKind get() = StickerKind.INSTANT

/** Un sticker de pack est normal, sauf s'il se DÉCLARE Instant. */
val StickerPackItemSummary.stickerKind: StickerKind
    get() = if (kind == StickerKind.INSTANT.raw) StickerKind.INSTANT else StickerKind.NORMAL
