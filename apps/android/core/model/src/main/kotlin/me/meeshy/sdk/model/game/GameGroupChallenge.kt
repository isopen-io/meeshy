package me.meeshy.sdk.model.game

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import me.meeshy.sdk.model.conversationinfo.ConversationTypeKind

/**
 * LE DÉFI DE GROUPE DE LA SEMAINE (#17380, #21062 ; client Android #21074) — iso de `GameGroupChallenge.swift`
 * (SDK iOS, #21073), donc miroir de `packages/shared/types/game-group-challenge.ts` (le contrat) et de
 * `apps/web/src/lib/view/group-challenge.ts` (la loi d'affichage). La loi du tirage, des cibles et des refus vit dans
 * `packages/shared/utils/game/group-challenge.ts` et la passerelle l'applique : ce client lit, choisit, et ne recompte
 * rien.
 *
 * Ce qui se sert ne nomme ni ne date personne : ni qui a choisi, ni quand.
 */
public data class GroupChallengeOffer(val key: String, val partTarget: Int, val commonTarget: Int)

/**
 * L'avancée du défi retenu (#21212, iso de `GroupChallengeProgress` iOS #21193, servie depuis #21145) : le total du
 * groupe, MA part, la cible commune, fini ou non, et le signe d'un contributeur d'un défi fini. Ni part d'autrui, ni
 * classement, ni heure.
 */
public data class GroupChallengeProgress(
    val total: Int,
    val mine: Int,
    val commonTarget: Int,
    val done: Boolean,
    val sign: Boolean,
)

/**
 * `group-challenge:progressed` (#21222, Android #21257) — miroir de `GroupChallengeProgressedEventData`
 * (`packages/shared/types/game-group-challenge.ts`) : le défi de la semaine vient d'avancer dans cette conversation.
 * Une invalidation pure, émise dans la room de la conversation : ni nom, ni part, ni heure. La fiche ouverte relit sa
 * semaine, qui sert MA part ; [target] est `null` pour une charge sans conversation, qui s'écarte.
 */
@Serializable
public data class GroupChallengeProgressedEvent(val conversationId: String = "", val weekKey: String = "") {
    val target: String? get() = conversationId.takeIf { it.isNotBlank() }
}

/**
 * La semaine du défi d'une conversation de groupe. Une proposition illisible est ÉCARTÉE ; une semaine sans clé, sans
 * drapeau, ou dont le défi choisi est illisible, est illisible ([parse] rend `null`). Une avancée illisible est
 * ABSENTE : elle seule s'efface (une passerelle d'avant #21145 n'en sert pas).
 */
public data class GroupChallengeWeek(
    val weekKey: String,
    /** Un groupe d'au moins trois membres actifs : le seuil reste au serveur, le client ne le recompte pas. */
    val eligible: Boolean,
    val proposals: List<GroupChallengeOffer>,
    val chosen: GroupChallengeOffer?,
    /** `null` sans défi retenu, d'une passerelle d'avant #21145, ou illisible. */
    val progress: GroupChallengeProgress? = null,
) {
    public companion object {
        public fun parse(text: String?): GroupChallengeWeek? = readGamePayload(text) { obj ->
            GroupChallengeWeek(
                weekKey = obj.reqString("weekKey"),
                eligible = obj.reqBool("eligible"),
                proposals = (obj["proposals"] as? JsonArray).orEmpty().mapNotNull { (it as? JsonObject)?.let(::offerOrNull) },
                chosen = obj.nullableObject("chosen")?.let { offerOrNull(it) ?: throw GameParseException("chosen") },
                progress = (obj["progress"] as? JsonObject)?.let(::progressOrNull),
            )
        }

        private fun progressOrNull(obj: JsonObject): GroupChallengeProgress? = runCatching {
            GroupChallengeProgress(
                total = obj.reqInt("total").also { if (it < 0) throw GameParseException("total") },
                mine = obj.reqInt("mine").also { if (it < 0) throw GameParseException("mine") },
                commonTarget = obj.reqInt("commonTarget").also { if (it < 0) throw GameParseException("commonTarget") },
                done = obj.reqBool("done"),
                sign = obj.reqBool("sign"),
            )
        }.getOrNull()

        private fun offerOrNull(obj: JsonObject): GroupChallengeOffer? = runCatching {
            GroupChallengeOffer(
                key = obj.reqString("key").also { if (it.isEmpty()) throw GameParseException("key") },
                partTarget = obj.reqInt("partTarget").also { if (it < 0) throw GameParseException("partTarget") },
                commonTarget = obj.reqInt("commonTarget").also { if (it < 0) throw GameParseException("commonTarget") },
            )
        }.getOrNull()
    }
}

/** Pourquoi un choix est refusé — la `reason` que la passerelle pose sous `GROUP_CHALLENGE_NOT_ALLOWED`. */
public enum class GroupChallengeRefusal(public val wire: String) {
    /** Aussi pour une conversation inconnue : rien ne dit qu'elle existe. */
    NOT_MEMBER("not-member"),
    NOT_A_GROUP("not-a-group"),
    ALREADY_CHOSEN("already-chosen"),
    NOT_OFFERED("not-offered"),
    ;

    public companion object {
        /**
         * Le code de refus, hors de [GameErrorCode] : le contrat le tient dans sa propre table
         * (`GAME_GROUP_CHALLENGE_ERROR_CODES`), que les témoins de parité des codes ne comparent pas.
         */
        public const val ERROR_CODE: String = "GROUP_CHALLENGE_NOT_ALLOWED"

        public fun fromWire(raw: String?): GroupChallengeRefusal? = entries.firstOrNull { it.wire == raw }
    }
}

/**
 * Ce qu'un choix qui échoue dit : un refus du défi (avec sa raison, `null` si ce client ne la connaît pas), ou tout
 * autre échec (réseau, 5xx, refus d'un autre code).
 */
public sealed interface GroupChallengeChoiceFailure {
    public data class Refused(val reason: GroupChallengeRefusal?) : GroupChallengeChoiceFailure

    public data object Other : GroupChallengeChoiceFailure

    public companion object {
        private const val CONFLICT = 409

        /**
         * Lit le corps BRUT d'une réponse refusée. La passerelle pose la raison sous `details.reason`
         * (`runGameWrite`) ; une raison posée à la racine se lit aussi.
         */
        public fun of(httpStatus: Int, body: String?): GroupChallengeChoiceFailure {
            if (httpStatus != CONFLICT || body.isNullOrBlank()) return Other
            val root = runCatching { Json.parseToJsonElement(body) }.getOrNull() as? JsonObject ?: return Other
            if (root.optString("code") != GroupChallengeRefusal.ERROR_CODE) return Other
            val reason = root.optObject("details")?.optString("reason") ?: root.optString("reason")
            return Refused(GroupChallengeRefusal.fromWire(reason))
        }
    }
}

/** `POST /me/game/group-challenges/:conversationId/choose` : l'intention, et la clé du défi touché. */
@Serializable
public data class GroupChallengeChooseRequest(val requestId: String, val templateKey: String)

/** L'avancée telle qu'elle se montre sous le défi choisi : le groupe et MA part, chacun contre sa cible. */
public data class GroupChallengeProgressView(
    val total: Int,
    val commonTarget: Int,
    val mine: Int,
    val partTarget: Int,
    /** La part remplie de la barre commune, entre 0 et 1. */
    val ratio: Double,
    val done: Boolean,
    /** Le signe d'un contributeur, et seulement d'un défi fini. */
    val sign: Boolean,
)

/**
 * Ce que la section « Défi du groupe » montre : rien, les défis proposés, ou celui que le groupe a choisi et son
 * avancée (`null` d'une passerelle qui ne la sert pas : le défi garde alors sa ligne de cibles).
 */
public sealed interface GroupChallengeView {
    public data object Hidden : GroupChallengeView

    public data class Choose(val proposals: List<GroupChallengeOffer>) : GroupChallengeView

    public data class Chosen(val offer: GroupChallengeOffer, val progress: GroupChallengeProgressView? = null) : GroupChallengeView
}

/** La loi d'affichage, pure : le miroir de `GameGroupChallengeLaw` (iOS) et de `group-challenge.ts` (web). */
public object GameGroupChallengeLaw {
    /**
     * Les genres que la passerelle tient pour un groupe (`GROUP_CONVERSATION_TYPES` de `GroupChallengeService`). Un
     * type inconnu se lit [ConversationTypeKind.GROUP] côté fiche : la passerelle, qui fait foi, le dit inéligible.
     */
    public val GROUP_KINDS: Set<ConversationTypeKind> = setOf(ConversationTypeKind.GROUP, ConversationTypeKind.PUBLIC)

    /** Les clés de `GROUP_CHALLENGE_TEMPLATES` : un défi qu'un serveur plus récent servirait garde un nom générique. */
    public val NAMED_TEMPLATES: List<String> = listOf("group-messages", "group-voice", "group-reactions", "group-prism")

    /** On ne DEMANDE la semaine qu'à un membre inscrit, jeu visible, dans une conversation de groupe déjà lue. */
    public fun mayAsk(kind: ConversationTypeKind?, signedIn: Boolean, gameHidden: Boolean): Boolean =
        signedIn && !gameHidden && kind in GROUP_KINDS

    /**
     * Le groupe a choisi ⇒ ce défi, même s'il est passé sous trois membres depuis : un choix tient toute la semaine.
     * Sinon ses défis proposés, s'il est éligible et qu'il y en a.
     */
    public fun view(week: GroupChallengeWeek?): GroupChallengeView {
        if (week == null) return GroupChallengeView.Hidden
        week.chosen?.let { chosen ->
            return GroupChallengeView.Chosen(chosen, week.progress?.let { progressView(it, partTarget = chosen.partTarget) })
        }
        if (!week.eligible || week.proposals.isEmpty()) return GroupChallengeView.Hidden
        return GroupChallengeView.Choose(week.proposals)
    }

    /**
     * L'avancée du défi retenu, telle qu'elle se montre. Personne n'est nommé : aucune part d'autrui n'est servie, donc
     * aucune ne peut se montrer ; le signe ne paraît qu'à qui a contribué, et seulement d'un défi fini.
     */
    public fun progressView(progress: GroupChallengeProgress, partTarget: Int): GroupChallengeProgressView {
        val ratio = when {
            progress.commonTarget > 0 -> minOf(1.0, progress.total.toDouble() / progress.commonTarget.toDouble())
            progress.done -> 1.0
            else -> 0.0
        }
        return GroupChallengeProgressView(
            total = progress.total,
            commonTarget = progress.commonTarget,
            mine = progress.mine,
            partTarget = partTarget,
            ratio = ratio,
            done = progress.done,
            sign = progress.done && progress.sign,
        )
    }

    /**
     * Le choix appliqué AVANT la réponse : le défi touché, avec les cibles que la semaine servie porte déjà, et une
     * avancée à zéro — un geste ne compte qu'une fois le défi retenu. Une clé hors des proposés ne change rien.
     */
    public fun withChosen(week: GroupChallengeWeek, templateKey: String): GroupChallengeWeek {
        val touched = week.proposals.firstOrNull { it.key == templateKey } ?: return week
        return week.copy(
            chosen = touched,
            progress = GroupChallengeProgress(total = 0, mine = 0, commonTarget = touched.commonTarget, done = false, sign = false),
        )
    }

    /** La clé connue d'un défi, ou `null` pour un défi que ce client ne sait pas nommer. */
    public fun namedTemplate(key: String): String? = key.takeIf { it in NAMED_TEMPLATES }
}
