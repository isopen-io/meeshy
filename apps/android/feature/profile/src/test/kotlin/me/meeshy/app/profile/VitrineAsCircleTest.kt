package me.meeshy.app.profile

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import me.meeshy.sdk.model.AgeClass
import me.meeshy.sdk.model.PlatformRole
import me.meeshy.sdk.model.relation.ProfileCircleView
import me.meeshy.sdk.model.relation.ServedCapability
import me.meeshy.sdk.model.relation.RelationAccess
import me.meeshy.sdk.model.relation.RelationAccessInput
import me.meeshy.sdk.model.relation.RelationConsent
import me.meeshy.sdk.model.relation.RelationFeature
import me.meeshy.sdk.model.relation.RelationLevel
import org.junit.Test
import java.io.File
import java.lang.reflect.Modifier

/**
 * « Voir comme » (#18887) : la Vitrine rendue au niveau d'un cercle. L'aperçu se calcule depuis la loi d'accès partagée
 * (`RelationAccess`), jamais depuis une liste écrite à la main ; ce qui est fermé se dit en rangée verrouillée avec le
 * cercle qui l'ouvre, et ne porte jamais la donnée protégée.
 */
class VitrineAsCircleTest {

    private fun open(level: RelationLevel): Set<RelationFeature> =
        VitrineAsCircle.view(level).open.map { it.feature }.toSet()

    private fun lockedAt(level: RelationLevel): Map<RelationFeature, RelationLevel> =
        VitrineAsCircle.view(level).locked.associate { it.capability.feature to it.opensAt }

    @Test
    fun `les six cercles se parcourent du Public au Sang, Public en tête`() {
        assertThat(VitrineAsCircle.levels).containsExactly(
            RelationLevel.PUBLIC, RelationLevel.COMMUNITY, RelationLevel.ACQUAINTANCE,
            RelationLevel.FRIEND, RelationLevel.CLOSE, RelationLevel.BLOOD,
        ).inOrder()
    }

    @Test
    fun `la vitrine annonce les capacités du contrat partagé, dans son ordre, comme le web et la passerelle`() {
        assertThat(VitrineCapability.entries.map { it.feature.wire })
            .containsExactlyElementsIn(sharedCapabilityWires()).inOrder()
    }

    @Test
    fun `un inconnu peut demander à écrire et appeler, et ne voit ni présence ni niveau ni position`() {
        assertThat(open(RelationLevel.PUBLIC)).containsExactly(RelationFeature.DM_REQUEST, RelationFeature.CALL_RING)
        val locked = lockedAt(RelationLevel.PUBLIC)
        assertThat(locked[RelationFeature.PRESENCE_ONLINE]).isEqualTo(RelationLevel.FRIEND)
        assertThat(locked[RelationFeature.GAME_BASIC]).isEqualTo(RelationLevel.FRIEND)
        assertThat(locked[RelationFeature.GAME_SPARKS_GLORY]).isEqualTo(RelationLevel.CLOSE)
        assertThat(locked[RelationFeature.DEVICE_BATTERY]).isEqualTo(RelationLevel.CLOSE)
        assertThat(locked[RelationFeature.LOCATION_LIVE]).isEqualTo(RelationLevel.BLOOD)
    }

    @Test
    fun `une Connaissance écrit directement, sans voir la présence`() {
        assertThat(open(RelationLevel.ACQUAINTANCE)).contains(RelationFeature.DM_DIRECT)
        assertThat(open(RelationLevel.ACQUAINTANCE)).doesNotContain(RelationFeature.PRESENCE_ONLINE)
    }

    @Test
    fun `un Ami peut recevoir une position temporaire, l'aperçu le dit au propriétaire`() {
        assertThat(open(RelationLevel.FRIEND)).contains(RelationFeature.LOCATION_TEMPORARY)
        assertThat(lockedAt(RelationLevel.PUBLIC)[RelationFeature.LOCATION_TEMPORARY]).isEqualTo(RelationLevel.FRIEND)
    }

    @Test
    fun `un Ami voit en ligne ou rien et le niveau, pas la présence détaillée`() {
        assertThat(open(RelationLevel.FRIEND)).containsAtLeast(RelationFeature.PRESENCE_ONLINE, RelationFeature.GAME_BASIC)
        assertThat(open(RelationLevel.FRIEND)).doesNotContain(RelationFeature.PRESENCE_DETAILED)
        assertThat(lockedAt(RelationLevel.FRIEND)[RelationFeature.PRESENCE_DETAILED]).isEqualTo(RelationLevel.CLOSE)
    }

    @Test
    fun `un Proche ouvre la présence détaillée, les étincelles et la batterie, pas la position`() {
        assertThat(open(RelationLevel.CLOSE)).containsAtLeast(
            RelationFeature.PRESENCE_DETAILED, RelationFeature.GAME_SPARKS_GLORY, RelationFeature.DEVICE_BATTERY,
        )
        assertThat(lockedAt(RelationLevel.CLOSE).keys).containsExactly(
            RelationFeature.LISTENING_TITLE, RelationFeature.LOCATION_LIVE, RelationFeature.LOCATION_HISTORY,
            RelationFeature.LOCATION_PROXIMITY, RelationFeature.DEVICE_BATTERY_PULL,
        )
    }

    @Test
    fun `le Sang ne laisse rien de verrouillé`() {
        assertThat(VitrineAsCircle.view(RelationLevel.BLOOD).locked).isEmpty()
    }

    @Test
    fun `chaque cercle ouvre au moins ce que le précédent ouvrait, jamais moins`() {
        VitrineAsCircle.levels.zipWithNext().forEach { (lower, higher) ->
            assertThat(open(higher)).containsAtLeastElementsIn(open(lower))
        }
    }

    @Test
    fun `ouvert et verrouillé se partagent les capacités, sans recouvrement ni oubli`() {
        VitrineAsCircle.levels.forEach { level ->
            val view = VitrineAsCircle.view(level)
            val all = view.open.map { it.feature } + view.locked.map { it.capability.feature }
            assertThat(all).containsExactlyElementsIn(VitrineCapability.entries.map { it.feature })
        }
    }

    @Test
    fun `le cercle qui ouvre une rangée verrouillée l'ouvre vraiment selon la loi partagée`() {
        VitrineAsCircle.levels.forEach { level ->
            VitrineAsCircle.view(level).locked.forEach { lock ->
                assertThat(lock.opensAt).isGreaterThan(level)
                assertThat(allowedByLaw(lock.opensAt, lock.capability.feature)).isTrue()
                assertThat(allowedByLaw(previous(lock.opensAt), lock.capability.feature)).isFalse()
            }
        }
    }

    @Test
    fun `les rangées verrouillées se rangent par cercle d'ouverture puis par ordre de la vitrine`() {
        val locked = VitrineAsCircle.view(RelationLevel.PUBLIC).locked
        assertThat(locked.map { it.opensAt }).isInOrder()
        locked.groupBy { it.opensAt }.values.forEach { sameCircle ->
            assertThat(sameCircle.map { it.capability.ordinal }).isInOrder()
        }
    }

    @Test
    fun `une rangée verrouillée ne porte que la capacité et le cercle, jamais une donnée`() {
        val fields = VitrineLock::class.java.declaredFields.filterNot { it.isSynthetic || Modifier.isStatic(it.modifiers) }.map { it.name }
        assertThat(fields).containsExactly("capability", "opensAt")
    }

    // --- #19252 : « Voir comme » face au propriétaire RÉEL (âge déclaré, rôle) -----------------------------------------

    private val minorOwner = VitrineOwner(ageClass = AgeClass.MINOR)

    private fun servedFor(minor: Boolean, level: RelationLevel): ProfileCircleView = ProfileCircleView(
        level = level,
        capabilities = VitrineCapability.entries.associate { capability ->
            capability.key to ServedCapability(
                open = tsVerdict(level, capability.feature, if (minor) AgeClass.MINOR else AgeClass.ADULT),
                circle = tsFloor(capability.feature),
            )
        },
    )

    @Test
    fun `un propriétaire mineur au cercle Public n'ouvre ni la demande d'écrire ni l'appel`() {
        val view = VitrineAsCircle.view(RelationLevel.PUBLIC, minorOwner)
        assertThat(view.open.map { it.feature }).containsNoneOf(RelationFeature.DM_REQUEST, RelationFeature.CALL_RING)
        val locked = view.locked.associate { it.capability.feature to it.opensAt }
        assertThat(locked[RelationFeature.DM_REQUEST]).isEqualTo(RelationLevel.ACQUAINTANCE)
        assertThat(locked[RelationFeature.CALL_RING]).isEqualTo(RelationLevel.FRIEND)
    }

    @Test
    fun `la vue servie par la passerelle ferme ce qu'elle ferme, et l'aperçu en déduit le propriétaire mineur`() {
        val view = VitrineAsCircle.view(RelationLevel.PUBLIC, VitrineOwner.UNKNOWN, servedFor(minor = true, level = RelationLevel.PUBLIC))
        assertThat(view.open.map { it.feature }).containsNoneOf(RelationFeature.DM_REQUEST, RelationFeature.CALL_RING)
        val locked = view.locked.associate { it.capability.feature to it.opensAt }
        assertThat(locked[RelationFeature.DM_REQUEST]).isEqualTo(RelationLevel.ACQUAINTANCE)
        assertThat(locked[RelationFeature.CALL_RING]).isEqualTo(RelationLevel.FRIEND)
    }

    @Test
    fun `la vue servie d'un propriétaire majeur ouvre la demande d'écrire dès Public`() {
        val view = VitrineAsCircle.view(RelationLevel.PUBLIC, VitrineOwner.UNKNOWN, servedFor(minor = false, level = RelationLevel.PUBLIC))
        assertThat(view.open.map { it.feature }).containsAtLeast(RelationFeature.DM_REQUEST, RelationFeature.CALL_RING)
    }

    @Test
    fun `une capacité que la vue servie ne nomme pas se lit fermée, jamais ouverte par défaut`() {
        val served = ProfileCircleView(level = RelationLevel.BLOOD, capabilities = emptyMap())
        val view = VitrineAsCircle.view(RelationLevel.BLOOD, VitrineOwner.UNKNOWN, served)
        assertThat(view.open).isEmpty()
        assertThat(view.locked.map { it.capability }).containsExactlyElementsIn(VitrineCapability.entries)
    }

    @Test
    fun `ouvre dès se lit comme le premier niveau que la loi permet, pas comme le plancher de la matrice`() {
        val dm = VitrineAsCircle.view(RelationLevel.PUBLIC, minorOwner).locked.first { it.capability == VitrineCapability.MESSAGE_REQUEST }
        assertThat(tsFloor(RelationFeature.DM_REQUEST)).isEqualTo(RelationLevel.PUBLIC)
        assertThat(dm.opensAt).isEqualTo(RelationLevel.ACQUAINTANCE)
        assertThat(allowedByLaw(dm.opensAt, RelationFeature.DM_REQUEST, AgeClass.MINOR)).isTrue()
        assertThat(allowedByLaw(RelationLevel.COMMUNITY, RelationFeature.DM_REQUEST, AgeClass.MINOR)).isFalse()
    }

    @Test
    fun `les clés de capacité sont celles du contrat partagé, dans son ordre`() {
        assertThat(VitrineCapability.entries.map { it.key }).containsExactlyElementsIn(sharedCapabilityKeys()).inOrder()
    }

    @Test
    fun `le verdict de chaque capacité, à chaque cercle et pour chaque âge, est celui des tables de la loi partagée`() {
        listOf(AgeClass.ADULT, AgeClass.MINOR, AgeClass.UNKNOWN).forEach { age ->
            VitrineAsCircle.levels.forEach { level ->
                val view = VitrineAsCircle.view(level, VitrineOwner(ageClass = age))
                val open = view.open.map { it.feature }.toSet()
                VitrineCapability.entries.forEach { capability ->
                    assertWithMessage("$age ${level.wire} ${capability.key}")
                        .that(capability.feature in open).isEqualTo(tsVerdict(level, capability.feature, age))
                }
            }
        }
    }

    private fun tsFloor(feature: RelationFeature): RelationLevel = RelationLevel.of(
        Regex("""'${Regex.escape(feature.wire)}':\s*'(\w+)'""").find(
            sharedText("packages/shared/utils/relation-levels.ts").substringAfter("RELATION_FEATURE_MIN_LEVEL: Readonly"),
        )?.groupValues?.get(1),
    )

    private fun tsShield(feature: RelationFeature): RelationLevel? = Regex("""'${Regex.escape(feature.wire)}':\s*'(\w+)'""").find(
        sharedText("packages/shared/utils/relation-levels.ts").substringAfter("RELATION_MINOR_TARGET_MIN_LEVEL: Readonly").substringBefore("};"),
    )?.groupValues?.get(1)?.let(RelationLevel::of)

    /** Le verdict de `resolveProfileCircleViewAs` (lecteur ordinaire du cercle, propriétaire d'âge [age]) lu dans les TABLES partagées. */
    private fun tsVerdict(level: RelationLevel, feature: RelationFeature, age: AgeClass): Boolean {
        val shield = if (age == AgeClass.MINOR) tsShield(feature) else null
        return level >= maxOf(tsFloor(feature), shield ?: RelationLevel.PUBLIC)
    }

    private fun sharedCapabilityKeys(): List<String> {
        val table = sharedText("packages/shared/utils/profile-circle-view.ts").substringAfter("const PROFILE_CAPABILITY_FEATURE = {").substringBefore("}")
        return Regex("""^\s*(\w+):\s*'[^']+',""", RegexOption.MULTILINE).findAll(table).map { it.groupValues[1] }.toList()
    }

    private fun sharedCapabilityWires(): List<String> {
        val source = sharedText("packages/shared/utils/profile-circle-view.ts")
        val table = source.substringAfter("const PROFILE_CAPABILITY_FEATURE = {").substringBefore("}")
        return Regex("""^\s*\w+:\s*'([^']+)',""", RegexOption.MULTILINE).findAll(table).map { it.groupValues[1] }.toList()
            .also { assertThat(it).isNotEmpty() }
    }

    private fun sharedText(path: String): String =
        generateSequence(File(".").absoluteFile) { it.parentFile }
            .map { File(it, path) }
            .firstOrNull { it.isFile }
            ?.readText()
            ?: throw AssertionError("Fichier partagé introuvable : $path")

    private fun previous(level: RelationLevel): RelationLevel = VitrineAsCircle.levels[VitrineAsCircle.levels.indexOf(level) - 1]

    private fun allowedByLaw(level: RelationLevel, feature: RelationFeature, targetAge: AgeClass = AgeClass.ADULT): Boolean = RelationAccess.resolve(
        RelationAccessInput(
            viewerId = "viewer", targetId = "owner", grantedByViewer = level, grantedByTarget = level,
            sharesCommunity = false, blockedEitherWay = false, viewerMinor = AgeClass.ADULT, targetMinor = targetAge,
            viewerRole = null, feature = feature, consent = RelationConsent.GRANTED,
        ),
    ).allowed
}
