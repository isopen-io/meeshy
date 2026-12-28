package me.meeshy.sdk.model.presence

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** « J'épie » (#26259), côté émission : l'aperçu s'annonce tant qu'il est à l'écran, au premier plan. */
class PeekingReporterLawTest {

    private fun run(vararg inputs: PeekingInput, from: PeekingReporterState = PeekingReporterState()): Pair<PeekingReporterState, List<PeekingCommand>> {
        var state = from
        val commands = inputs.flatMap { input ->
            val step = PeekingReporterLaw.reduce(state, input)
            state = step.state
            step.commands
        }
        return state to commands
    }

    @Test
    fun `l'apercu affiche s'annonce, l'apercu ferme s'arrete`() {
        val (state, commands) = run(PeekingInput.Shown("c1"), PeekingInput.Hidden("c1"))
        assertThat(commands).containsExactly(PeekingCommand.Start("c1"), PeekingCommand.Stop("c1")).inOrder()
        assertThat(state.announced).isNull()
    }

    @Test
    fun `l'arriere-plan arrete, le retour reannonce si l'apercu est encore la`() {
        val (_, commands) = run(PeekingInput.Shown("c1"), PeekingInput.Foreground(false), PeekingInput.Foreground(true))
        assertThat(commands)
            .containsExactly(PeekingCommand.Start("c1"), PeekingCommand.Stop("c1"), PeekingCommand.Start("c1")).inOrder()
    }

    @Test
    fun `un apercu ouvert en arriere-plan ne s'annonce qu'au retour`() {
        val (state, commands) = run(PeekingInput.Foreground(false), PeekingInput.Shown("c1"))
        assertThat(commands).isEmpty()
        assertThat(run(PeekingInput.Foreground(true), from = state).second).containsExactly(PeekingCommand.Start("c1"))
    }

    @Test
    fun `le battement et la reconnexion reannoncent l'apercu affiche, et rien sans apercu`() {
        val (state, _) = run(PeekingInput.Shown("c1"))
        assertThat(run(PeekingInput.Renewed, from = state).second).containsExactly(PeekingCommand.Start("c1"))
        assertThat(run(PeekingInput.Renewed).second).isEmpty()
    }

    @Test
    fun `y ecrire met fin a l'epiage, la fermeture ne redit rien`() {
        val (_, commands) = run(PeekingInput.Shown("c1"), PeekingInput.Entered("c1"), PeekingInput.Renewed, PeekingInput.Hidden("c1"))
        assertThat(commands).containsExactly(PeekingCommand.Start("c1"), PeekingCommand.Stop("c1")).inOrder()
    }

    @Test
    fun `le dernier apercu affiche est annonce, le precedent reprend a sa fermeture`() {
        val (_, commands) = run(PeekingInput.Shown("c1"), PeekingInput.Shown("c2"), PeekingInput.Hidden("c2"))
        assertThat(commands).containsExactly(
            PeekingCommand.Start("c1"),
            PeekingCommand.Stop("c1"),
            PeekingCommand.Start("c2"),
            PeekingCommand.Stop("c2"),
            PeekingCommand.Start("c1"),
        ).inOrder()
    }

    @Test
    fun `deux apercus de la meme conversation n'en font qu'un`() {
        val (_, commands) = run(PeekingInput.Shown("c1"), PeekingInput.Shown("c1"), PeekingInput.Hidden("c1"))
        assertThat(commands).containsExactly(PeekingCommand.Start("c1"))
    }

    @Test
    fun `un identifiant vide ne s'annonce pas`() {
        assertThat(run(PeekingInput.Shown("")).second).isEmpty()
    }
}
