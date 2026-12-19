package me.meeshy.app.chat

import com.google.common.truth.Truth.assertThat
import me.meeshy.ui.component.composer.AttachmentTileKind
import me.meeshy.ui.component.composer.ComposerAttachmentLadder
import org.junit.Test

/**
 * L'échelle du (+) lue depuis l'état d'une conversation. La loi elle-même vit dans le kit avec le tiroir (#23034) ; ce qui
 * reste ici dépend de [ChatUiState], que le kit ne connaît pas.
 */
class ChatComposerLadderTest {

    @Test
    fun `an end-to-end conversation never offers the contact tile so no card reaches the server in clear`() {
        val state = ChatUiState(encryptionMode = "e2ee")

        assertThat(ComposerAttachmentLadder.tiles(state.composerAffordances).map { it.kind }).doesNotContain(AttachmentTileKind.Contact)
    }
}
