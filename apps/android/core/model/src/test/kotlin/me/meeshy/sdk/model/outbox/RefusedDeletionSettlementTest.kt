package me.meeshy.sdk.model.outbox

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * #22341, #22423 — ce que décide une suppression pour tous refusée, d'après le mot de la passerelle et la relecture du message.
 * Les deux passerelles comptent (#9223) : celle de production (et celle de `dev` avant #22475) répond au `DELETE` d'un message
 * déjà supprimé par un 404 SANS code (lu `HTTP_404`, donc épuisé sur « Transient delivery failure »), celle de `dev` depuis #22475
 * par `404 MESSAGE_NOT_FOUND`.
 */
class RefusedDeletionSettlementTest {

    private val absentOrUnknown = listOf(DeletionReadBack.ABSENT, DeletionReadBack.UNKNOWN)

    private fun decide(refusal: DeletionRefusal, read: DeletionReadBack, fresh: Boolean) =
        RefusedDeletionSettlement.decide(refusal, read, refusalIsFresh = fresh)

    @Test
    fun `only the gateway's MESSAGE_NOT_FOUND, in 404 or 410, says the message is gone`() {
        assertThat(DeletionRefusal.of(404, "MESSAGE_NOT_FOUND")).isEqualTo(DeletionRefusal.GONE)
        assertThat(DeletionRefusal.of(410, "MESSAGE_NOT_FOUND")).isEqualTo(DeletionRefusal.GONE)

        listOf(
            404 to "HTTP_404",
            410 to "HTTP_410",
            404 to "CONVERSATION_NOT_FOUND",
            410 to "CONVERSATION_CLOSED",
            410 to "",
            403 to "MESSAGE_NOT_FOUND",
        ).forEach { (status, code) ->
            assertThat(DeletionRefusal.of(status, code)).isEqualTo(DeletionRefusal.SILENT)
        }
    }

    /**
     * La route ne sert ces deux codes qu'APRÈS avoir trouvé le message vivant (`findFirst({ id, deletedAt: null })`). Son 403
     * d'après la recherche n'a pas de code (lu `HTTP_403`, indiscernable d'un proxy), et les 403 codés qui l'atteignent viennent du
     * middleware d'authentification, AVANT toute lecture du message : ils ne prouvent rien de lui.
     */
    @Test
    fun `only a code the gateway serves once it found the message alive proves it exists`() {
        assertThat(DeletionRefusal.of(409, "E2EE_SIGNAL_CHANNEL_REQUIRED")).isEqualTo(DeletionRefusal.ALIVE)
        assertThat(DeletionRefusal.of(400, "MODERATION_REASON_REQUIRED")).isEqualTo(DeletionRefusal.ALIVE)

        listOf(
            403 to "HTTP_403",
            403 to "REGISTERED_USER_REQUIRED",
            403 to "PERMISSION_DENIED",
            400 to "HTTP_400",
            400 to "VALIDATION_ERROR",
            409 to "HTTP_409",
            404 to "MODERATION_REASON_REQUIRED",
        ).forEach { (status, code) ->
            assertThat(DeletionRefusal.of(status, code)).isEqualTo(DeletionRefusal.SILENT)
        }
    }

    @Test
    fun `a message the server serves alive is given back its served copy, whatever the refusal said`() {
        DeletionRefusal.entries.forEach { refusal ->
            listOf(true, false).forEach { fresh ->
                assertThat(decide(refusal, DeletionReadBack.SERVED_ALIVE, fresh)).isEqualTo(RefusedDeletionVerdict.RESTORE_SERVED)
            }
        }
    }

    @Test
    fun `a message the server serves deleted was settled by the read that served it`() {
        DeletionRefusal.entries.forEach { refusal ->
            listOf(true, false).forEach { fresh ->
                assertThat(decide(refusal, DeletionReadBack.SERVED_DELETED, fresh)).isEqualTo(RefusedDeletionVerdict.APPLIED_BY_READ)
            }
        }
    }

    /**
     * Constat 1 — la passerelle d'aujourd'hui : un message déjà supprimé ailleurs (réponse perdue, autre appareil, modérateur) épuise
     * la ligne sans code, et la relecture ne le sert pas (la liste filtre `deletedAt: null`). Le rendre ferait revivre un message
     * supprimé pour tous ; l'effacer à tort serait irréversible (ADR-038 : ne plus servir n'est pas supprimer). Rien ne se décide.
     */
    @Test
    fun `a read that serves nothing, after a refusal the gateway did not word, decides nothing`() {
        absentOrUnknown.forEach { read ->
            listOf(true, false).forEach { fresh ->
                assertThat(decide(DeletionRefusal.SILENT, read, fresh)).isEqualTo(RefusedDeletionVerdict.UNDECIDED)
            }
        }
    }

    @Test
    fun `the gateway's word that the message is gone confirms the deletion when no read serves it`() {
        absentOrUnknown.forEach { read ->
            listOf(true, false).forEach { fresh ->
                assertThat(decide(DeletionRefusal.GONE, read, fresh)).isEqualTo(RefusedDeletionVerdict.CONFIRM)
            }
        }
    }

    /** Le message existe (la passerelle l'a trouvé à l'instant) mais la page ne le porte pas : il est sous le plancher du lecteur. */
    @Test
    fun `a refusal that just proved the message alive gives it back when the page does not carry it`() {
        assertThat(decide(DeletionRefusal.ALIVE, DeletionReadBack.ABSENT, fresh = true))
            .isEqualTo(RefusedDeletionVerdict.RESTORE_UNSERVED)
    }

    /** #22423 — une relecture qui n'a pas répondu à temps peut encore servir le message ENTIER : on ne le rend pas vide. */
    @Test
    fun `a read that never answered gives nothing back, even after a refusal that proved the message alive`() {
        assertThat(decide(DeletionRefusal.ALIVE, DeletionReadBack.UNKNOWN, fresh = true))
            .isEqualTo(RefusedDeletionVerdict.UNDECIDED)
    }

    /** Au rejeu, la preuve de vie date de la session d'avant : le message a pu être supprimé depuis, par un autre. */
    @Test
    fun `an old proof of life gives nothing back without a served copy`() {
        absentOrUnknown.forEach { read ->
            assertThat(decide(DeletionRefusal.ALIVE, read, fresh = false)).isEqualTo(RefusedDeletionVerdict.UNDECIDED)
        }
    }
}
