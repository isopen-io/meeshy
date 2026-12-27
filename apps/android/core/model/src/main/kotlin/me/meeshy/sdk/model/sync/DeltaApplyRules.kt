package me.meeshy.sdk.model.sync

import me.meeshy.sdk.model.ApiConversation

/**
 * Application d'un delta `/sync` au cache de conversations — miroir de `deltaViaSync` (iOS).
 *
 * L'ordre est la loi : les upserts d'abord, PUIS les sorties (`meta.deletedConversationIds`, tombstones
 * et lignes `isActive=false`). Une conversation à la fois mise à jour et supprimée ailleurs disparaît.
 */
object DeltaApplyRules {

    /** Ce que le delta prouve : il règle la synchro, ou il faut retomber sur le balayage complet. */
    enum class Verdict { SETTLED, FALL_BACK_TO_FULL }

    /**
     * Le résultat d'application : la fusion des lignes maigres, les lignes riches à écrire telles quelles ([listed], celles de
     * `GET /conversations`), et les conversations dont les messages en cache sont à invalider.
     */
    data class Applied(
        val merge: ConversationDeltaRules.Merge,
        val invalidatedMessageIds: List<String>,
        val listed: List<ApiConversation> = emptyList(),
    )

    fun apply(
        existing: Map<String, ApiConversation>,
        rows: List<SyncConversationRow>,
        tombstoneIds: List<String>,
        listed: List<ApiConversation> = emptyList(),
    ): Applied {
        val (closed, live) = listed.partition { it.isActive == false }
        val merge = ConversationDeltaRules.merge(existing, rows, tombstoneIds + closed.map { it.id })
        val gone = merge.removedIds.toHashSet()
        return Applied(merge, invalidatedMessageIds = merge.removedIds, listed = live.filterNot { it.id in gone })
    }

    /**
     * Un drapeau `truncated` (fenêtre coupée) ou un trou n'est JAMAIS pris pour une liste complète :
     * [complete] est faux dans ces cas, et une ligne que la ligne maigre n'explique pas exige la route riche.
     */
    fun verdict(complete: Boolean, hasGap: Boolean, needsRichRefresh: Boolean): Verdict =
        if (complete && !hasGap && !needsRichRefresh) Verdict.SETTLED else Verdict.FALL_BACK_TO_FULL
}
