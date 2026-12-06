package me.meeshy.app.community

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.MemberRole
import org.junit.Test

class CommunityToneTest {

    @Test
    fun `each role reads under the member's name in the tone iOS gives it`() {
        assertThat(MemberRole.CREATOR.tone).isEqualTo(CommunityTone.WARNING)
        assertThat(MemberRole.ADMIN.tone).isEqualTo(CommunityTone.ERROR)
        assertThat(MemberRole.MODERATOR.tone).isEqualTo(CommunityTone.ACCENT)
        assertThat(MemberRole.MEMBER.tone).isEqualTo(CommunityTone.MUTED)
    }

    @Test
    fun `the creator is offered to delete, in red`() {
        val action = CommunityDangerAction.forReader(isCreator = true)

        assertThat(action).isEqualTo(CommunityDangerAction.DELETE)
        assertThat(action.tone).isEqualTo(CommunityTone.ERROR)
    }

    @Test
    fun `leaving never looks like deleting`() {
        val action = CommunityDangerAction.forReader(isCreator = false)

        assertThat(action).isEqualTo(CommunityDangerAction.LEAVE)
        assertThat(action.tone).isEqualTo(CommunityTone.WARNING)
        assertThat(action.tone).isNotEqualTo(CommunityDangerAction.DELETE.tone)
    }
}
