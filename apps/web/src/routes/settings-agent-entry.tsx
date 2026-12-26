import { GlyphSvg } from '@/components/glyph';
import { SETTINGS_GLYPHS } from '@/components/glyphs-settings';
import { GroupedSection, RowIcon } from '@/components/grouped-section';
import { translateAgent } from '@/lib/i18n-agent-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { AGENT_PANEL, PANEL_PARAM } from '@/lib/settings/panels';
import { useAgentCatalog } from '@/lib/use-agent-catalog';
import { Link } from '@/routes/route-table';
import { loadVoletsPanel } from '@/routes/settings-panel-modules';
import { Chevron, ROW_LINK, RowText } from '@/routes/settings-row-parts';

/** La rangée « Agent Meeshy » de l'accueil des réglages (#24284) : elle mène au volet, chargé à la demande. */
export function AgentEntrySection({ language }: { readonly language: InterfaceLanguage }) {
  if (!useAgentCatalog(language)) return null;
  const title = translateAgent(language, 'agent.title');
  return (
    <GroupedSection id="settings-agent-entry" title={title.toLocaleUpperCase(language)} icon={<GlyphSvg glyph={SETTINGS_GLYPHS.sparkle} size={12} />}>
      <Link to="settings" search={{ [PANEL_PARAM]: AGENT_PANEL }} data-settings-agent onPointerDown={() => void loadVoletsPanel()} {...ROW_LINK} className="btn-press-fade flex items-center gap-3 px-3.5 py-2.5 text-start focus-visible:outline-2">
        <RowIcon>
          <GlyphSvg glyph={SETTINGS_GLYPHS.sparkle} size={15} />
        </RowIcon>
        <RowText label={title} caption={translateAgent(language, 'agent.row.hint')} />
        <Chevron />
      </Link>
    </GroupedSection>
  );
}
