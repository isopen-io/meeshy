package me.meeshy.sdk.model.friend

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class EmailInvitationRefusalTest {

    @Test
    fun `a 400 VALIDATION_ERROR is an invalid address`() {
        assertThat(EmailInvitationRefusal.of(400, "VALIDATION_ERROR")).isEqualTo(EmailInvitationRefusal.INVALID_ADDRESS)
    }

    @Test
    fun `a 409 USER_ALREADY_EXISTS points to an existing member`() {
        assertThat(EmailInvitationRefusal.of(409, "USER_ALREADY_EXISTS")).isEqualTo(EmailInvitationRefusal.ALREADY_MEMBER)
    }

    @Test
    fun `a 409 INVITATION_OPTED_OUT is an opted-out address, not an existing member`() {
        assertThat(EmailInvitationRefusal.of(409, "INVITATION_OPTED_OUT")).isEqualTo(EmailInvitationRefusal.OPTED_OUT)
    }

    @Test
    fun `a 429 RATE_LIMIT_EXCEEDED is the hourly limit`() {
        assertThat(EmailInvitationRefusal.of(429, "RATE_LIMIT_EXCEEDED")).isEqualTo(EmailInvitationRefusal.RATE_LIMITED)
    }

    @Test
    fun `a 429 without a readable code is still the hourly limit`() {
        assertThat(EmailInvitationRefusal.of(429, "HTTP_429")).isEqualTo(EmailInvitationRefusal.RATE_LIMITED)
        assertThat(EmailInvitationRefusal.of(429, null)).isEqualTo(EmailInvitationRefusal.RATE_LIMITED)
    }

    @Test
    fun `a 503 EMAIL_SERVICE_UNAVAILABLE is the mail service being down`() {
        assertThat(EmailInvitationRefusal.of(503, "EMAIL_SERVICE_UNAVAILABLE"))
            .isEqualTo(EmailInvitationRefusal.SERVICE_UNAVAILABLE)
    }

    @Test
    fun `a bare 503 from an intermediary is not blamed on the mail service`() {
        assertThat(EmailInvitationRefusal.of(503, "HTTP_503")).isEqualTo(EmailInvitationRefusal.OTHER)
    }

    @Test
    fun `a 403 EMAIL_NOT_VERIFIED that got past the gate asks to confirm the address`() {
        assertThat(EmailInvitationRefusal.of(403, "EMAIL_NOT_VERIFIED")).isEqualTo(EmailInvitationRefusal.EMAIL_NOT_VERIFIED)
    }

    @Test
    fun `a transport failure without any status is offline`() {
        assertThat(EmailInvitationRefusal.of(null, EmailInvitationRefusal.NETWORK_CODE)).isEqualTo(EmailInvitationRefusal.OFFLINE)
    }

    @Test
    fun `any other refusal falls back to the generic message`() {
        assertThat(EmailInvitationRefusal.of(404, "USER_NOT_FOUND")).isEqualTo(EmailInvitationRefusal.OTHER)
        assertThat(EmailInvitationRefusal.of(500, "HTTP_500")).isEqualTo(EmailInvitationRefusal.OTHER)
        assertThat(EmailInvitationRefusal.of(null, "PARSE")).isEqualTo(EmailInvitationRefusal.OTHER)
        assertThat(EmailInvitationRefusal.of(null, null)).isEqualTo(EmailInvitationRefusal.OTHER)
    }

    @Test
    fun `the machine code wins over the status`() {
        assertThat(EmailInvitationRefusal.of(429, "USER_ALREADY_EXISTS")).isEqualTo(EmailInvitationRefusal.ALREADY_MEMBER)
    }
}
