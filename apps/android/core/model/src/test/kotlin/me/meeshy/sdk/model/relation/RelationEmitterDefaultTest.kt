package me.meeshy.sdk.model.relation

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import me.meeshy.sdk.model.AgeClass
import me.meeshy.sdk.model.PlatformRole
import org.junit.Test

/**
 * LE DÉFAUT DE L'ÉMETTEUR pour une feature à garde LÉGALE (#18749, règle G2 et `MINOR_STORED_ONLY_FEATURES`), miroir de
 * `resolveEmitterConsent` (`packages/shared/utils/relation-emitter-consent.ts`) : le défaut se juge sur le LIEN RÉEL,
 * jamais sur le privilège d'équipe ; un émetteur mineur n'est servi que par un accord stocké. Les cas `unwell-*`, `activity-*` et
 * `fall-team-no-link-no-stored-consent-refused` du fichier commun sont rejoués à travers ce défaut.
 */
class RelationEmitterDefaultTest {

    private companion object {
        const val CASES_PATH = "packages/shared/fixtures/relation-access-cases.json"
        const val CONSENT_PATH = "packages/shared/utils/relation-emitter-consent.ts"
        const val WORKFLOW_PATH = ".github/workflows/android.yml"
        const val NO_STORED_CASES = "unwell-blood-served-by-default|unwell-team-no-link-no-stored-consent-refused|" +
            "fall-team-no-link-no-stored-consent-refused|unwell-emitter-minor-protected-default-refused|unwell-close-gets-nothing|" +
            "activity-blood-served-by-default|activity-team-no-link-no-stored-consent-refused|" +
            "activity-emitter-minor-protected-default-refused|activity-close-gets-nothing"
    }

    private fun sharedText(path: String): String {
        var dir: File? = File(".").absoluteFile
        while (dir != null) {
            val candidate = File(dir, path)
            if (candidate.isFile) return candidate.readText()
            dir = dir.parentFile
        }
        throw AssertionError("Fichier partagé introuvable : $path")
    }

    private fun JsonObject.text(key: String): String? = this[key]?.takeUnless { it is JsonNull }?.jsonPrimitive?.contentOrNull

    private fun lawInput(case: JsonObject): RelationAccessInput = RelationAccessInput(
        viewerId = case.text("viewerId").orEmpty(),
        targetId = case.text("targetId").orEmpty(),
        grantedByViewer = RelationLevel.of(case.text("grantedByViewer")),
        grantedByTarget = RelationLevel.of(case.text("grantedByTarget")),
        sharesCommunity = case.text("sharesCommunity").toBoolean(),
        blockedEitherWay = case.text("blockedEitherWay").toBoolean(),
        viewerMinor = AgeClass.from(case.text("viewerMinor")),
        targetMinor = AgeClass.from(case.text("targetMinor")),
        viewerRole = PlatformRole.caseFolding(case.text("viewerRole")),
        feature = requireNotNull(RelationFeature.of(case.text("feature"))),
        consent = null,
        targetRole = PlatformRole.caseFolding(case.text("targetRole")),
    )

    @Test
    fun `les cas communs sans accord stocke donnent le meme verdict a travers le defaut de l'emetteur`() {
        val ids = NO_STORED_CASES.split('|').toSet()
        val cases = Json.parseToJsonElement(sharedText(CASES_PATH)).jsonObject.getValue("cases").jsonArray
            .map { it.jsonObject }
            .filter { it.text("id") in ids }
        assertThat(cases.map { it.text("id") }.toSet()).isEqualTo(ids)
        cases.forEach { case ->
            val input = lawInput(case.getValue("input").jsonObject)
            val access = RelationEmitterDefault.resolveWithStoredConsent(input, stored = null, legallyBlocked = false)
            val expected = case.getValue("expected").jsonObject
            val label = "cas ${case.text("id")}"
            assertWithMessage("$label : allowed").that(access.allowed).isEqualTo(expected.text("allowed").toBoolean())
            assertWithMessage("$label : reason").that(access.reason.wire).isEqualTo(expected.text("reason"))
            assertWithMessage("$label : level").that(access.effectiveLevel.wire).isEqualTo(expected.text("effectiveLevel"))
        }
    }

    @Test
    fun `G2 - entre collegues sans lien, seul un accord stocke ouvre une feature de sante`() {
        val team = input(RelationFeature.HEALTH_UNWELL, level = RelationLevel.PUBLIC, viewerRole = PlatformRole.ANALYST, targetRole = PlatformRole.ADMIN)
        assertThat(RelationEmitterDefault.resolveWithStoredConsent(team, stored = null, legallyBlocked = false).allowed).isFalse()
        assertThat(RelationEmitterDefault.resolveWithStoredConsent(team, stored = true, legallyBlocked = false).allowed).isTrue()
        val battery = input(RelationFeature.DEVICE_BATTERY, level = RelationLevel.PUBLIC, viewerRole = PlatformRole.ANALYST, targetRole = PlatformRole.ADMIN)
        assertThat(RelationEmitterDefault.resolveWithStoredConsent(battery, stored = null, legallyBlocked = false).allowed).isTrue()
    }

    @Test
    fun `la garde legale ferme tant qu'elle n'est pas dite levee, et un refus stocke ferme`() {
        val blood = input(RelationFeature.HEALTH_UNWELL)
        assertThat(RelationEmitterDefault.resolveWithStoredConsent(blood, stored = null, legallyBlocked = null).allowed).isFalse()
        assertThat(RelationEmitterDefault.resolveWithStoredConsent(blood, stored = true, legallyBlocked = true).allowed).isFalse()
        assertThat(RelationEmitterDefault.resolveWithStoredConsent(blood, stored = false, legallyBlocked = false).allowed).isFalse()
        assertThat(RelationEmitterDefault.resolveWithStoredConsent(blood, stored = null, legallyBlocked = false).allowed).isTrue()
    }

    @Test
    fun `un emetteur mineur protege n'est servi que par un accord stocke`() {
        val minor = input(RelationFeature.HEALTH_UNWELL, targetMinor = AgeClass.MINOR)
        assertThat(RelationEmitterDefault.resolveWithStoredConsent(minor, stored = null, legallyBlocked = false).allowed).isFalse()
        assertThat(RelationEmitterDefault.resolveWithStoredConsent(minor, stored = true, legallyBlocked = false).allowed).isTrue()
        val fall = input(RelationFeature.HEALTH_FALL, targetMinor = AgeClass.MINOR)
        assertThat(RelationEmitterDefault.resolveWithStoredConsent(fall, stored = null, legallyBlocked = false).allowed).isTrue()
    }

    @Test
    fun `les ensembles legaux et mineurs sont ceux du TypeScript`() {
        val source = sharedText(CONSENT_PATH)
        assertThat(RelationFeature.entries.filter { it.hasLegalGuard }.map { it.wire }.toSet()).isEqualTo(constSet(source, "LEGAL_GUARD_FEATURES"))
        assertThat(RelationFeature.entries.filter { it.isMinorStoredOnly }.map { it.wire }.toSet()).isEqualTo(constSet(source, "MINOR_STORED_ONLY_FEATURES"))
    }

    @Test
    fun `la source relue declenche la CI Android, au push comme en pull request`() {
        val workflow = sharedText(WORKFLOW_PATH)
        listOf("push" to "pull_request", "pull_request" to "workflow_dispatch").forEach { (event, next) ->
            val block = workflow.substringAfter("\n  $event:\n").substringBefore("\n  $next:")
            assertWithMessage("$event ne surveille pas $CONSENT_PATH").that(block).contains("- '$CONSENT_PATH'")
        }
    }

    private fun constSet(source: String, name: String): Set<String> {
        val body = source.substringAfter("const $name").substringBefore("]);")
        assertWithMessage("repère $name").that(body).isNotEmpty()
        return Regex("'([\\w.]+)'").findAll(body.substringAfter("new Set<RelationFeature>([")).map { it.groupValues[1] }.toSet()
    }

    private fun input(
        feature: RelationFeature,
        level: RelationLevel = RelationLevel.BLOOD,
        targetMinor: AgeClass = AgeClass.ADULT,
        viewerRole: PlatformRole? = PlatformRole.USER,
        targetRole: PlatformRole? = PlatformRole.USER,
    ): RelationAccessInput = RelationAccessInput(
        viewerId = "a",
        targetId = "b",
        grantedByViewer = level,
        grantedByTarget = level,
        sharesCommunity = false,
        blockedEitherWay = false,
        viewerMinor = AgeClass.ADULT,
        targetMinor = targetMinor,
        viewerRole = viewerRole,
        feature = feature,
        consent = null,
        targetRole = targetRole,
    )
}
