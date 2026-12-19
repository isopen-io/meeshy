package me.meeshy.sdk.model.relation

import java.time.Instant
import kotlin.math.ceil
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * `SharedLocationServedArrival` (#24706, #24710) : dans combien de temps la personne arrive, et à quelle distance elle est
 * encore, calculés sur SON appareil vers une destination qui ne voyage jamais. Iso `SharedLocationArrival.swift` (#24806).
 * ADDITIF : la passerelle ne la sert qu'au lecteur à la précision exacte ; une arrivée illisible se lit absente, elle ne
 * fait jamais tomber la position qui la porte.
 */
public data class SharedLocationArrival(val arrivesAtMillis: Long, val remainingMeters: Int) {
    /**
     * Ce qui se montre maintenant : rien dès que la position qui la porte a cinq minutes ; la minute entamée compte, et
     * l'heure passée se dit zéro (« Arrive »), jamais un temps négatif.
     */
    public fun shown(updatedAtMillis: Long, nowMillis: Long): SharedLocationShownArrival? {
        if (nowMillis - updatedAtMillis >= FRESH_FOR_MILLIS) return null
        val minutes = ceil((arrivesAtMillis - nowMillis) / 60_000.0).toInt().coerceAtLeast(0)
        return SharedLocationShownArrival(minutes = minutes, meters = remainingMeters)
    }

    public companion object {
        /** `SHARED_LOCATION_ARRIVAL_DISTANCE_MAX_METERS` : au-delà, la distance servie n'a plus de sens. */
        public const val MAX_REMAINING_METERS: Int = 20_037_000

        /** Comme le mouvement : une position de cinq minutes ou plus ne confirme plus l'heure qu'elle porte. */
        public const val FRESH_FOR_MILLIS: Long = SharedLocationMotion.FRESH_FOR_MILLIS

        /** L'arrivée telle qu'elle voyage, ou `null` si elle sort du contrat. */
        public fun of(wire: JsonElement?): SharedLocationArrival? {
            val fields = wire as? JsonObject ?: return null
            val arrivesAt = (fields["arrivesAt"] as? JsonPrimitive)?.takeIf { it.isString }?.content
                ?.let { runCatching { Instant.parse(it).toEpochMilli() }.getOrNull() } ?: return null
            val meters = (fields["remainingMeters"] as? JsonPrimitive)?.takeIf { !it.isString }?.content?.toIntOrNull()
                ?.takeIf { it in 0..MAX_REMAINING_METERS } ?: return null
            return SharedLocationArrival(arrivesAtMillis = arrivesAt, remainingMeters = meters)
        }
    }
}

/** L'arrivée telle qu'elle se dit : des minutes entières (zéro : « Arrive ») et les mètres servis. */
public data class SharedLocationShownArrival(val minutes: Int, val meters: Int)
