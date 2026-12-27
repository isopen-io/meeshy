package me.meeshy.sdk.model.profile

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import me.meeshy.sdk.model.relation.RelationLevel

/**
 * Où j'en suis avec la personne dont j'ouvre la fiche, servi AVEC elle (`?expand=relation,circle`, #26653) : le blocage et
 * le cercle, que la fiche demandait par quatre lectures de plus. Un champ `null` vient d'une passerelle qui ne le sert pas ;
 * la fiche retombe alors sur ces lectures.
 */
public data class ProfileStanding(
    val blockedByViewer: Boolean? = null,
    val circle: ProfileStandingCircle? = null,
) {
    public companion object {
        internal fun of(profile: JsonObject): ProfileStanding = ProfileStanding(
            blockedByViewer = (profile["blockedByViewer"] as? JsonPrimitive)?.booleanOrNull,
            circle = (profile["circle"] as? JsonObject)?.let(ProfileStandingCircle::of),
        )
    }
}

/**
 * Le cercle tel que la fiche le porte : le niveau auquel la loi juge les outils, et mon accord. Sa progression, le cran
 * demandé et le droit de monter n'y sont pas ; seule la face Actions les montre, et les lit.
 */
public data class ProfileStandingCircle(
    /** Relevé par la communauté ou l'équipe (`accessLevel` de `GET /relations/:userId`). */
    val toolLevel: RelationLevel,
    /** Le plus bas des deux accords : le lien réel, jamais relevé. */
    val commonLevel: RelationLevel,
    val grantedByMe: RelationLevel,
) {
    internal companion object {
        fun of(circle: JsonObject): ProfileStandingCircle? {
            val level = circle.text("level") ?: return null
            val mine = RelationLevel.of(circle.text("grantedByViewer"))
            val theirs = RelationLevel.of(circle.text("grantedByTarget"))
            return ProfileStandingCircle(toolLevel = RelationLevel.of(level), commonLevel = minOf(mine, theirs), grantedByMe = mine)
        }

        private fun JsonObject.text(key: String): String? = (this[key] as? JsonPrimitive)?.contentOrNull
    }
}
