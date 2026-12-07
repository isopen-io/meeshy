package me.meeshy.app.profile

import androidx.annotation.StringRes
import me.meeshy.feature.profile.R
import me.meeshy.sdk.model.AgeClass
import me.meeshy.sdk.model.PlatformRole
import me.meeshy.sdk.model.relation.ProfileCircleView
import me.meeshy.sdk.model.relation.RelationFeature
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.sdk.model.relation.RelationOpenings

/**
 * Ce que la Vitrine peut montrer ou fermer selon le cercle (« Voir comme », #18887). Chaque capacité nomme la feature de la
 * loi d'accès qui la gouverne : le niveau qui l'ouvre n'est écrit nulle part ici, il se lit dans [RelationAccess].
 *
 * La liste et son ordre sont ceux du contrat partagé `PROFILE_CAPABILITY_FEATURE` (`packages/shared/utils/profile-circle-view.ts`),
 * que la passerelle sert sur `?as=` et que le web affiche : un propriétaire lit la même vitrine sur les trois clients, et une
 * capacité ouverte par un cercle (la position temporaire dès Ami) ne disparaît pas de l'aperçu. `VitrineAsCircleTest` relit le
 * fichier TypeScript, clés comprises : [key] est le nom que la passerelle sert sur `?as=`.
 */
internal enum class VitrineCapability(val key: String, val feature: RelationFeature, @StringRes val title: Int) {
    PRESENCE("presence", RelationFeature.PRESENCE_ONLINE, R.string.vitrine_cap_presence),
    PRESENCE_DETAILED("presenceDetailed", RelationFeature.PRESENCE_DETAILED, R.string.vitrine_cap_presence_detailed),
    LEVEL_AND_RANK("game", RelationFeature.GAME_BASIC, R.string.vitrine_cap_level_rank),
    SPARKS("gameSparks", RelationFeature.GAME_SPARKS_GLORY, R.string.vitrine_cap_sparks),
    DIRECT_MESSAGE("directMessage", RelationFeature.DM_DIRECT, R.string.vitrine_cap_direct_message),
    MESSAGE_REQUEST("messageRequest", RelationFeature.DM_REQUEST, R.string.vitrine_cap_message_request),
    RING("ring", RelationFeature.CALL_RING, R.string.vitrine_cap_ring),
    TALKIE("talkie", RelationFeature.TALKIE, R.string.vitrine_cap_talkie),
    TOGETHER("together", RelationFeature.TOGETHER, R.string.vitrine_cap_together),
    BRING("bring", RelationFeature.BRING, R.string.vitrine_cap_bring),
    LISTENING_CATEGORY("listeningCategory", RelationFeature.LISTENING_CATEGORY, R.string.vitrine_cap_listening_category),
    LISTENING_TITLE("listeningTitle", RelationFeature.LISTENING_TITLE, R.string.vitrine_cap_listening_title),
    LOCATION_TEMPORARY("locationTemporary", RelationFeature.LOCATION_TEMPORARY, R.string.vitrine_cap_location_temporary),
    LOCATION_LIVE("locationLive", RelationFeature.LOCATION_LIVE, R.string.vitrine_cap_location_live),
    LOCATION_HISTORY("locationHistory", RelationFeature.LOCATION_HISTORY, R.string.vitrine_cap_location_history),
    LOCATION_PROXIMITY("locationProximity", RelationFeature.LOCATION_PROXIMITY, R.string.vitrine_cap_location_proximity),
    BATTERY("battery", RelationFeature.DEVICE_BATTERY, R.string.vitrine_cap_battery),
    BATTERY_PULL("batteryPull", RelationFeature.DEVICE_BATTERY_PULL, R.string.vitrine_cap_battery_pull),
    UNREACHABLE("unreachable", RelationFeature.DEVICE_UNREACHABLE, R.string.vitrine_cap_unreachable),
}

/** Une rangée verrouillée : la capacité et le cercle qui l'ouvre, jamais la donnée protégée ni un champ voisin. */
internal data class VitrineLock(val capability: VitrineCapability, val opensAt: RelationLevel)

internal data class VitrineView(
    val level: RelationLevel,
    val open: List<VitrineCapability>,
    val locked: List<VitrineLock>,
)

/**
 * Le propriétaire RÉEL de la Vitrine, tel que la loi d'accès le lit (#19252) : son âge DÉCLARÉ et son rôle. Un propriétaire
 * mineur ferme « Demander à écrire » jusqu'à la Connaissance et « Appeler » jusqu'à l'Ami (bouclier RG-21), un rôle d'équipe
 * ouvre le privilège d'équipe — comme `resolveProfileCircleViewAs`. `MeeshyUser` ne porte pas l'âge : tant que la passerelle n'a
 * pas servi la fiche (`?as=`), il reste [AgeClass.UNKNOWN] et l'aperçu le DÉDUIT de ce qu'elle ferme.
 */
internal data class VitrineOwner(val ageClass: AgeClass = AgeClass.UNKNOWN, val role: PlatformRole? = null) {
    companion object {
        val UNKNOWN = VitrineOwner()

        fun of(rawRole: String?): VitrineOwner = VitrineOwner(role = PlatformRole.caseFolding(rawRole))
    }
}

/**
 * La Vitrine telle que la voit un cercle : le lecteur SYNTHÉTIQUE de `resolveProfileCircleViewAs` — un lecteur ordinaire
 * du cercle, aux deux accords égaux, sans communauté, sans rôle ni âge connu — face au propriétaire RÉEL, et le consentement
 * supposé accordé, comme le contrat partagé : l'aperçu dit ce que le CERCLE ouvre, le serveur restant l'autorité de ce qui est servi.
 *
 * **Deux sources, une seule loi.** La fiche SERVIE par la passerelle (`?as=`, jugée avec l'âge et le rôle réels) fait foi pour
 * ce qui est ouvert ou fermé ; sans elle (hors ligne, passerelle plus ancienne) le verdict se calcule localement avec ce que
 * l'on sait du propriétaire, comme le web. Une capacité que la fiche servie ne nomme pas se lit FERMÉE.
 *
 * **« Ouvre dès » = le premier niveau que la LOI permet** (`RelationOpenings.opensAt`), jamais le plancher de la matrice
 * (`RELATION_FEATURE_MIN_LEVEL`, que la passerelle sert en `circle`) : pour un propriétaire mineur, « Demander à écrire » a
 * pour plancher le Public et s'ouvre pourtant à la Connaissance — afficher « dès Public » sous une rangée verrouillée
 * mentirait. Le témoin `ouvre dès se lit comme le premier niveau que la loi permet` l'écrit.
 */
internal object VitrineAsCircle {
    val levels: List<RelationLevel> = RelationLevel.entries

    fun view(level: RelationLevel, owner: VitrineOwner = VitrineOwner.UNKNOWN, served: ProfileCircleView? = null): VitrineView {
        val facts = owner.copy(ageClass = ageOf(level, owner, served))
        val (open, closed) = VitrineCapability.entries.partition { isOpen(level, it, facts, served) }
        val locked = closed
            .map { VitrineLock(it, opensAt = opensAt(level, it, facts)) }
            .sortedBy { it.opensAt }
        return VitrineView(level, open, locked)
    }

    /**
     * Le propriétaire que les fiches déjà servies révèlent : un mineur déclaré, dès qu'UNE d'elles ferme ce que le bouclier
     * des mineurs ferme. L'âge ne change pas d'un cercle à l'autre : les cercles suivants s'en servent avant leur propre réponse.
     * Seule une capacité que la fiche NOMME fermée en témoigne : une clé absente (passerelle plus ancienne) n'apprend rien de l'âge.
     */
    fun ownerSeenIn(base: VitrineOwner, served: Map<RelationLevel, ProfileCircleView>): VitrineOwner =
        if (served.any { (level, view) -> ageOf(level, base, view) == AgeClass.MINOR }) base.copy(ageClass = AgeClass.MINOR) else base

    private fun isOpen(level: RelationLevel, capability: VitrineCapability, facts: VitrineOwner, served: ProfileCircleView?): Boolean =
        if (served != null) {
            served.capabilities[capability.key]?.open == true
        } else {
            RelationOpenings.isOpen(level, capability.feature, facts.ageClass, facts.role)
        }

    private fun ageOf(level: RelationLevel, owner: VitrineOwner, served: ProfileCircleView?): AgeClass {
        if (owner.ageClass != AgeClass.UNKNOWN || served == null) return owner.ageClass
        val shielded = VitrineCapability.entries.any { capability ->
            capability.feature.minorTargetMinimum != null &&
                served.capabilities[capability.key]?.open == false &&
                RelationOpenings.isOpen(level, capability.feature, AgeClass.UNKNOWN, owner.role)
        }
        return if (shielded) AgeClass.MINOR else owner.ageClass
    }

    /** Une rangée verrouillée s'ouvre TOUJOURS plus haut que le cercle regardé, même si la fiche servie et la loi locale divergent. */
    private fun opensAt(level: RelationLevel, capability: VitrineCapability, facts: VitrineOwner): RelationLevel {
        val above = levels[minOf(level.ordinal + 1, levels.lastIndex)]
        return maxOf(RelationOpenings.opensAt(capability.feature, facts.ageClass, facts.role), above)
    }
}
