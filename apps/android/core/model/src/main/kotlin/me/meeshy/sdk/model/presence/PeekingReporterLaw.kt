package me.meeshy.sdk.model.presence

/**
 * « J'épie » (#26259), côté ÉMISSION : la loi qui décide QUAND dire au serveur qu'un aperçu de conversation est à
 * l'écran. Pure, jumelle de [ViewingReporterLaw] : l'émission et la minuterie du renouvellement vivent dans `:sdk-core`.
 *
 * Défiler, écouter, regarder une image n'entrent PAS ici : seuls la fermeture, l'arrière-plan et une vraie entrée dans la
 * conversation ([PeekingInput.Entered]) mettent fin à l'épiage.
 */
public data class PeekingReporterState(
    /** Les aperçus affichés, le plus récent en dernier : c'est lui qui s'annonce. */
    val previews: List<String> = emptyList(),
    val isForeground: Boolean = true,
) {
    val announced: String? get() = previews.lastOrNull().takeIf { isForeground }
}

public sealed interface PeekingInput {
    public data class Shown(val conversationId: String) : PeekingInput
    public data class Hidden(val conversationId: String) : PeekingInput

    /** Le lecteur a agi dans la conversation : il n'épie plus, même si l'aperçu reste affiché. */
    public data class Entered(val conversationId: String) : PeekingInput
    public data class Foreground(val isForeground: Boolean) : PeekingInput

    /** Le battement, ou une (re)connexion : redire l'aperçu affiché. */
    public data object Renewed : PeekingInput
}

public sealed interface PeekingCommand {
    public val conversationId: String

    public data class Start(override val conversationId: String) : PeekingCommand
    public data class Stop(override val conversationId: String) : PeekingCommand
}

public data class PeekingStep(val state: PeekingReporterState, val commands: List<PeekingCommand> = emptyList())

public object PeekingReporterLaw {

    public fun reduce(state: PeekingReporterState, input: PeekingInput): PeekingStep = when (input) {
        is PeekingInput.Shown ->
            if (input.conversationId.isEmpty()) PeekingStep(state)
            else transition(state, state.copy(previews = state.previews + input.conversationId))
        is PeekingInput.Hidden -> transition(state, state.copy(previews = state.previews.withoutLast(input.conversationId)))
        is PeekingInput.Entered -> transition(state, state.copy(previews = state.previews - setOf(input.conversationId)))
        is PeekingInput.Foreground -> transition(state, state.copy(isForeground = input.isForeground))
        PeekingInput.Renewed -> PeekingStep(state, listOfNotNull(state.announced?.let(PeekingCommand::Start)))
    }

    private fun List<String>.withoutLast(id: String): List<String> =
        lastIndexOf(id).let { last -> filterIndexed { index, _ -> index != last } }

    private fun transition(before: PeekingReporterState, after: PeekingReporterState): PeekingStep {
        val was = before.announced
        val now = after.announced
        if (was == now) return PeekingStep(after)
        return PeekingStep(after, listOfNotNull(was?.let(PeekingCommand::Stop), now?.let(PeekingCommand::Start)))
    }
}
