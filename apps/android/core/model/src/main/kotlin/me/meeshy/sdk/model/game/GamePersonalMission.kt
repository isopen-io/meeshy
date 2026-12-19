package me.meeshy.sdk.model.game

import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min

/*
 * La mission personnelle du jour (#9539) : UNE mission par compte et par jour, À CÔTÉ des trois du
 * jour, avec sa plage de trois heures dans le fuseau du compte. MIROIR de
 * `packages/shared/utils/game/personal-mission.ts` et de `GamePersonalMission.swift` (iOS), tenu par
 * `packages/shared/fixtures/reading-modes/personal-mission.vectors.json`.
 *
 * La plage (#21268) commence à une heure pleine du MATIN (6 h à 9 h), du MIDI (11 h à 14 h) ou du SOIR (17 h à 20 h),
 * bornes comprises. Elle se tire D'ABORD ; la mission ensuite, parmi les gabarits que le compte peut réussir dans la
 * plage : son habitude quotidienne (× le `ratio` du gabarit) rapportée à la part de son activité qui tombe dans ces
 * trois heures (3/15 sans histogramme lisible). Un plancher de 1 tient toujours ; l'objectif ne dépasse pas cette
 * capacité. Sans gabarit tenable, le plus facile du tirage, à son plancher. Sans profil, rien n'est mesuré.
 *
 * L'histogramme des heures est une ENTRÉE de la loi, jamais une sortie : seule la plage tirée est
 * servie, au hasard pondéré. `nowMinute` est un PARAMÈTRE : tirée tard, la mission ne retient que
 * des plages où il reste au moins une heure, sinon `null` (jamais une mission déjà manquée).
 */

public enum class PersonalActivity { React, Voice, Chat, Stickers, Attachments, Reply, Comment, Story, Post, Prism }

public data class PersonalMissionInput(
    val userId: String,
    val dayKey: String,
    val level: Int,
    val flameDays: Int,
    /** La minute du jour LOCAL au moment du tirage, 0..1439. */
    val nowMinute: Int,
    /** Vingt-quatre compteurs d'activité par heure locale ; `null` sans historique lisible. */
    val activeHours: List<Double>?,
    /** Un compte par signal d'axe (`axis:…`), qui pèse sur le tirage. */
    val usage: Map<String, Double>,
    val multilingual: Boolean,
    val excludedSignals: Set<String> = emptySet(),
    val profile: MissionProfile? = null,
)

public data class PersonalMissionDraw(val mission: DrawnMission, val startMinute: Int, val endMinute: Int)

public object GamePersonalMissionLaw {

    /** L'emplacement de la mission personnelle : les trois premiers sont ceux du jour. */
    public const val SLOT: Int = 3
    public const val WINDOW_MINUTES: Int = 180
    private const val WINDOW_HOURS = WINDOW_MINUTES / 60

    /** Les douze heures de début permises (matin, midi, soir), dans l'ordre du jour (#21268). */
    public val START_HOURS: List<Int> = (6..9) + (11..14) + (17..20)

    /** Sans histogramme lisible, la part d'une journée active (15 h éveillées) que couvre une plage de 3 h. */
    public const val DEFAULT_WINDOW_SHARE: Double = 3.0 / 15
    private const val EPSILON = 1e-9
    private const val MIN_REMAINING_MINUTES = 60
    private const val MIN_HABIT_SAMPLES = 8

    private data class Entry(val key: String, val tier: MissionDifficulty, val activity: PersonalActivity)

    private val POOL = listOf(
        Entry("react-messages", MissionDifficulty.Easy, PersonalActivity.React),
        Entry("send-voice", MissionDifficulty.Easy, PersonalActivity.Voice),
        Entry("send-texts", MissionDifficulty.Easy, PersonalActivity.Chat),
        Entry("use-stickers", MissionDifficulty.Easy, PersonalActivity.Stickers),
        Entry("send-attachments", MissionDifficulty.Easy, PersonalActivity.Attachments),
        Entry("reply-conversations", MissionDifficulty.Medium, PersonalActivity.Reply),
        Entry("comment-text", MissionDifficulty.Medium, PersonalActivity.Comment),
        Entry("publish-story", MissionDifficulty.Medium, PersonalActivity.Story),
        Entry("publish-post", MissionDifficulty.Medium, PersonalActivity.Post),
        Entry("prism-foreign-messages", MissionDifficulty.Medium, PersonalActivity.Prism),
        Entry("prism-foreign-exchange", MissionDifficulty.Hard, PersonalActivity.Prism),
        Entry("reply-conversations-wide", MissionDifficulty.Hard, PersonalActivity.Reply),
        Entry("publish-posts", MissionDifficulty.Hard, PersonalActivity.Post),
        Entry("voice-comments", MissionDifficulty.Hard, PersonalActivity.Comment),
        Entry("long-chat", MissionDifficulty.Hard, PersonalActivity.Chat),
    )

    /** L'activité que la notification nomme pour ce gabarit (`Chat` hors du pool personnel). */
    public fun activity(templateKey: String): PersonalActivity = POOL.firstOrNull { it.key == templateKey }?.activity ?: PersonalActivity.Chat

    private fun tierOf(level: Int): MissionDifficulty = when {
        level < 10 -> MissionDifficulty.Easy
        level < 30 -> MissionDifficulty.Medium
        else -> MissionDifficulty.Hard
    }

    private fun finite(value: Double?): Double = if (value != null && value.isFinite() && value > 0) value else 0.0

    private fun weightedIndex(rng: GameRandom, weights: List<Double>): Int {
        val total = weights.sum()
        if (total <= 0) return rng.pickIndex(weights.size)
        var ticket = rng.next() * total
        val index = weights.indexOfFirst { w -> ticket -= w; ticket < 0 }
        return if (index == -1) weights.size - 1 else index
    }

    /** Une activité par heure locale, sur 24 cases : les minutes hors de la journée sont ignorées. */
    public fun activeHoursHistogram(minutesOfDay: List<Int>): List<Int> {
        val histogram = IntArray(24)
        minutesOfDay.filter { it in 0 until 1440 }.forEach { histogram[it / 60]++ }
        return histogram.toList()
    }

    private fun defaultHourWeight(hour: Int): Double = when (hour) {
        in 18..21 -> 3.0
        in 12..13 -> 2.0
        else -> 1.0
    }

    private fun habitsKnown(activeHours: List<Double>?): Boolean =
        activeHours != null && activeHours.size == 24 && activeHours.sumOf { finite(it) } >= MIN_HABIT_SAMPLES

    private fun windowHoursOf(startHour: Int): List<Int> = (startHour until startHour + WINDOW_HOURS).toList()

    private fun hourWeights(activeHours: List<Double>?, startHours: List<Int>): List<Double> {
        val known = habitsKnown(activeHours)
        return startHours.map { hour ->
            if (known) 1 + windowHoursOf(hour).sumOf { finite(activeHours?.getOrNull(it)) } else defaultHourWeight(hour)
        }
    }

    /** La part de l'activité du compte qui tombe dans les trois heures d'une plage commençant à [startMinute]. */
    public fun windowShare(activeHours: List<Double>?, startMinute: Int): Double {
        if (activeHours == null || !habitsKnown(activeHours)) return DEFAULT_WINDOW_SHARE
        val total = activeHours.sumOf { finite(it) }
        val inside = windowHoursOf(startMinute / 60).sumOf { finite(activeHours.getOrNull(it)) }
        return inside / total
    }

    /** Ce que le compte fait d'habitude de ce geste pendant la plage ; `null` quand aucune habitude ne le mesure. */
    private fun windowCapacity(template: MissionTemplate, profile: MissionProfile, share: Double): Double? {
        val habit = template.habit ?: return null
        return finite(profile.habits[habit.operation]) * habit.ratio * share
    }

    /** Le plafond d'objectif qu'une plage permet pour ce gabarit : jamais sous le plancher. */
    private fun windowCap(template: MissionTemplate, capacity: Double?): Int =
        max(template.minTarget, if (capacity == null) template.minTarget else floor(capacity + EPSILON).toInt())

    /** Un gabarit tient dans la plage : son plancher ne dépasse pas ce que le compte y fait d'habitude (un geste tient toujours). */
    private fun reachable(template: MissionTemplate, capacity: Double?): Boolean =
        template.minTarget <= 1 || (capacity != null && capacity + EPSILON >= template.minTarget)

    /** Le plus facile du tirage : le plus petit plancher, puis la plus petite base, puis l'ordre du pool. */
    private fun easiest(pool: List<MissionTemplate>): MissionTemplate? =
        pool.fold<MissionTemplate, MissionTemplate?>(null) { best, c ->
            if (best == null || c.minTarget < best.minTarget || (c.minTarget == best.minTarget && c.baseTarget < best.baseTarget)) c else best
        }

    private fun openStartHours(nowMinute: Int): List<Int> =
        START_HOURS.filter { it * 60 + WINDOW_MINUTES - nowMinute >= MIN_REMAINING_MINUTES }

    /** Une plage tient-elle encore aujourd'hui ? À demander AVANT de lire les habitudes du compte. */
    public fun windowStillFits(nowMinute: Int): Boolean = openStartHours(nowMinute).isNotEmpty()

    private fun floorLog2(value: Double): Int = Math.getExponent(value)

    public fun draw(input: PersonalMissionInput): PersonalMissionDraw? {
        val startHours = openStartHours(input.nowMinute)
        if (startHours.isEmpty()) return null

        // La plage d'abord : la mission se choisit parmi celles qui y tiennent.
        val startHour = startHours[
            weightedIndex(GameRandom(GameSeedParts(input.userId, input.dayKey, "personal-window")), hourWeights(input.activeHours, startHours)),
        ]
        val startMinute = startHour * 60
        val share = windowShare(input.activeHours, startMinute)

        val tier = tierOf(input.level)
        val candidates = POOL.filter { it.tier == tier }
            .mapNotNull { entry -> GameMissionCatalog.template(entry.key) }
            .filter { GameMissionLaws.availableFor(it, input.profile) }
        val open = candidates.filter { it.signal !in input.excludedSignals }
        val pool = open.ifEmpty { candidates }

        val profile = input.profile
        val capacityOf = { template: MissionTemplate -> profile?.let { windowCapacity(template, it, share) } }
        val tenable = if (profile == null) pool else pool.filter { reachable(it, capacityOf(it)) }

        val weights = tenable.map { template ->
            if (template.prism) {
                if (input.multilingual) 3.0 else 0.0
            } else {
                1.0 + min(6, floorLog2(1 + finite(input.usage[template.signal])))
            }
        }
        val drawn = tenable.getOrNull(weightedIndex(GameRandom(GameSeedParts(input.userId, input.dayKey, "personal-mission")), weights))
        val picked = drawn ?: easiest(pool) ?: return null

        val targetCap = when {
            profile == null -> null
            drawn == null -> picked.minTarget
            else -> windowCap(picked, capacityOf(picked))
        }
        val mission = GameMissionLaws.drawnMissionOf(picked, tier, input.level, input.flameDays, profile, targetCap).copy(glory = 0)
        return PersonalMissionDraw(mission, startMinute, startMinute + WINDOW_MINUTES)
    }

    /** Début inclus, fin exclue : passé la fin, la mission n'est plus réalisable. */
    public fun isOpen(startsAtMillis: Long, endsAtMillis: Long, nowMillis: Long): Boolean =
        nowMillis >= startsAtMillis && nowMillis < endsAtMillis

    /** Réussie dès qu'elle est faite ; sinon à venir, en cours, ou manquée. */
    public fun state(startsAtMillis: Long, endsAtMillis: Long, completed: Boolean, nowMillis: Long): PersonalMissionState = when {
        completed -> PersonalMissionState.Completed
        nowMillis < startsAtMillis -> PersonalMissionState.Upcoming
        nowMillis < endsAtMillis -> PersonalMissionState.Active
        else -> PersonalMissionState.Missed
    }
}
