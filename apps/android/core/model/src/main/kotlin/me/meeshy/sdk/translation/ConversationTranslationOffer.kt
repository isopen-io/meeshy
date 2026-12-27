package me.meeshy.sdk.translation

import me.meeshy.sdk.model.conversationoptions.ConversationTranslationChoice

/**
 * L'offre « Toujours traduire cette conversation » (loi 5, #26427), et ce qu'elle devient.
 *
 * Miroir de `packages/shared/utils/conversation-translation-offer.ts`, qui fait foi ; vecteurs
 * `fixtures/reading-modes/conversation-translation-offer.vectors.json`. Elle paraît UNE fois par
 * conversation, dans la bande au-dessus du champ de saisie, quand tout est vrai : une deuxième suite
 * vient d'être traduite à la demande pendant la visite, la conversation hérite et le compte ne traduit
 * pas déjà, elle n'y a jamais paru, et un moteur a le droit de traduire. Un refus du moteur ne la marque
 * pas comme montrée.
 *
 * La loi ne garde aucune mémoire et ne lit aucune horloge : l'hôte lui remet le compte des suites, la
 * mémoire « déjà montrée » de la conversation et l'instant de chaque geste. Aucun écran ne décide lui-même.
 */
sealed interface ConversationTranslationOffer {
    data object None : ConversationTranslationOffer
    data object Offer : ConversationTranslationOffer

    /** « Cette conversation est traduite · Annuler », jusqu'à [untilMillis] exclu. */
    data class Confirmation(val untilMillis: Long) : ConversationTranslationOffer

    data class Input(
        /** Les suites DISTINCTES traduites par un geste du lecteur pendant cette visite ; revenir à l'original ne décompte pas. */
        val translatedSuites: Int,
        val conversationDisplay: TranslationDisplay.Setting,
        val accountDisplay: TranslationDisplay.Setting,
        /** La mémoire de l'hôte, par conversation : l'offre y a déjà paru. */
        val wasShown: Boolean,
        /** Ce que la loi du moteur rend pour une langue PAS ENCORE disponible. */
        val engine: TranslationEngineDecision,
    )

    sealed interface Event {
        /** Une suite vient d'être traduite à la demande. */
        data class SuiteTranslated(val input: Input) : Event

        /** Le réglage de la conversation ou du compte a changé, ici ou ailleurs. */
        data class SettingsChanged(
            val conversationDisplay: TranslationDisplay.Setting,
            val accountDisplay: TranslationDisplay.Setting,
        ) : Event

        data class Activate(val atMillis: Long) : Event
        data class Undo(val atMillis: Long) : Event

        /** On écrit, on envoie, on quitte le fil, on ferme la bande. */
        data object Typed : Event
        data object Sent : Event
        data object Left : Event
        data object Closed : Event

        data class Tick(val atMillis: Long) : Event
    }

    data class Step(
        val state: ConversationTranslationOffer,
        /** Ce que l'hôte écrit dans le réglage de la conversation, avec retour immédiat ; `null` : rien. */
        val write: ConversationTranslationChoice? = null,
        /** L'offre vient de paraître : l'hôte la retient pour cette conversation, elle n'y reviendra pas. */
        val marksShown: Boolean = false,
    )

    companion object {
        const val MINIMUM_SUITES = 2
        const val CONFIRMATION_MS: Long = 5_000

        fun offers(input: Input): Boolean =
            !input.wasShown && input.translatedSuites >= MINIMUM_SUITES &&
                leavesRoom(input.conversationDisplay, input.accountDisplay) && input.engine.mayRequest

        /**
         * Ce que devient l'offre après un événement. Un événement qu'un état n'attend pas le laisse tel
         * quel. « Annuler » ne vaut que pendant la confirmation : à l'échéance, elle est déjà partie et le
         * réglage reste.
         */
        fun step(state: ConversationTranslationOffer, event: Event): Step = when (event) {
            Event.Typed, Event.Sent, Event.Left, Event.Closed -> Step(None)
            is Event.SuiteTranslated ->
                if (state is None && offers(event.input)) Step(Offer, marksShown = true) else Step(state)
            is Event.SettingsChanged ->
                if (state is Offer && !leavesRoom(event.conversationDisplay, event.accountDisplay)) Step(None) else Step(state)
            is Event.Activate ->
                if (state is Offer) {
                    Step(Confirmation(event.atMillis + CONFIRMATION_MS), ConversationTranslationChoice.TRANSLATED)
                } else {
                    Step(state)
                }
            is Event.Undo ->
                if (state is Confirmation) {
                    Step(None, ConversationTranslationChoice.INHERIT.takeIf { event.atMillis < state.untilMillis })
                } else {
                    Step(state)
                }
            is Event.Tick ->
                if (state is Confirmation && event.atMillis >= state.untilMillis) Step(None) else Step(state)
        }

        private fun leavesRoom(conversationDisplay: TranslationDisplay.Setting, accountDisplay: TranslationDisplay.Setting): Boolean {
            val (mode, reason) = TranslationDisplay.mode(conversationDisplay, accountDisplay)
            return reason != TranslationDisplay.Reason.CONVERSATION && mode != TranslationDisplay.Mode.TRANSLATED
        }
    }
}
