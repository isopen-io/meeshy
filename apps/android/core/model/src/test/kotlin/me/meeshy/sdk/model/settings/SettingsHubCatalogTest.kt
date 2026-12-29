package me.meeshy.sdk.model.settings

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class SettingsHubCatalogTest {

    private fun ids(stratum: SettingsHubStratum) = SettingsHubCatalog.sections(stratum).map { it.id }

    private fun rows(section: SettingsHubSectionId) =
        SettingsHubCatalog.sections().first { it.id == section }.rows.map { it.id }

    @Test
    fun `the life stratum - account notifications agent appearance messages voice transcription media`() {
        assertThat(ids(SettingsHubStratum.LIFE)).containsExactly(
            SettingsHubSectionId.ACCOUNT,
            SettingsHubSectionId.NOTIFICATIONS,
            SettingsHubSectionId.AGENT,
            SettingsHubSectionId.APPEARANCE,
            SettingsHubSectionId.MESSAGES,
            SettingsHubSectionId.VOICE,
            SettingsHubSectionId.TRANSCRIPTION,
            SettingsHubSectionId.MEDIA,
        ).inOrder()
    }

    @Test
    fun `the annex fold holds interface features data and storage help and about`() {
        assertThat(ids(SettingsHubStratum.ANNEX)).containsExactly(
            SettingsHubSectionId.INTERFACE_FEATURES,
            SettingsHubSectionId.DATA,
            SettingsHubSectionId.HELP,
            SettingsHubSectionId.ABOUT,
        ).inOrder()
    }

    @Test
    fun `the footer is the session then delete account alone and last`() {
        assertThat(ids(SettingsHubStratum.FOOTER)).containsExactly(
            SettingsHubSectionId.SIGN_OUT,
            SettingsHubSectionId.DELETE_ACCOUNT,
        ).inOrder()
        assertThat(SettingsHubCatalog.sections().last().rows.map { it.id }).containsExactly(SettingsHubRowId.DELETE_ACCOUNT)
    }

    @Test
    fun `the whole screen reads life then annex then footer`() {
        assertThat(SettingsHubCatalog.sections().map { it.id }).containsExactlyElementsIn(
            ids(SettingsHubStratum.LIFE) + ids(SettingsHubStratum.ANNEX) + ids(SettingsHubStratum.FOOTER),
        ).inOrder()
    }

    @Test
    fun `account no longer carries delete account among everyday rows`() {
        assertThat(rows(SettingsHubSectionId.ACCOUNT)).containsExactly(
            SettingsHubRowId.PRIVACY,
            SettingsHubRowId.SECURITY,
            SettingsHubRowId.BLOCKED_USERS,
        ).inOrder()
    }

    @Test
    fun `notifications is one row that opens the sheet - no greyed sound or vibration switch on the hub`() {
        assertThat(rows(SettingsHubSectionId.NOTIFICATIONS)).containsExactly(SettingsHubRowId.NOTIFICATIONS)
    }

    @Test
    fun `the agent is one row that opens its own screen right after notifications`() {
        assertThat(rows(SettingsHubSectionId.AGENT)).containsExactly(SettingsHubRowId.AGENT)
    }

    @Test
    fun `appearance is theme interface language automatic translation and the shop like iOS`() {
        assertThat(rows(SettingsHubSectionId.APPEARANCE)).containsExactly(
            SettingsHubRowId.THEME,
            SettingsHubRowId.INTERFACE_LANGUAGE,
            SettingsHubRowId.AUTO_TRANSLATION,
            SettingsHubRowId.PACKS,
        ).inOrder()
    }

    @Test
    fun `messages is the suggested replies switch, in the life of Meeshy and never under the fold`() {
        assertThat(rows(SettingsHubSectionId.MESSAGES)).containsExactly(SettingsHubRowId.SUGGESTED_REPLIES)
        assertThat(SettingsHubCatalog.annexUnfolded(current = false, reaching = SettingsHubSectionId.MESSAGES)).isFalse()
    }

    @Test
    fun `media is the download policy and data keeps storage and export`() {
        assertThat(rows(SettingsHubSectionId.MEDIA)).containsExactly(SettingsHubRowId.MEDIA_DOWNLOAD)
        assertThat(rows(SettingsHubSectionId.DATA)).containsExactly(
            SettingsHubRowId.STORAGE,
            SettingsHubRowId.EXPORT_DATA,
        ).inOrder()
    }

    @Test
    fun `about carries no version row - the version lives in the About screen`() {
        assertThat(rows(SettingsHubSectionId.ABOUT)).containsExactly(
            SettingsHubRowId.ABOUT_MEESHY,
            SettingsHubRowId.TERMS,
            SettingsHubRowId.PRIVACY_POLICY,
            SettingsHubRowId.LICENSES,
            SettingsHubRowId.DIAGNOSTICS,
        ).inOrder()
    }

    @Test
    fun `a section whose rows are all hidden disappears`() {
        val hidden = setOf(SettingsHubRowId.HELP_CENTER)

        assertThat(SettingsHubCatalog.sections(hidden = hidden).map { it.id }).doesNotContain(SettingsHubSectionId.HELP)
    }

    @Test
    fun `only delete account and sign out are destructive and heavy`() {
        val rows = SettingsHubCatalog.sections().flatMap { it.rows }

        assertThat(rows.filter { it.destructive }.map { it.id })
            .containsExactly(SettingsHubRowId.SIGN_OUT, SettingsHubRowId.DELETE_ACCOUNT)
        assertThat(rows.filter { it.haptic == SettingsHubHaptic.HEAVY }.map { it.id })
            .containsExactly(SettingsHubRowId.SIGN_OUT, SettingsHubRowId.DELETE_ACCOUNT)
    }

    @Test
    fun `every row appears once and hiding everything yields nothing`() {
        val ids = SettingsHubCatalog.sections().flatMap { it.rows }.map { it.id }

        assertThat(ids).containsNoDuplicates()
        assertThat(ids).containsExactlyElementsIn(SettingsHubRowId.entries)
        assertThat(SettingsHubCatalog.sections(hidden = SettingsHubRowId.entries.toSet())).isEmpty()
    }

    @Test
    fun `reaching an annex section unfolds the fold and never folds it back`() {
        assertThat(SettingsHubCatalog.annexUnfolded(current = false, reaching = SettingsHubSectionId.ABOUT)).isTrue()
        assertThat(SettingsHubCatalog.annexUnfolded(current = false, reaching = SettingsHubSectionId.VOICE)).isFalse()
        assertThat(SettingsHubCatalog.annexUnfolded(current = true, reaching = SettingsHubSectionId.VOICE)).isTrue()
        assertThat(SettingsHubCatalog.annexUnfolded(current = false, reaching = null)).isFalse()
    }
}
