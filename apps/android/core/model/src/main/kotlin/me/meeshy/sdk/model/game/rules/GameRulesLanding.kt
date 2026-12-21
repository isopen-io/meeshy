package me.meeshy.sdk.model.game.rules

/**
 * Où le lecteur d'écran se pose quand le carnet s'ouvre à une cible (iOS `GameRulesLanding`, #22021) : sur l'entrée d'un
 * concept, puis sur une section, puis sur une règle — l'ordre dans lequel le carnet défile. Une ouverture déjà posée
 * ([onOpening] avec `landed`) ne se rejoue pas : revenir au carnet ne refait ni le défilement, ni la pose. La section
 * est le type de l'hôte ([S]), qui nomme lui-même ses sections.
 */
public sealed interface GameRulesLanding<out S> {
    /** Une règle ou une entrée du glossaire visée se teinte un instant ; une section, non. */
    public val tinted: Boolean

    public data class Section<out S>(val section: S) : GameRulesLanding<S> {
        override val tinted: Boolean get() = false
    }

    public data class Rule(val index: Int) : GameRulesLanding<Nothing> {
        override val tinted: Boolean get() = true
    }

    public data class Concept(val key: GlossaryKey) : GameRulesLanding<Nothing> {
        override val tinted: Boolean get() = true
    }

    public companion object {
        /** Le focus se pose une fois le défilement terminé : donné pendant la montée de la page, il se perdrait. */
        public const val AFTER_SCROLL_MILLIS: Int = GameRulesFocus.SCROLL_MILLIS

        public fun <S> onOpening(rule: Int?, section: S?, concept: GlossaryKey?, landed: Boolean): GameRulesLanding<S>? {
            if (landed) return null
            if (concept != null) return Concept(concept)
            if (section != null) return Section(section)
            return rule?.let(::Rule)
        }
    }
}
