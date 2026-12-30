package me.meeshy.sdk.model.lock

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.launch

/**
 * Le pavé de toute feuille de code. Un code se vérifie lentement (#15076) : chaque chiffre s'affiche aussitôt, le code complet
 * se juge ensuite hors du fil principal, et rien d'autre ne se tape d'ici là. Un verdict ne vaut que pour la feuille qui
 * l'attend encore : refermée entre-temps, elle n'ouvre rien.
 */
public class LockPinKeypad(
    oracle: LockPinOracle,
    private val scope: CoroutineScope,
    private val show: (LockPinState) -> Unit,
    private val stillShown: (LockPinState) -> Boolean,
    private val settled: suspend (LockPinResult) -> Unit,
) {
    private val reducer = LockPinReducer(oracle)

    public fun onDigit(state: LockPinState, digit: Int) {
        val typed = reducer.typed(state, digit)
        if (typed == state) return
        show(typed)
        if (!typed.isComplete) return
        scope.launch(start = CoroutineStart.UNDISPATCHED) {
            val result = reducer.settle(typed)
            if (stillShown(typed)) settled(result)
        }
    }

    public fun onDelete(state: LockPinState) {
        if (!state.isComplete) show(reducer.onDelete(state))
    }
}
