package me.meeshy.core.database.entity

import androidx.room.Entity
import androidx.room.PrimaryKey

/**
 * Une suggestion d'ami du jour en cache, pour peindre à froid (ARCHITECTURE.md §4 ; ADR-004 — Room
 * est la source). La sélection de `GET /directory/suggestions` (#21314) se rend depuis ces lignes
 * avant tout appel réseau.
 *
 * Chaque ligne porte la charge sérialisée d'un [me.meeshy.sdk.model.friend.FriendSuggestion] et un
 * [sortIndex] qui garde l'ordre EXACT servi par la passerelle (le classement reste côté serveur,
 * jamais recalculé en SQL) ; le DAO trie dessus. [cachedAt] date le cache.
 */
@Entity(tableName = "discover_suggestions")
public data class SuggestionEntity(
    @PrimaryKey val userId: String,
    val payload: String,
    val sortIndex: Int,
    val cachedAt: Long,
)
