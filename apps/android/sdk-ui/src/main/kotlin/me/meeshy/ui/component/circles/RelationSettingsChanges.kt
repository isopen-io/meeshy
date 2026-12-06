package me.meeshy.ui.component.circles

import androidx.compose.runtime.staticCompositionLocalOf
import kotlinx.coroutines.flow.Flow
import me.meeshy.sdk.model.relation.RelationSettingsChangedEvent

/**
 * `relation:settings-changed` de la session (#19397, #22123), fourni à la racine (`MainActivity`) : un réglage accordé à
 * une personne a changé sur un autre de MES appareils, et la fiche ouverte relit SA famille. Absent, rien ne se relit
 * d'ici l'ouverture suivante.
 */
val LocalRelationSettingsChanges = staticCompositionLocalOf<Flow<RelationSettingsChangedEvent>?> { null }
