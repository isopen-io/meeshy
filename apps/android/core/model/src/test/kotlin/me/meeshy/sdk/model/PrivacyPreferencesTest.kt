package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * The privacy preference block and its catalog (feature-parity §L — port of iOS
 * `PrivacySettingsView` / `PrivacyPreferences`): the iOS-mirrored defaults, the
 * [PrivacyCatalog] read/write lens ([isEnabled] / [set]) that edits exactly one boolean, the
 * grouped [PrivacyCatalog.sections] projection, and the durable JSON codec
 * ([storageValue] / [privacyPreferencesFromStorage]) with its corruption-safe decode.
 */
class PrivacyPreferencesTest {

    // ---- Defaults mirror iOS ----

    @Test
    fun defaults_mirrorIos() {
        val prefs = PrivacyPreferences()
        assertThat(prefs.showOnlineStatus).isTrue()
        assertThat(prefs.showLastSeen).isTrue()
        assertThat(prefs.showReadReceipts).isTrue()
        assertThat(prefs.showTypingIndicator).isTrue()
        assertThat(prefs.hideProfileFromSearch).isFalse()
        assertThat(prefs.allowContactRequests).isTrue()
        assertThat(prefs.allowGroupInvites).isTrue()
        // #8073 — « Appels hors contacts » est OPT-OUT côté serveur (défaut `true`) : tout le monde
        // peut faire sonner, seul celui qui coupe le réglage ne sonne que pour ses amis acceptés.
        assertThat(prefs.acceptCallsFromNonContacts).isTrue()
        // #8285 — « Prévenir mes contacts quand je reviens sur Meeshy » est OPT-OUT aussi.
        assertThat(prefs.notifyContactsOnReturn).isTrue()
        assertThat(prefs.saveMediaToGallery).isFalse()
        // #4578 — `allowAnalytics` est GARDÉE par `dataProcessingConsentAt` et
        // n'a aucun lecteur d'usage : sa valeur stockée est la seule qui existe.
        // Un défaut `true` faisait donc affirmer par le système, pour un compte
        // qui n'a rien consenti, exactement ce que la garde refuse. Les quatre
        // surfaces l'ont passée à `false` ensemble (schéma partagé, défauts
        // passerelle, SDK iOS, ce modèle).
        assertThat(prefs.allowAnalytics).isFalse()
        assertThat(prefs.shareUsageData).isFalse()
        assertThat(prefs.blockScreenshots).isFalse()
    }

    // ---- Catalog: descriptors ----

    @Test
    fun catalog_hasExactlyOneDescriptorPerToggle() {
        assertThat(PrivacyCatalog.descriptors.map { it.toggle })
            .containsExactlyElementsIn(PrivacyToggle.entries)
        assertThat(PrivacyCatalog.descriptors).hasSize(PrivacyToggle.entries.size)
    }

    // ---- Catalog: isEnabled reads the matching field for every toggle ----

    @Test
    fun isEnabled_readsTheMatchingField_whenAllOn() {
        // A block with every toggle flipped ON so each getter must return true.
        val allOn = PrivacyToggle.entries.fold(PrivacyPreferences()) { acc, t ->
            PrivacyCatalog.set(acc, t, true)
        }
        PrivacyToggle.entries.forEach { toggle ->
            assertThat(PrivacyCatalog.isEnabled(allOn, toggle)).isTrue()
        }
    }

    @Test
    fun isEnabled_readsTheMatchingField_whenAllOff() {
        val allOff = PrivacyToggle.entries.fold(PrivacyPreferences()) { acc, t ->
            PrivacyCatalog.set(acc, t, false)
        }
        PrivacyToggle.entries.forEach { toggle ->
            assertThat(PrivacyCatalog.isEnabled(allOff, toggle)).isFalse()
        }
    }

    // ---- Catalog: set edits exactly one boolean, never clobbering the rest ----

    @Test
    fun set_flipsExactlyTheTargetToggle_leavingEveryOtherFieldUntouched() {
        val base = PrivacyPreferences()
        PrivacyToggle.entries.forEach { target ->
            val flipped = !PrivacyCatalog.isEnabled(base, target)
            val next = PrivacyCatalog.set(base, target, flipped)

            assertThat(PrivacyCatalog.isEnabled(next, target)).isEqualTo(flipped)
            PrivacyToggle.entries
                .filter { it != target }
                .forEach { other ->
                    assertThat(PrivacyCatalog.isEnabled(next, other))
                        .isEqualTo(PrivacyCatalog.isEnabled(base, other))
                }
        }
    }

    @Test
    fun set_toTheSameValue_isValueEqualToTheInput() {
        val base = PrivacyPreferences()
        // showOnlineStatus already true → setting true yields an equal block.
        assertThat(PrivacyCatalog.set(base, PrivacyToggle.SHOW_ONLINE_STATUS, true)).isEqualTo(base)
    }

    // ---- Catalog: sections grouping & ordering ----

    @Test
    fun sections_groupsEveryToggleUnderItsCategory_inDisplayOrder() {
        val sections = PrivacyCatalog.sections(PrivacyPreferences())
        assertThat(sections.map { it.category })
            .containsExactly(
                PrivacyCategory.VISIBILITY,
                PrivacyCategory.CONTACTS_GROUPS,
                PrivacyCategory.MEDIA_DATA,
            )
            .inOrder()
    }

    @Test
    fun sections_visibilityCategory_carriesItsSevenToggles_inIosOrder() {
        val visibility = PrivacyCatalog.sections(PrivacyPreferences())
            .first { it.category == PrivacyCategory.VISIBILITY }
        assertThat(visibility.items.map { it.toggle }).containsExactly(
            PrivacyToggle.SHOW_ONLINE_STATUS,
            PrivacyToggle.NOTIFY_CONTACTS_ON_RETURN,
            PrivacyToggle.SHOW_LAST_SEEN,
            PrivacyToggle.SHOW_READ_RECEIPTS,
            PrivacyToggle.SHOW_TYPING_INDICATOR,
            PrivacyToggle.HIDE_PROFILE_FROM_SEARCH,
            PrivacyToggle.ATTACH_CITY_TO_PUBLICATIONS,
        ).inOrder()
    }

    @Test
    fun sections_coverEveryToggleExactlyOnce() {
        val flattened = PrivacyCatalog.sections(PrivacyPreferences()).flatMap { it.items.map { s -> s.toggle } }
        assertThat(flattened).containsExactlyElementsIn(PrivacyToggle.entries)
    }

    @Test
    fun sections_carryTheLiveEnabledStateOfEachToggle() {
        val prefs = PrivacyCatalog.set(PrivacyPreferences(), PrivacyToggle.BLOCK_SCREENSHOTS, true)
        val state = PrivacyCatalog.sections(prefs)
            .flatMap { it.items }
            .first { it.toggle == PrivacyToggle.BLOCK_SCREENSHOTS }
        assertThat(state.enabled).isTrue()
    }

    // ---- Codec ----

    @Test
    fun codec_roundTripsANonDefaultBlock() {
        val prefs = PrivacyPreferences(
            showOnlineStatus = false,
            acceptCallsFromNonContacts = false,
            notifyContactsOnReturn = false,
            blockScreenshots = true,
            allowAnalytics = false,
        )
        assertThat(privacyPreferencesFromStorage(prefs.storageValue)).isEqualTo(prefs)
    }

    @Test
    fun codec_persistsTheCanonicalCallsKey_andNeverTheDeadAlias() {
        val json = PrivacyPreferences().storageValue
        assertThat(json).contains("acceptCallsFromNonContacts")
        assertThat(json).contains("notifyContactsOnReturn")
        assertThat(json).doesNotContain("allowCallsFromNonContacts")
    }

    @Test
    fun codec_aTokenCarryingOnlyTheLegacyAlias_readsWithoutErrorAndClosesNothing() {
        // Un bloc stocké avant #8073 porte `allowCallsFromNonContacts:false` (l'ancien défaut,
        // jamais un choix : le serveur ne l'a jamais lu). Il se lit sans erreur, ne ferme RIEN.
        val decoded = privacyPreferencesFromStorage(
            """{"showOnlineStatus":false,"allowCallsFromNonContacts":false}""",
        )

        assertThat(decoded.showOnlineStatus).isFalse()
        assertThat(decoded.acceptCallsFromNonContacts).isTrue()
    }

    @Test
    fun codec_aTokenWithBothKeys_obeysTheCanonicalOne() {
        val decoded = privacyPreferencesFromStorage(
            """{"acceptCallsFromNonContacts":false,"allowCallsFromNonContacts":true}""",
        )

        assertThat(decoded.acceptCallsFromNonContacts).isFalse()
    }

    @Test
    fun catalog_theCallsToggleReadsAndWritesTheCanonicalField() {
        val closed = PrivacyCatalog.set(
            PrivacyPreferences(),
            PrivacyToggle.ALLOW_CALLS_FROM_NON_CONTACTS,
            false,
        )

        assertThat(closed.acceptCallsFromNonContacts).isFalse()
        assertThat(PrivacyCatalog.isEnabled(closed, PrivacyToggle.ALLOW_CALLS_FROM_NON_CONTACTS)).isFalse()
        assertThat(PrivacyCatalog.isEnabled(PrivacyPreferences(), PrivacyToggle.ALLOW_CALLS_FROM_NON_CONTACTS))
            .isTrue()
    }

    @Test
    fun codec_persistsEveryField_evenAtDefault() {
        val json = PrivacyPreferences().storageValue
        assertThat(json).contains("showOnlineStatus")
        assertThat(json).contains("blockScreenshots")
        assertThat(json).contains("allowAnalytics")
    }

    @Test
    fun codec_blankOrNull_degradesToDefaults() {
        assertThat(privacyPreferencesFromStorage(null)).isEqualTo(PrivacyPreferences())
        assertThat(privacyPreferencesFromStorage("")).isEqualTo(PrivacyPreferences())
        assertThat(privacyPreferencesFromStorage("   ")).isEqualTo(PrivacyPreferences())
    }

    @Test
    fun codec_malformedToken_degradesToDefaults() {
        assertThat(privacyPreferencesFromStorage("{not json")).isEqualTo(PrivacyPreferences())
        assertThat(privacyPreferencesFromStorage("[]")).isEqualTo(PrivacyPreferences())
    }

    @Test
    fun codec_partialToken_fillsMissingFieldsWithDefaults() {
        val decoded = privacyPreferencesFromStorage("""{"showOnlineStatus":false}""")
        assertThat(decoded.showOnlineStatus).isFalse()
        // Every other field keeps its default.
        assertThat(decoded.showLastSeen).isTrue()
        // #4578 — défaut passé à `false` sur les quatre surfaces.
        assertThat(decoded.allowAnalytics).isFalse()
        assertThat(decoded.blockScreenshots).isFalse()
    }

    @Test
    fun codec_unknownKeys_areIgnored() {
        val decoded = privacyPreferencesFromStorage("""{"blockScreenshots":true,"legacyField":123}""")
        assertThat(decoded.blockScreenshots).isTrue()
    }

    // ---- Lot privacy-settings-iso ----

    @Test
    fun catalog_hasFourteenToggles_theNotifyOnReturnOneReadsAndWritesItsField() {
        assertThat(PrivacyToggle.entries).hasSize(14)
        val closed = PrivacyCatalog.set(PrivacyPreferences(), PrivacyToggle.NOTIFY_CONTACTS_ON_RETURN, false)
        assertThat(closed.notifyContactsOnReturn).isFalse()
        assertThat(PrivacyCatalog.isEnabled(closed, PrivacyToggle.NOTIFY_CONTACTS_ON_RETURN)).isFalse()
    }

    @Test
    fun codec_aBlockStoredBeforeNotifyOnReturn_decodesWithTheValueTrue() {
        val legacy = """{"showOnlineStatus":false,"blockScreenshots":true}"""

        val decoded = privacyPreferencesFromStorage(legacy)

        assertThat(decoded.notifyContactsOnReturn).isTrue()
        assertThat(decoded.showOnlineStatus).isFalse()
        assertThat(decoded.blockScreenshots).isTrue()
    }

    @Test
    fun comingSoon_isExactlyTheFourTogglesWithoutEffect_andRefusesWrites() {
        assertThat(PrivacyCatalog.comingSoon).containsExactly(
            PrivacyToggle.BLOCK_SCREENSHOTS,
            PrivacyToggle.SHARE_USAGE_DATA,
            PrivacyToggle.ALLOW_CONTACT_REQUESTS,
            PrivacyToggle.ALLOW_GROUP_INVITES,
        )
        PrivacyToggle.entries.forEach { toggle ->
            assertThat(PrivacyCatalog.isWritable(toggle)).isEqualTo(!PrivacyCatalog.isComingSoon(toggle))
        }
    }

    @Test
    fun visibleToggles_leaveOutEveryRowThatWritesNothing_butKeepThemInTheCatalog() {
        val shown = PrivacyCategory.entries.flatMap { PrivacyCatalog.visibleToggles(it) }
        assertThat(shown).containsNoneIn(PrivacyCatalog.comingSoon)
        assertThat(PrivacyCatalog.visibleToggles(PrivacyCategory.CONTACTS_GROUPS))
            .containsExactly(PrivacyToggle.ALLOW_CALLS_FROM_NON_CONTACTS)
        assertThat(PrivacyCatalog.visibleToggles(PrivacyCategory.MEDIA_DATA))
            .containsExactly(PrivacyToggle.SAVE_MEDIA_TO_GALLERY, PrivacyToggle.ALLOW_ANALYTICS).inOrder()
        assertThat(PrivacyCatalog.descriptors.map { it.toggle }).containsAtLeastElementsIn(PrivacyCatalog.comingSoon)
    }

    @Test
    fun saveMediaToGallery_hasARealEffectNow_isWritable_andOffByDefault() {
        assertThat(PrivacyCatalog.isWritable(PrivacyToggle.SAVE_MEDIA_TO_GALLERY)).isTrue()
        assertThat(PrivacyPreferences().saveMediaToGallery).isFalse()
    }

    @Test
    fun infoTopics_coverTheFiveRowsWhoseNoteTeachesSomething_onlyOnTheirToggle() {
        val withInfo = PrivacyToggle.entries.filter { PrivacyCatalog.infoTopic(it) != null }
        assertThat(withInfo).containsExactly(
            PrivacyToggle.SHOW_ONLINE_STATUS,
            PrivacyToggle.NOTIFY_CONTACTS_ON_RETURN,
            PrivacyToggle.HIDE_PROFILE_FROM_SEARCH,
            PrivacyToggle.ALLOW_CALLS_FROM_NON_CONTACTS,
            PrivacyToggle.ALLOW_ANALYTICS,
        )
        assertThat(PrivacyInfoTopic.entries.map { it.name }).doesNotContain("READ_RECEIPTS")
        assertThat(PrivacyCatalog.infoTopic(PrivacyToggle.ATTACH_CITY_TO_PUBLICATIONS)).isNull()
        assertThat(PrivacyCatalog.infoTopic(PrivacyToggle.ALLOW_ANALYTICS)).isEqualTo(PrivacyInfoTopic.ANALYTICS)
    }

    // ---- « Joindre ma ville à mes publications » ----

    @Test
    fun attachCity_isOptOut_writableAndVisible_andReadsWritesItsField() {
        assertThat(PrivacyPreferences().attachCityToPublications).isTrue()
        assertThat(PrivacyCatalog.isWritable(PrivacyToggle.ATTACH_CITY_TO_PUBLICATIONS)).isTrue()
        assertThat(PrivacyCatalog.visibleToggles(PrivacyCategory.VISIBILITY)).contains(PrivacyToggle.ATTACH_CITY_TO_PUBLICATIONS)
        val closed = PrivacyCatalog.set(PrivacyPreferences(), PrivacyToggle.ATTACH_CITY_TO_PUBLICATIONS, false)
        assertThat(closed.attachCityToPublications).isFalse()
        assertThat(closed.notifyContactsOnReturn).isTrue()
        assertThat(PrivacyCatalog.isEnabled(closed, PrivacyToggle.ATTACH_CITY_TO_PUBLICATIONS)).isFalse()
    }

    @Test
    fun codec_aBlockStoredBeforeAttachCity_decodesWithTheValueTrue() {
        val decoded = privacyPreferencesFromStorage("""{"showOnlineStatus":false,"notifyContactsOnReturn":false}""")

        assertThat(decoded.attachCityToPublications).isTrue()
        assertThat(decoded.notifyContactsOnReturn).isFalse()
    }

    // ---- « Connaissance automatique » (#14528, #14406) : pas de défaut stocké ----

    @Test
    fun autoAcquaintance_isUnsetByDefault_neverGuessed() {
        // `nil` = jamais réglé : l'affichage suit l'âge, jamais un booléen inventé.
        assertThat(PrivacyPreferences().autoAcquaintance).isNull()
    }

    @Test
    fun codec_aBlockStoredBeforeAutoAcquaintance_decodesUnset_notTrue() {
        val decoded = privacyPreferencesFromStorage("""{"showOnlineStatus":false,"blockScreenshots":true}""")

        assertThat(decoded.autoAcquaintance).isNull()
        assertThat(decoded.showOnlineStatus).isFalse()
        assertThat(decoded.blockScreenshots).isTrue()
    }

    @Test
    fun codec_theStoredAutoAcquaintanceChoice_roundTrips() {
        assertThat(privacyPreferencesFromStorage(PrivacyPreferences(autoAcquaintance = false).storageValue).autoAcquaintance).isFalse()
        assertThat(privacyPreferencesFromStorage(PrivacyPreferences(autoAcquaintance = true).storageValue).autoAcquaintance).isTrue()
        // Un jeton qui ne porte pas la clé ne l'invente pas à la relecture.
        assertThat(privacyPreferencesFromStorage("""{"autoAcquaintance":false}""").autoAcquaintance).isFalse()
    }

    @Test
    fun codec_aNonBooleanAutoAcquaintance_decodesUnset_neverGuessed() {
        assertThat(privacyPreferencesFromStorage("""{"autoAcquaintance":"oui"}""").autoAcquaintance).isNull()
    }
}
