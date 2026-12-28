package me.meeshy.sdk.model.net

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import org.junit.Test

class RetryDecisionTest {

    private val now = 1_700_000_000_000L

    private fun delay(status: Int = 429, attempt: Int = 0, retryAfter: String? = null, jitter: Double = 0.0, code: String? = null) =
        RetryDecision.delayMillis(status, attempt, retryAfter, now, jitter, code)

    /** Une réponse de la passerelle ou du routeur devant elle, et l'attente avant chaque rejeu (aucune : le refus se dit). */
    private class Answer(
        val says: String,
        val status: Int,
        val waitsSeconds: List<Int>,
        val code: String? = null,
        val retryAfter: String? = null,
        val isRead: Boolean = true,
    ) {
        fun waitsMillis(now: Long): List<Long> = generateSequence(0) { it + 1 }
            .takeWhile { RetryDecision.shouldRetry(status, it, EndpointRetryPolicy.STANDARD, code, isRead) }
            .map { RetryDecision.delayMillis(status, it, retryAfter, now, refusalCode = code) }
            .takeWhile { it != null }
            .filterNotNull()
            .toList()
    }

    private val outage = listOf(5, 10, 20)
    private val standing = listOf(2, 4)
    private val saidAtOnce = emptyList<Int>()

    /** Les mêmes lignes qu'`APIRetryPolicy` (iOS) ; 502 et 504 suivent `query-retry.ts` (web), qui ne rejoue que des lectures. */
    private val commonVectors = listOf(
        Answer("elle se vide avant un redéploiement", 503, outage, code = "SERVICE_SHUTTING_DOWN", retryAfter = "5"),
        Answer("elle se vide, consigne perdue en route", 503, outage, code = "SERVICE_SHUTTING_DOWN"),
        Answer("le routeur n'a plus de passerelle", 503, outage),
        Answer("un verrou est pris", 503, standing, code = "SOS_BUSY"),
        Answer("un verrou est pris, sur une écriture", 503, standing, code = "SOS_BUSY", isRead = false),
        Answer("une fonction est absente", 503, standing, code = "KERNEL_UNAVAILABLE"),
        Answer("une fonction absente demande d'attendre", 503, outage, code = "KERNEL_UNAVAILABLE", retryAfter = "2"),
        Answer("trop de requêtes", 429, outage),
        Answer("trop de requêtes, avec un code", 429, outage, code = "RATE_LIMIT_EXCEEDED"),
        Answer("trop de requêtes, douze secondes", 429, listOf(12, 12, 20), retryAfter = "12"),
        Answer("trop de requêtes, une minute", 429, listOf(30, 30, 30), retryAfter = "60"),
        Answer("trop de requêtes, plus d'une minute", 429, saidAtOnce, retryAfter = "61"),
        Answer("trop de requêtes, un quart d'heure", 429, saidAtOnce, code = "RATE_LIMIT_EXCEEDED", retryAfter = "900"),
        Answer("absente dix minutes", 503, saidAtOnce, retryAfter = "600"),
        Answer("le routeur ne la joint plus, sur une lecture", 502, outage),
        Answer("le routeur l'attend en vain, sur une lecture", 504, outage),
        Answer("le routeur ne la joint plus, sur une écriture", 502, saidAtOnce, isRead = false),
        Answer("le routeur l'attend en vain, sur une écriture", 504, saidAtOnce, isRead = false),
        Answer("elle se trompe", 500, saidAtOnce),
        Answer("introuvable", 404, saidAtOnce),
    )

    @Test
    fun `chaque reponse a son attente, la meme que sur les autres clients`() {
        commonVectors.forEach { answer ->
            assertWithMessage(answer.says)
                .that(answer.waitsMillis(now))
                .containsExactlyElementsIn(answer.waitsSeconds.map { it * 1_000L })
                .inOrder()
        }
    }

    @Test
    fun `un refus dont l'heure de retour est a plus d'une minute se dit tout de suite`() {
        assertThat(delay(retryAfter = "Tue, 14 Nov 2023 22:14:20 GMT")).isEqualTo(30_000L) // dans 60 s
        assertThat(delay(retryAfter = "Tue, 14 Nov 2023 22:14:21 GMT")).isNull()
    }

    @Test
    fun `ce que la couche reseau a deja rejoue ne se redemande pas`() {
        listOf(429, 502, 503, 504).forEach { assertThat(RetryDecision.isAlreadyReplayed(it)).isTrue() }
        listOf(500, 404, null).forEach { assertThat(RetryDecision.isAlreadyReplayed(it)).isFalse() }
    }

    @Test
    fun `Retry-After entier donne ce nombre de secondes`() {
        assertThat(delay(retryAfter = "7")).isEqualTo(7_000L)
    }

    @Test
    fun `Retry-After date HTTP donne l'ecart avec maintenant`() {
        val header = "Tue, 14 Nov 2023 22:13:30 GMT" // now = 22:13:20 GMT
        assertThat(delay(retryAfter = header)).isEqualTo(10_000L)
    }

    @Test
    fun `sans Retry-After l'echelle attend 5, 10 puis 20 secondes`() {
        assertThat((0..2).map { delay(attempt = it) }).containsExactly(5_000L, 10_000L, 20_000L).inOrder()
    }

    @Test
    fun `le Retry-After d'un redeploiement ne raccourcit pas l'echelle, elle couvre la fenetre entiere`() {
        val waits = (0..2).map { delay(status = 503, attempt = it, retryAfter = "5") }

        assertThat(waits).containsExactly(5_000L, 10_000L, 20_000L).inOrder()
        assertThat(waits.filterNotNull().sum()).isAtLeast(30_000L)
    }

    @Test
    fun `un Retry-After plus long que le barreau est respecte`() {
        assertThat(delay(attempt = 0, retryAfter = "12")).isEqualTo(12_000L)
        assertThat(delay(attempt = 1, retryAfter = "12")).isEqualTo(12_000L)
        assertThat(delay(attempt = 2, retryAfter = "12")).isEqualTo(20_000L)
    }

    @Test
    fun `un Retry-After passe, negatif ou illisible laisse l'echelle decider`() {
        assertThat(delay(retryAfter = "Tue, 14 Nov 2023 22:00:00 GMT")).isEqualTo(5_000L)
        assertThat(delay(attempt = 1, retryAfter = "-5")).isEqualTo(10_000L)
        assertThat(delay(attempt = 2, retryAfter = "bientot")).isEqualTo(20_000L)
    }

    @Test
    fun `la gigue etale les retours sans jamais devancer l'heure demandee`() {
        assertThat(delay(attempt = 1, jitter = 0.0)).isEqualTo(10_000L)
        assertThat(delay(attempt = 1, jitter = 0.5)).isEqualTo(11_000L)
        assertThat(delay(attempt = 1, jitter = 1.0)).isEqualTo(12_000L)
        assertThat(delay(retryAfter = "30", jitter = 1.0)).isEqualTo(36_000L)
    }

    @Test
    fun `Retry-After de 30 s a une minute est plafonne, au-dela le refus se dit tout de suite (#26688)`() {
        assertThat(delay(retryAfter = "45")).isEqualTo(30_000L)
        assertThat(delay(retryAfter = "60")).isEqualTo(30_000L)
        assertThat(delay(retryAfter = "61")).isNull()
        assertThat(delay(status = 503, attempt = 2, retryAfter = "3600")).isNull()
        assertThat(delay(retryAfter = "Tue, 14 Nov 2023 22:15:00 GMT")).isNull()
    }

    @Test
    fun `un 503 signe d'une passerelle debout se rejoue vite, une passerelle qui se vide garde l'echelle entiere`() {
        assertThat((0..2).map { delay(status = 503, attempt = it, code = "SOS_BUSY") }).containsExactly(2_000L, 4_000L, null).inOrder()
        assertThat(delay(status = 503, code = "SERVICE_SHUTTING_DOWN")).isEqualTo(5_000L)
        assertThat(delay(status = 503, retryAfter = "5", code = "SOS_BUSY")).isEqualTo(5_000L)
        assertThat(delay(status = 429, code = "RATE_LIMITED")).isEqualTo(5_000L)
    }

    @Test
    fun `seule une consigne courte et generale retient les rattrapages de fond`() {
        fun hold(status: Int, retryAfter: String?, code: String? = null) = RetryDecision.holdMillis(status, retryAfter, now, code)

        assertThat(hold(503, "5")).isEqualTo(5_000L)
        assertThat(hold(429, "45")).isEqualTo(30_000L)
        assertThat(hold(503, null)).isNull()
        assertThat(hold(429, "3600")).isNull()
        assertThat(hold(429, "10", "NEWCOMER_SLOW_MODE")).isNull()
        assertThat(hold(200, "5")).isNull()
    }

    @Test
    fun `la quatrieme reponse ne se rejoue pas`() {
        assertThat(delay(attempt = 3)).isNull()
        assertThat(RetryDecision.shouldRetry(503, 3, EndpointRetryPolicy.STANDARD)).isFalse()
        assertThat(RetryDecision.shouldRetry(503, 2, EndpointRetryPolicy.STANDARD)).isTrue()
    }

    @Test
    fun `seuls 429 et 503 se rejouent`() {
        assertThat(delay(status = 500)).isNull()
        assertThat(RetryDecision.shouldRetry(502, 0, EndpointRetryPolicy.STANDARD)).isFalse()
    }

    @Test
    fun `une politique jamais ne rejoue pas`() {
        assertThat(RetryDecision.shouldRetry(503, 0, EndpointRetryPolicy.NEVER)).isFalse()
    }

    @Test
    fun `un 429 quotidien ou en mode lent ne se rejoue jamais`() {
        listOf("DAILY_COMMENT_LIMIT", "DAILY_REACTION_LIMIT", "NEWCOMER_SLOW_MODE").forEach {
            assertThat(RetryDecision.shouldRetry(429, 0, EndpointRetryPolicy.STANDARD, it)).isFalse()
        }
        assertThat(RetryDecision.shouldRetry(429, 0, EndpointRetryPolicy.STANDARD, "OTHER")).isTrue()
    }

    @Test
    fun `le budget d'ajouts d'une communaute ne se rejoue jamais`() {
        assertThat(RetryDecision.shouldRetry(429, 0, EndpointRetryPolicy.STANDARD, "COMMUNITY_ADDITION_BUDGET_EXCEEDED")).isFalse()
    }

    @Test
    fun `un refus du budget d'identites ne se rejoue jamais, 429 comme 503`() {
        assertThat(RetryDecision.shouldRetry(429, 0, EndpointRetryPolicy.STANDARD, "IDENTITY_LOOKUP_BUDGET_EXCEEDED")).isFalse()
        assertThat(RetryDecision.shouldRetry(503, 0, EndpointRetryPolicy.STANDARD, "IDENTITY_LOOKUP_BUDGET_UNAVAILABLE")).isFalse()
        assertThat(RetryDecision.shouldRetry(503, 0, EndpointRetryPolicy.STANDARD, "OTHER")).isTrue()
    }
}
