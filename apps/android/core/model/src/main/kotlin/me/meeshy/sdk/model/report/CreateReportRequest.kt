package me.meeshy.sdk.model.report

import kotlinx.serialization.Serializable

/**
 * The wire body for `POST /reports` (S2 — any authenticated user may file a report; the gateway
 * fills `reporterId`/`reporterName` from the auth context, so the client omits them).
 *
 * Matches the gateway `createReportSchema` (`routes/reports/index.ts`): `reportedType` ∈
 * {message,user,conversation,community,post,story,comment,sound}. Android files seven of them:
 * `user`, `message`, `post`, `story`, `comment`, `conversation` and `community` (see [ReportRequestBuilder]);
 * `sound` has no report surface yet. `reportedEntityId` the reported entity id, `reportType` a lowercase reason token
 * ([ReportReason.wireValue]), and an optional free-text `reason`. Serialised with the SDK Json
 * (`explicitNulls = false`), a `null` [reason] is omitted from the body — matching the gateway's
 * optional field.
 */
@Serializable
public data class CreateReportRequest(
    val reportedType: String,
    val reportedEntityId: String,
    val reportType: String,
    val reason: String? = null,
)

/**
 * Ack payload of `POST /reports`. The gateway returns the created report object; the client
 * only needs to know the call succeeded, so every field is optional and unknown keys are ignored.
 */
@Serializable
public data class ReportAck(
    val id: String? = null,
)

/**
 * Pure builder for report wire bodies — the single source of truth that turns UI intent
 * (`who` + [ReportReason] + free-text details) into a validated [CreateReportRequest].
 *
 * Keeping the projection pure (no I/O) lets the reason→token mapping, the id guard and the
 * details sanitisation all be branch-tested off the JVM, and keeps the repository a thin caller.
 */
public object ReportRequestBuilder {
    /** Max length of the optional free-text details — parity with the iOS 500-char editor cap. */
    public const val MAX_DETAILS_LENGTH: Int = 500

    /**
     * Builds a user-report body, or `null` when [userId] is blank (nothing to report — inert).
     * [details] is [sanitizeDetails]-normalised: trimmed, blank → `null` (a whitespace-only note
     * is a no-op, never an empty string on the wire), and capped at [MAX_DETAILS_LENGTH].
     */
    public fun forUser(userId: String, reason: ReportReason, details: String?): CreateReportRequest? =
        build("user", userId, reason, details)

    /**
     * Builds a message-report body, or `null` when [messageId] is blank (nothing to report — inert).
     * [details] is [sanitizeDetails]-normalised exactly as for [forUser].
     */
    public fun forMessage(messageId: String, reason: ReportReason, details: String?): CreateReportRequest? =
        build("message", messageId, reason, details)

    /**
     * Builds a post-report body — le schema gateway (`routes/reports/index.ts`) accepte
     * `'post'` au meme titre que `'user'`/`'message'`. Memes gardes que [forUser].
     */
    public fun forPost(postId: String, reason: ReportReason, details: String?): CreateReportRequest? =
        build("post", postId, reason, details)

    /**
     * Builds a story-report body (`'story'` cote gateway). Une story EST un post en
     * base, mais le type wire distinct garde le triage moderation lisible.
     */
    public fun forStory(storyId: String, reason: ReportReason, details: String?): CreateReportRequest? =
        build("story", storyId, reason, details)

    /**
     * Builds a comment-report body (`'comment'` cote gateway) — un commentaire de post, de reel
     * ou de story. Memes gardes que [forUser].
     */
    public fun forComment(commentId: String, reason: ReportReason, details: String?): CreateReportRequest? =
        build("comment", commentId, reason, details)

    /** Builds a conversation-report body (`'conversation'` cote gateway). Memes gardes que [forUser]. */
    public fun forConversation(conversationId: String, reason: ReportReason, details: String?): CreateReportRequest? =
        build("conversation", conversationId, reason, details)

    /**
     * Une communauté (`'community'` côté gateway, #21976). La passerelle ne la rend atteignable qu'à qui a pu
     * l'atteindre (#21973) : publique ⇒ tout lecteur sauf son créateur ; privée ⇒ un membre, ancien membre ou
     * demandeur. Mêmes gardes que [forUser].
     */
    public fun forCommunity(communityId: String, reason: ReportReason, details: String?): CreateReportRequest? =
        build("community", communityId, reason, details)

    private fun build(
        reportedType: String,
        entityId: String,
        reason: ReportReason,
        details: String?,
    ): CreateReportRequest? {
        val id = entityId.trim()
        if (id.isEmpty()) return null
        return CreateReportRequest(
            reportedType = reportedType,
            reportedEntityId = id,
            reportType = reason.wireValue,
            reason = sanitizeDetails(details),
        )
    }

    /** Trim → blank-to-`null` → cap at [MAX_DETAILS_LENGTH]. Exposed for the ViewModel's live cap. */
    public fun sanitizeDetails(details: String?): String? {
        val trimmed = details?.trim().orEmpty()
        if (trimmed.isEmpty()) return null
        return trimmed.take(MAX_DETAILS_LENGTH)
    }
}
