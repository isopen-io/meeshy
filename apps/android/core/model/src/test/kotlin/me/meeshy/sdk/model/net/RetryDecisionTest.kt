package me.meeshy.sdk.model.net

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class RetryDecisionTest {

    private val now = 1_700_000_000_000L

    private fun delay(status: Int = 429, attempt: Int = 0, retryAfter: String? = null, jitter: Double = 0.0, code: String? = null) =
        RetryDecision.delayMillis(status, attempt, retryAfter, now, jitter, code)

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
