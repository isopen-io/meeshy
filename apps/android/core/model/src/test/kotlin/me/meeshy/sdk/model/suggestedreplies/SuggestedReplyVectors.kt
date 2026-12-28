package me.meeshy.sdk.model.suggestedreplies

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import me.meeshy.sdk.testutil.SharedFixtures
import me.meeshy.sdk.testutil.stringList
import me.meeshy.sdk.testutil.stringOrNull

/**
 * Le dépouillement des vecteurs `packages/shared/fixtures/suggested-replies/{situation,plan,context,output,prompt}.vectors.json`, forme
 * `{ "_doc", "cases": [{ "_label", "input", "expected" }] }`. Un champ absent prend le défaut du type TS
 * (`kind` texte, `nature` ordinaire, booléens faux, textes, langues, échéances et durées nuls, témoin vide).
 */
internal object SuggestedReplyVectors {

    data class Case(val label: String, val input: JsonObject, val expected: JsonElement?)

    fun cases(name: String): List<Case> {
        val file = "suggested-replies/$name.vectors.json"
        val cases = SharedFixtures.root(file)["cases"] as? JsonArray ?: error("$file : clé `cases` absente")
        return cases.map { element ->
            val case = element.jsonObject
            Case(
                label = case.stringOrNull("_label") ?: error("$file : un cas sans _label"),
                input = case["input"]?.jsonObject ?: error("$file : un cas sans input"),
                expected = case["expected"],
            )
        }
    }

    fun item(json: JsonObject): SuggestedReplyThreadItem = SuggestedReplyThreadItem(
        id = json.stringOrNull("id") ?: error("élément sans id"),
        role = SuggestedReplyRole.fromWire(json.stringOrNull("role")) ?: error("rôle inconnu : ${json["role"]}"),
        speaker = json.stringOrNull("speaker") ?: error("élément sans speaker"),
        text = json.stringOrNull("text"),
        language = json.stringOrNull("language"),
        kind = json.stringOrNull("kind")?.let { SuggestedReplyItemKind.fromWire(it) ?: error("genre inconnu : $it") }
            ?: SuggestedReplyItemKind.Text,
        durationSeconds = json.number("durationSeconds")?.doubleOrNull,
        nature = json.stringOrNull("nature")?.let { SuggestedReplyNature.fromWire(it) ?: error("nature inconnue : $it") }
            ?: SuggestedReplyNature.Ordinary,
        blurred = json.flag("blurred"),
        endToEnd = json.flag("endToEnd"),
        deleted = json.flag("deleted"),
        expiresAt = json.number("expiresAt")?.longOrNull,
        addressesMe = json.flag("addressesMe"),
    )

    fun items(json: JsonObject): List<SuggestedReplyThreadItem> =
        json["items"]?.jsonArray?.map { item(it.jsonObject) }.orEmpty()

    fun witness(json: JsonObject): SuggestedReplyWitness {
        val witness = json["witness"] as? JsonObject ?: return SuggestedReplyWitness()
        return SuggestedReplyWitness(
            displayed = witness.stringList("displayed").toSet(),
            revealed = witness.stringList("revealed").toSet(),
            opened = witness.stringList("opened").toSet(),
            decrypted = witness.stringList("decrypted").toSet(),
        )
    }

    fun planInput(json: JsonObject): SuggestedRepliesPlanInput = SuggestedRepliesPlanInput(
        items = items(json),
        witness = witness(json),
        now = json.number("now")?.longOrNull ?: error("plan sans now"),
        readerLanguage = json.stringOrNull("readerLanguage"),
        enabled = json.flag("enabled"),
        composerEmpty = json.flag("composerEmpty"),
        anchorDisplayed = json.flag("anchorDisplayed"),
        readOnly = json.flag("readOnly"),
        isGroup = json.flag("isGroup"),
        activeMembers = json.number("activeMembers")?.intOrNull ?: 0,
    )

    fun candidate(json: JsonElement): SuggestedReplyCandidate {
        val candidate = json.jsonObject
        return SuggestedReplyCandidate(stance = candidate.stringOrNull("stance"), text = candidate.stringOrNull("text"))
    }

    fun reply(json: JsonElement): SuggestedReply {
        val reply = json.jsonObject
        return SuggestedReply(
            stance = SuggestedReplyStance.fromWire(reply.stringOrNull("stance")) ?: error("posture inconnue : ${reply["stance"]}"),
            text = reply.stringOrNull("text") ?: error("réponse sans texte"),
        )
    }

    fun context(json: JsonObject): SuggestedReplyContext = SuggestedReplyContext(
        entries = json["entries"]?.jsonArray?.map { entry ->
            val value = entry.jsonObject
            SuggestedReplyContextEntry(
                speaker = value.stringOrNull("speaker") ?: error("entrée sans locuteur"),
                text = value.stringOrNull("text") ?: error("entrée sans texte"),
                language = value.stringOrNull("language"),
            )
        }.orEmpty(),
        protectedIds = json.stringList("protectedIds"),
        expiresAt = json.number("expiresAt")?.longOrNull,
        styleExamples = json.stringList("styleExamples"),
    )

    private fun JsonObject.flag(key: String): Boolean = number(key)?.booleanOrNull ?: false

    private fun JsonObject.number(key: String) = this[key]?.takeUnless { it is JsonNull }?.jsonPrimitive
}
