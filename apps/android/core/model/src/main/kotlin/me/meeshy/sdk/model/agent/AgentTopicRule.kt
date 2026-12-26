package me.meeshy.sdk.model.agent

/** Un centre d'intérêt ou un sujet à éviter, tel que la passerelle l'accepte. Le refus se dit avant l'envoi. */
object AgentTopicRule {
    const val MAX_LENGTH: Int = 60
    const val MAX_COUNT: Int = 10

    private val refused = setOf(CharCategory.CONTROL, CharCategory.LINE_SEPARATOR, CharCategory.PARAGRAPH_SEPARATOR)

    /** Le sujet nettoyé, ou `null` s'il serait refusé (vide, trop long, caractère de contrôle ou saut de ligne). */
    fun cleaned(raw: String): String? = raw.trim().takeIf { topic ->
        topic.isNotEmpty() && topic.length <= MAX_LENGTH && topic.none { it.category in refused }
    }

    /** La liste avec ce sujet de plus ; `null` quand il est refusé, déjà là ou que la liste est pleine. */
    fun adding(raw: String, topics: List<String>): List<String>? {
        if (topics.size >= MAX_COUNT) return null
        val topic = cleaned(raw) ?: return null
        return if (topics.any { it.equals(topic, ignoreCase = true) }) null else topics + topic
    }
}
