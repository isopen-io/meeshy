package me.meeshy.sdk.socket

/** A single side effect the realtime layer must perform on a session transition. */
enum class RealtimeCommand {
    /** Open (or re-open) the Socket.IO connection so a fresh socket exists. */
    Connect,

    /** Register every feature socket manager's listeners on the live socket. */
    Attach,

    /** Tear the socket down (logout / account switch). */
    Disconnect,
}

/**
 * Pure decision for how the realtime socket layer reacts to a change in the
 * authenticated-session state.
 *
 * Owns two invariants so no caller re-derives them:
 *
 * - **Ordering.** The gateway speaks right after `authenticated` (presence snapshot, unread counts), and nothing replays
 *   those frames: a sign-in yields [RealtimeCommand.Attach] *before* [RealtimeCommand.Connect] (#26647).
 *   [SocketManager.on] keeps the listeners and puts them on the socket before it connects.
 * - **Edge-only.** We act solely on a genuine authenticated ⇄ unauthenticated
 *   transition — never re-connecting an already-live session (which would
 *   double-register every listener on the same socket and duplicate every
 *   inbound event) nor re-disconnecting an already-dead one.
 *
 * [SocketManager.disconnect] forgets the listeners, so [RealtimeCommand.Attach] is paired with **every** connect: a
 * logout → login cycle re-attaches before the second connect.
 */
object RealtimeLifecyclePlan {
    fun commandsFor(wasAuthenticated: Boolean, isAuthenticated: Boolean): List<RealtimeCommand> = when {
        !wasAuthenticated && isAuthenticated -> listOf(RealtimeCommand.Attach, RealtimeCommand.Connect)
        wasAuthenticated && !isAuthenticated -> listOf(RealtimeCommand.Disconnect)
        else -> emptyList()
    }
}
