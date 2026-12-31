import { ChromeActionDisc } from '@/components/chrome-action';
import { translate } from '@/lib/i18n-catalog';
import { translateLinkFamilies } from '@/lib/i18n-link-families-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { HUB_FAMILIES, LINK_FAMILIES, RowMore } from '@/routes/link-families-parts';
import { LinksFace } from '@/routes/links-face';
import { LINKS_HUB_TOP_RESERVE, LinksGlyph, LinksHeader } from '@/routes/links-parts';
import { href, navigate } from '@/routes/route-table';

/**
 * **MES LIENS — LA FACE LIENS** (#6361, #6408–#6410, #18880) — premier barreau de l'échelle,
 * planche `Moi-Liens` (#19341) : en-tête avec retour et « + », puis `LinksFace`. « + » offre les trois
 * créations ; la communauté n'en a pas, on y administre des communautés.
 *
 * **Le couloir des disques flottants.** L'en-tête (64) finit au-dessus ; la
 * première carte commence SOUS le couloir 126 → 178 au repos (`LINKS_HUB_TOP_RESERVE`).
 * `scripts/check-links.mjs` le mesure.
 */
export default function LinksScreen() {
  const language = currentInterfaceLanguage();
  const creations = HUB_FAMILIES.flatMap((family) => {
    const spec = LINK_FAMILIES[family];
    const create = spec.create;
    return create === null ? [] : [{ name: `create-${family}`, label: create.label(language), glyph: spec.glyph, tint: spec.tint, onSelect: () => navigate(href(create.to)) }];
  });

  return (
    <div className="relative flex h-dvh flex-col overflow-hidden pt-safe">
      <LinksHeader language={language} back="list" backLabel={translate(language, 'pending.back')} title={translate(language, 'root.menu.links')}
        more={
          <RowMore
            label={translateLinkFamilies(language, 'links.created.create')}
            items={creations}
            trigger={
              <ChromeActionDisc>
                <LinksGlyph name="plusCircle" size={20} />
              </ChromeActionDisc>
            }
          />
        }
      />
      <main id="contenu" className="flex-1 overflow-y-auto px-4 pb-safe">
        <div className="mx-auto max-w-xl pb-24" style={{ paddingTop: LINKS_HUB_TOP_RESERVE }}>
          <LinksFace language={language} />
        </div>
      </main>
    </div>
  );
}
