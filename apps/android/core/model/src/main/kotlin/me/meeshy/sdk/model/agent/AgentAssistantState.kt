package me.meeshy.sdk.model.agent

import kotlinx.serialization.Serializable

@Serializable
data class AgentQuota(val limit: Int, val remaining: Int)

/**
 * Ce que `GET /me/agent` rend, et que chaque geste de cette famille rend aussi (#24284) : l'écran n'a jamais à deviner.
 * [available], [granted], [policyVersion], [quota] et [settings] n'ont pas de valeur par défaut : un accord illisible fait
 * échouer la lecture. Contrat : `packages/shared/types/agent-assistant.ts`.
 */
@Serializable
data class AgentAssistantState(
    /** `false` : l'agent ne peut pas répondre en ce moment (coupé par l'administration, ou service absent). */
    val available: Boolean,
    /** Le sous-traitant d'IA qui lira les messages, dit AVANT l'accord ; `null` si inconnu. */
    val provider: String? = null,
    val granted: Boolean,
    /** La version de politique qu'un accord doit citer. */
    val policyVersion: String,
    /** Le tête-à-tête avec l'agent ; `null` tant que la personne ne l'a pas activé, ou après « Oublier ». */
    val conversationId: String? = null,
    val quota: AgentQuota,
    val settings: AgentSettings,
)

/** Ce que la passerelle a répondu à un geste, lu par son code, jamais par sa phrase. */
sealed interface AgentGestureOutcome {
    data class Saved(val state: AgentAssistantState) : AgentGestureOutcome

    /** L'accord portait sur un texte qui n'est plus en vigueur : il se relit avant de valoir. */
    data object PolicyChanged : AgentGestureOutcome

    /** L'agent ne peut pas répondre : rien n'a été activé. */
    data object Unavailable : AgentGestureOutcome

    /** Un autre geste est en cours sur cet agent. */
    data object Busy : AgentGestureOutcome
    data object TooManyRequests : AgentGestureOutcome
    data object Failed : AgentGestureOutcome
}
