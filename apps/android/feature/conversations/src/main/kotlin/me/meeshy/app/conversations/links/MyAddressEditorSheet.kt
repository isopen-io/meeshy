package me.meeshy.app.conversations.links

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import me.meeshy.feature.conversations.R
import me.meeshy.sdk.model.profile.MyAddressDraft
import me.meeshy.sdk.model.profile.MyAddressGlyph
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.ui.component.circles.levelTitle
import me.meeshy.ui.component.kit.MeeshyChoiceContent
import me.meeshy.ui.component.kit.MeeshyChoiceItem
import me.meeshy.ui.component.kit.MeeshyChoiceSelection
import me.meeshy.ui.component.kit.MeeshyChoiceTiles
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

private const val GLYPH_COLUMNS = 4
private const val CIRCLE_COLUMNS = 3

/**
 * La feuille d'une adresse (iOS `MyAddressForm`) : titre, adresse, glyphe et cercle qui la voit en tuiles de choix (K47), état
 * affiché. Enregistrer ferme la feuille aussitôt : la liste a déjà la ligne (mise à jour optimiste), un refus du serveur la
 * retire avec un toast. Le cercle choisi est celui qui part au serveur, tel quel.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun MyAddressEditorSheet(
    initial: MyAddressDraft,
    isNew: Boolean,
    accent: Color,
    onDismiss: () -> Unit,
    onSave: (MyAddressDraft) -> Unit,
) {
    var draft by remember { mutableStateOf(initial) }
    val check = draft.check()
    val problem = when {
        draft.url.isNotBlank() && check.url == null -> stringResource(R.string.links_face_address_url_invalid)
        draft.title.isNotBlank() && check.title == null -> stringResource(R.string.links_face_address_title_invalid)
        else -> null
    }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .navigationBarsPadding()
                .imePadding()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = MeeshySpacing.lg)
                .padding(bottom = MeeshySpacing.lg),
            verticalArrangement = Arrangement.spacedBy(MeeshySpacing.lg),
        ) {
            Text(
                stringResource(if (isNew) R.string.links_face_address_new_title else R.string.links_face_address_edit_title),
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.Bold,
                color = MeeshyTheme.tokens.textPrimary,
            )
            LinkField(
                label = stringResource(R.string.links_face_address_field_title),
                value = draft.title,
                onValueChange = { draft = draft.copy(title = it) },
                accent = accent,
                placeholder = stringResource(R.string.links_face_address_field_title_placeholder),
            )
            LinkField(
                label = stringResource(R.string.links_face_address_field_url),
                value = draft.url,
                onValueChange = { draft = draft.copy(url = it) },
                accent = accent,
                placeholder = stringResource(R.string.links_face_address_field_url_placeholder),
                keyboardType = KeyboardType.Uri,
                lowercase = true,
            )
            GlyphChoice(selected = draft.glyph, accent = accent, onSelect = { draft = draft.copy(glyph = it) })
            CircleChoice(selected = draft.circle, accent = accent, onSelect = { draft = draft.copy(circle = it) })
            ShownSwitch(checked = draft.isShown, onChange = { draft = draft.copy(isShown = it) })
            AnimatedLinkFormError(problem)
            LinkPrimaryButton(
                text = stringResource(R.string.links_face_address_save),
                enabled = check.isValid,
                isLoading = false,
                accent = accent,
                onClick = { onSave(draft) },
            )
        }
    }
}

@Composable
private fun GlyphChoice(selected: MyAddressGlyph, accent: Color, onSelect: (MyAddressGlyph) -> Unit) {
    val items = MyAddressGlyph.entries.map { glyph ->
        MeeshyChoiceItem(id = glyph.wire, title = stringResource(glyph.titleRes()), icon = glyph.icon())
    }
    ChoiceGroup(label = stringResource(R.string.links_face_address_glyph)) {
        MeeshyChoiceTiles(
            items = items,
            selection = MeeshyChoiceSelection.Single(selected.wire),
            onSelect = { id -> onSelect(MyAddressGlyph.fromWire(id)) },
            content = MeeshyChoiceContent.Icon,
            columns = GLYPH_COLUMNS,
            tint = accent,
        )
    }
}

@Composable
private fun CircleChoice(selected: RelationLevel, accent: Color, onSelect: (RelationLevel) -> Unit) {
    val items = RelationLevel.entries.map { level ->
        MeeshyChoiceItem(id = level.wire, title = levelTitle(level, null))
    }
    ChoiceGroup(label = stringResource(R.string.links_face_address_circle)) {
        MeeshyChoiceTiles(
            items = items,
            selection = MeeshyChoiceSelection.Single(selected.wire),
            onSelect = { id -> onSelect(RelationLevel.of(id)) },
            columns = CIRCLE_COLUMNS,
            tint = accent,
        )
    }
}

@Composable
private fun ChoiceGroup(label: String, content: @Composable () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xsPlus)) {
        Text(label, style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold, color = MeeshyTheme.tokens.textPrimary)
        content()
    }
}

@Composable
private fun ShownSwitch(checked: Boolean, onChange: (Boolean) -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .toggleable(value = checked, role = Role.Switch, onValueChange = onChange),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            stringResource(R.string.links_face_address_shown),
            style = MaterialTheme.typography.bodyLarge,
            color = MeeshyTheme.tokens.textPrimary,
            modifier = Modifier.weight(1f),
        )
        Switch(checked = checked, onCheckedChange = null)
    }
}
