package me.meeshy.core.kernel.scenes

import kotlinx.serialization.Serializable

/** Le genre d'une scène, tel que `GET /me/media-library?kind=` l'attend (miroir de `KernelService.SceneKind` d'iOS). */
public enum class SceneKind(public val wire: String) {
    STORY("story"),
    REEL("reel"),
    POST("post"),
}

/**
 * Un média de MES scènes (conception § 3.1, S3), avec la référence de sa publication. Les champs absents d'une
 * passerelle plus ancienne restent nuls ; les dates restent les chaînes ISO servies.
 */
@Serializable
public data class SceneMedia(
    val id: String,
    val mimeType: String,
    val fileUrl: String,
    val thumbnailUrl: String? = null,
    val thumbHash: String? = null,
    val width: Int? = null,
    val height: Int? = null,
    val duration: Int? = null,
    val fileSize: Long? = null,
    val originalName: String? = null,
    val origin: Origin,
) {
    @Serializable
    public data class Origin(
        val postId: String,
        val type: String,
        val createdAt: String,
        val mediaIndex: Int,
        val mediaCount: Int,
        /** La scène est la COPIE d'une story d'un autre, republiée sous moi ; absent d'une passerelle plus ancienne. */
        val copiesEphemeralSource: Boolean? = null,
        /** La première ligne du texte de la publication (écran P4) ; absente d'une copie ou d'une passerelle plus ancienne. */
        val excerpt: String? = null,
    )

    /** Les fichiers ne sont pas mon œuvre : le Kernel ne les prend pas. */
    public val copiesAnotherOnesWork: Boolean get() = origin.copiesEphemeralSource == true
}

/** Une page d'un genre, et le curseur de la suivante (`null` : c'est la dernière). */
public data class ScenePage(val items: List<SceneMedia>, val nextCursor: String?)

/** La lecture de mes scènes, sans décision produit ; ses témoins en injectent une doublure. */
public fun interface KernelSceneMediaProviding {
    public suspend fun sceneMedia(kind: SceneKind, cursor: String?, query: String?): ScenePage
}
