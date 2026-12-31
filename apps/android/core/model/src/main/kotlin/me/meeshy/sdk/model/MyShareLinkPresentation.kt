package me.meeshy.sdk.model

import java.time.Instant
import me.meeshy.sdk.model.lock.ConversationShelter

/**
 * Pure presentation helpers for a [MyShareLink] — faithful ports of the iOS
 * computed properties (`ShareLinkModels.swift`). Kept framework-free so every
 * branch is JVM-testable and the screen stays a thin renderer.
 */

/**
 * The label shown for a link — the name, else the human identifier, else the raw
 * public [MyShareLink.linkId]. Port of iOS `displayName = name ?? identifier ?? linkId`,
 * hardened so a blank (not just null) name/identifier falls through rather than
 * rendering an empty row.
 */
public val MyShareLink.displayName: String
    get() = name?.takeIf { it.isNotBlank() }
        ?: identifier?.takeIf { it.isNotBlank() }
        ?: linkId

/**
 * The public, shareable URL — `{webOrigin}/chat/{identifier ?? linkId}`, the
 * canonical share page (`/join` only survives as a 308 redirect). Port
 * of iOS `joinUrl`. A trailing slash on [webOrigin] is dropped so the path never
 * doubles up; a blank identifier falls through to the raw [MyShareLink.linkId].
 */
public fun MyShareLink.joinUrl(webOrigin: String): String {
    val base = webOrigin.trimEnd('/')
    val slug = identifier?.takeIf { it.isNotBlank() } ?: linkId
    return "$base/chat/$slug"
}

/**
 * Whether the link has passed its expiry at [nowMillis]. Mirrors the gateway guard
 * (`new Date() > shareLink.expiresAt`): a link with no [MyShareLink.expiresAt] never
 * expires (`false`), a blank or unparseable timestamp is treated as no-expiry
 * (`false`, never falsely "expired"), and the boundary instant itself is not yet
 * expired (strictly-after comparison).
 */
public fun MyShareLink.isExpired(nowMillis: Long): Boolean {
    val raw = expiresAt?.takeIf { it.isNotBlank() } ?: return false
    val expiry = runCatching { Instant.parse(raw) }.getOrNull() ?: return false
    return nowMillis > expiry.toEpochMilli()
}

/**
 * The deadline a card still has to announce: the expiry instant while the link is live, `null` once [isExpired] says
 * it has passed (the status line already says « Expired ») or when the link has no readable deadline. Same predicate
 * as [isExpired], never a second comparison.
 */
public fun MyShareLink.upcomingExpiryMillis(nowMillis: Long): Long? {
    if (isExpired(nowMillis)) return null
    val raw = expiresAt?.takeIf { it.isNotBlank() } ?: return null
    return runCatching { Instant.parse(raw) }.getOrNull()?.toEpochMilli()
}

/**
 * Le lien tel qu'il peut se montrer (#26785, miroir de `namedConversation` d'iOS) : rangée dans le Kernel, sa conversation
 * ne se nomme pas. Un lien gardé d'une version antérieure n'en dit pas l'identifiant ; il se tait dès que le Kernel tient
 * un chat.
 */
public fun MyShareLink.nameableUnder(shelter: ConversationShelter): MyShareLink {
    val target = conversation?.id?.takeIf { it.isNotBlank() }
    val isHidden = if (target == null) shelter.kernelIds.isNotEmpty() else shelter.isInKernel(target)
    return if (isHidden) copy(conversation = null, conversationTitle = null) else this
}
