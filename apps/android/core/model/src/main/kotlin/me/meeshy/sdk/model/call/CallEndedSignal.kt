package me.meeshy.sdk.model.call

/**
 * The identity-carrying decode of an inbound teardown frame (`call:ended` /
 * `call:missed` / `call:force-leave`): the id of the call that ended plus the
 * [CallEvent] the [CallStateMachine] reduces **iff** that id is the *active*
 * call's — or of the `call:already-answered` cession ([answeredElsewhere]) — or
 * the stop push of a refusal made on another device ([declinedElsewhere]).
 *
 * Why identity matters. The gateway fans a `call:ended` out to every member USER
 * room, so a busy user (one call active, a second ringing as a call-waiting
 * banner) receives the *waiting* call's teardown too. The FSM-facing
 * [CallSignalMapper.map] deliberately discards identity, so folding its
 * [CallEvent.RemoteHangUp] / [CallEvent.RingTimeout] blindly into the active FSM
 * would tear the **wrong** call down. This signal keeps the id alongside the
 * event so the consumer can gate the FSM teardown on the active call's id and
 * merely dismiss the banner when the *waiting* call's id ends.
 */
data class CallEndedSignal(
    val callId: String,
    val event: CallEvent,
    /**
     * `call:already-answered`: another device of the account took [callId]. Not a teardown — the call lives on
     * there — so the consumer yields by [CallResumePolicy.yieldsToAlreadyAnswered] (a held call only when [event] is
     * [CallEvent.ContinuedElsewhere]) and emits nothing on the wire.
     */
    val answeredElsewhere: Boolean = false,
    /**
     * `call_cancel` push with `reason=declined_elsewhere` (#25581): another device of the account refused [callId].
     * The consumer yields only a call still ringing here, ends it as rejected and emits nothing on the wire. The
     * socket's `call:ended` `rejected` on an incoming ring takes the same path ([CallResumePolicy.isDeclineFromMyAccount]).
     */
    val declinedElsewhere: Boolean = false,
)
