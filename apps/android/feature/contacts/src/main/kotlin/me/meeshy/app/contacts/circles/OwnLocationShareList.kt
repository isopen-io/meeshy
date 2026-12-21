package me.meeshy.app.contacts.circles

import android.Manifest
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import me.meeshy.feature.contacts.R
import me.meeshy.sdk.model.avatar.AvatarContext
import me.meeshy.sdk.model.rail.RailChoice
import me.meeshy.sdk.model.relation.OwnLocationCandidate
import me.meeshy.sdk.model.relation.OwnLocationShareBoard
import me.meeshy.sdk.model.relation.OwnLocationShareSection
import me.meeshy.sdk.model.relation.OwnLocationShareSections
import me.meeshy.sdk.model.relation.SharedLocationPrecision
import me.meeshy.sdk.model.relation.SharedLocationShareDuration
import me.meeshy.sdk.theme.DynamicColorGenerator
import me.meeshy.ui.component.MeeshyAvatar
import me.meeshy.ui.component.kit.MeeshyButton
import me.meeshy.ui.component.kit.MeeshyButtonWidth
import me.meeshy.ui.component.kit.MeeshyChip
import me.meeshy.ui.component.kit.MeeshyChipRow
import me.meeshy.ui.component.kit.MeeshyChipRowLayout
import me.meeshy.ui.component.kit.MeeshyChipRowMode
import me.meeshy.ui.component.kit.MeeshyChipRowSurface
import me.meeshy.ui.component.kit.MeeshySegmented
import me.meeshy.ui.component.kit.MeeshySegmentedOption
import me.meeshy.ui.component.people.PeopleSearchField
import me.meeshy.ui.component.rememberPresence
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyTheme
import me.meeshy.ui.theme.hexColor

internal object OwnLocationShareTags {
    const val SEARCH: String = "own-location-share-search"
    const val RAIL: String = "own-location-share-rail"
    const val LIST: String = "own-location-share-list"
}

@Composable
internal fun ShareMine(
    state: OwnLocationSharingState,
    onShare: (Set<String>, SharedLocationPrecision, SharedLocationShareDuration) -> Unit,
    onStop: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val someone = stringResource(R.string.circles_locations_someone)
    val candidates = remember(state.viewers, state.links, state.directory, someone) { state.candidates(someone) }
    val sharingWith = remember(state.viewers) { state.viewers.map { it.userId }.toSet() }
    var chosen by rememberSaveable(sharingWith) { mutableStateOf(sharingWith.toList()) }
    var precision by rememberSaveable { mutableStateOf(SharedLocationPrecision.NEIGHBORHOOD) }
    var duration by rememberSaveable { mutableStateOf(SharedLocationShareDuration.ONE_HOUR) }
    var query by rememberSaveable { mutableStateOf("") }
    var savedSection by rememberSaveable { mutableStateOf<String?>(null) }
    val selected: RailChoice<OwnLocationShareSection> = remember(savedSection) {
        OwnLocationShareSection.entries.firstOrNull { it.name == savedSection }?.let { RailChoice.Section(it) } ?: RailChoice.All
    }
    val board = remember(candidates, state.recents, selected, query) {
        OwnLocationShareSections.board(candidates, state.recents, selected, query)
    }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        onShare(chosen.toSet(), precision, duration)
    }
    Column(modifier, verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(stringResource(R.string.map_share_people), style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
        if (candidates.isNotEmpty()) {
            PeopleSearchField(
                query = query,
                onQueryChange = { query = it },
                placeholder = stringResource(R.string.map_share_search),
                modifier = Modifier.testTag(OwnLocationShareTags.SEARCH),
            )
            ShareSectionRail(board = board, onSelect = { choice -> savedSection = (choice as? RailChoice.Section)?.key?.name })
        }
        LazyColumn(
            modifier = Modifier.weight(1f, fill = false).fillMaxWidth().testTag(OwnLocationShareTags.LIST),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            if (board.rows.isEmpty()) {
                item(key = "empty", contentType = "empty") {
                    Text(
                        stringResource(if (candidates.isEmpty()) R.string.map_share_empty else R.string.map_share_no_match),
                        style = MaterialTheme.typography.bodyMedium,
                    )
                }
            }
            items(board.rows, key = { it.userId }, contentType = { "person" }) { person ->
                ShareCandidateRow(
                    person = person,
                    isSelected = person.userId in chosen,
                    onToggle = { chosen = if (person.userId in chosen) chosen - person.userId else chosen + person.userId },
                    onStop = if (person.userId in sharingWith) { { onStop(person.userId) } } else null,
                )
            }
            item(key = "precision", contentType = "segmented") {
                MeeshySegmented(
                    label = stringResource(R.string.map_share_precision),
                    selected = precision,
                    onSelect = { precision = it },
                    options = SharedLocationPrecision.entries.map { MeeshySegmentedOption(it, stringResource(precisionRes(it))) },
                    modifier = Modifier.padding(top = 8.dp),
                )
            }
            item(key = "duration", contentType = "segmented") {
                MeeshySegmented(
                    label = stringResource(R.string.map_share_duration),
                    selected = duration,
                    onSelect = { duration = it },
                    options = listOf(
                        MeeshySegmentedOption(SharedLocationShareDuration.ONE_HOUR, stringResource(R.string.map_share_one_hour)),
                        MeeshySegmentedOption(SharedLocationShareDuration.EIGHT_HOURS, stringResource(R.string.map_share_eight_hours)),
                    ),
                    modifier = Modifier.padding(top = 8.dp),
                )
            }
        }
        state.problem?.let { Text(stringResource(problemRes(it)), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error) }
        MeeshyButton(
            title = stringResource(R.string.map_share_send),
            onClick = { ask.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)) },
            icon = MeeshyIcons.Location,
            width = MeeshyButtonWidth.Fill,
            enabled = chosen.isNotEmpty() && !state.isBusy,
            isPending = state.isBusy,
        )
    }
}

@Composable
private fun ShareSectionRail(board: OwnLocationShareBoard, onSelect: (RailChoice<OwnLocationShareSection>) -> Unit) {
    val rail = board.rail
    if (!rail.showsRail) return
    val all: RailChoice<OwnLocationShareSection> = RailChoice.All
    val chips = listOf(MeeshyChip(id = all, title = stringResource(R.string.contacts_rail_all))) +
        rail.sections.map { section ->
            val choice: RailChoice<OwnLocationShareSection> = RailChoice.Section(section.key)
            MeeshyChip(id = choice, title = stringResource(sectionRes(section.key)))
        }
    MeeshyChipRow(
        chips = chips,
        selection = setOf(rail.active),
        label = stringResource(R.string.contacts_rail_label),
        onChange = { _, tapped -> onSelect(tapped) },
        modifier = Modifier.fillMaxWidth().testTag(OwnLocationShareTags.RAIL),
        mode = MeeshyChipRowMode.Single,
        layout = MeeshyChipRowLayout.Scroll,
        surface = MeeshyChipRowSurface.OnMedia,
    )
}

@Composable
private fun ShareCandidateRow(
    person: OwnLocationCandidate,
    isSelected: Boolean,
    onToggle: () -> Unit,
    onStop: (() -> Unit)?,
) {
    val accentHex = remember(person.userId, person.name) { DynamicColorGenerator.profileAccentHex(person.userId, person.name) }
    val mode = if (MeeshyTheme.isDark) DynamicColorGenerator.ThemeMode.DARK else DynamicColorGenerator.ThemeMode.LIGHT
    val accent = hexColor(accentHex)
    val ink = remember(accentHex, mode) { hexColor(DynamicColorGenerator.adaptedColor(accentHex, mode)) }
    val circle = person.circle?.let { circleLabel(it) }
    val details = remember(person.username, circle) {
        listOfNotNull(person.username?.takeIf { it.isNotBlank() }?.let { "@$it" }, circle).joinToString(" · ")
    }
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Row(
            Modifier
                .weight(1f)
                .heightIn(min = 56.dp)
                .toggleable(value = isSelected, role = Role.Checkbox, onValueChange = { onToggle() }),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            MeeshyAvatar(
                name = person.name,
                context = AvatarContext.UserListItem,
                containerColor = accent,
                presence = rememberPresence(person.userId),
                imageUrl = person.avatarUrl,
                userId = person.userId,
            )
            Column(Modifier.weight(1f)) {
                Text(
                    person.name,
                    color = ink,
                    style = MaterialTheme.typography.bodyLarge,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                if (details.isNotEmpty()) {
                    Text(details, color = ink, style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
            ShareSelectionMark(isSelected = isSelected, accent = ink)
        }
        if (onStop != null) {
            TextButton(onClick = onStop) {
                Text(stringResource(R.string.map_share_stop, person.name), style = MaterialTheme.typography.labelSmall)
            }
        }
    }
}

@Composable
private fun ShareSelectionMark(isSelected: Boolean, accent: Color) {
    Box(
        Modifier
            .size(22.dp)
            .background(if (isSelected) accent else Color.Transparent, CircleShape)
            .border(1.5.dp, if (isSelected) accent else MeeshyTheme.tokens.textMuted, CircleShape),
        contentAlignment = Alignment.Center,
    ) {
        if (isSelected) Icon(MeeshyIcons.Check, contentDescription = null, tint = MeeshyTheme.tokens.backgroundPrimary, modifier = Modifier.size(14.dp))
    }
}

private fun sectionRes(section: OwnLocationShareSection): Int = when (section) {
    OwnLocationShareSection.RECENTS -> R.string.map_share_section_recents
    OwnLocationShareSection.BLOOD -> R.string.map_share_section_blood
    OwnLocationShareSection.CLOSE -> R.string.map_share_section_close
    OwnLocationShareSection.FRIENDS -> R.string.map_share_section_friends
    OwnLocationShareSection.ACQUAINTANCES -> R.string.map_share_section_acquaintances
}
