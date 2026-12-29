import { LANDING_COPY } from '../landing/landing-copy';
import { SiteFooter, SiteHeader, footerGroupOf, sitePageLabel, type SitePage } from '../landing/site-chrome';
import { BrandSignature } from './brand-signature';
import { ContactCards } from './contact-cards';
import { QuestionPanels, ThemeChips, isQuestionPage, isQuestionSection } from './faq-panels';
import { LanguageMenu } from './language-menu';
import { meeViewSrc } from './mee-views';
import { readingMinutes, sectionId } from './text';
import type { Block, Card, FramedRow, ContentPage, MeeView, Section } from './type';

/**
 * LE RENDU DES SEPT PAGES INSTITUTIONNELLES.
 *
 * Un composant, sept contenus. Ces pages sont PRÉCHAUFFÉES en HTML statique
 * (`scripts/prerender-institutional.tsx`) : elles ne montent aucun composant
 * client, n'embarquent aucun script, et ne paient donc pas un octet du socle
 * applicatif. C'est ce que #5554 demande, et c'est aussi ce qui en fait le
 * premier essai réel du routage en production — sans session, sans API, sans
 * temps réel, elles ne peuvent échouer que sur le routage lui-même.
 *
 * Elles portent l'en-tête et le pied de meeshy.me (`landing/site-chrome.tsx`,
 * #10071), dans la copie FRANÇAISE de la landing : c'est la langue de leur
 * contenu. Le sélecteur de langue mène à la landing de la langue choisie
 * (`LanguageMenu`) — ces pages ne sont pas traduites, il ne le prétend pas.
 *
 * Rendues par `react-dom/server`, comme la landing : un composant partagé ne
 * peut avoir qu'un seul moteur de rendu hors de Vite (`preact-render-to-string`
 * ne lit pas un élément React — il rendait une chaîne VIDE, sans erreur).
 */
const COPY = LANDING_COPY.fr;

function Chips({ items }: { items: readonly string[] }) {
  return (
    <ul className="ms-5 list-disc space-y-1.5">
      {items.map((item) => (
        <li key={item}>{item}</li>
      ))}
    </ul>
  );
}

function BlockCard({ card }: { card: Card }) {
  return (
    <li
      className="rounded-card p-4"
      style={{ backgroundColor: 'var(--color-ios-card)', border: '0.5px solid var(--color-edge)' }}
    >
      <h3 className="text-body font-semibold" style={{ color: 'var(--color-ios-ink)' }}>
        {card.title}
      </h3>
      {card.body ? <p className="mt-1.5">{card.body}</p> : null}
      {card.items ? <div className="mt-2">{Chips({ items: card.items })}</div> : null}
      {card.mention ? (
        /* La ligne qui QUALIFIE la carte — un tarif, une durée. Capitales
           espacées, comme la charte le demande pour un qualifiant. */
        <p className="mt-2 text-caption font-semibold uppercase" style={{ color: 'var(--color-ios-brand)', letterSpacing: '0.08em' }}>
          {card.mention}
        </p>
      ) : null}
    </li>
  );
}

function FramedRowView({ row }: { row: FramedRow }) {
  if (row.href === undefined) return <li>{row.text}</li>;
  return (
    <li>
      {/* Une adresse qu'on ne peut pas ouvrir d'un geste est une adresse qu'il
          faut recopier à la main — deux gestes de trop sur le chemin nominal. */}
      <a href={row.href} className="underline underline-offset-2" style={{ color: 'var(--color-ios-brand)' }}>
        {row.text}
      </a>
    </li>
  );
}

/**
 * MEE DANS LA PAGE (#9034) — le sticker en image (`mee-views.ts` dit
 * pourquoi un fichier), animé par son propre SVG, aucun script. Le dessin
 * est décoratif (`alt` vide) : la légende porte le sens. Seule la scène de
 * tête part avec la page ; celles des sections attendent l'approche du
 * lecteur (`loading="lazy"`), leurs `width`/`height` gardant la place.
 */
function MeeFigure({ view, size, lead }: { view: MeeView; size: number; lead?: boolean }) {
  return (
    <figure
      data-mee-view={view.sticker}
      className="rounded-card p-4"
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 16,
        margin: 0,
        backgroundColor: lead === true ? 'color-mix(in srgb, var(--color-ios-brand) 8%, transparent)' : 'var(--color-ios-card)',
      }}
    >
      <img
        src={meeViewSrc(view)}
        width={size}
        height={size}
        alt=""
        loading={lead === true ? undefined : 'lazy'}
        style={{ flex: 'none' }}
      />
      <figcaption className={lead === true ? 'font-medium' : undefined}>{view.caption}</figcaption>
    </figure>
  );
}

/**
 * Le `switch` est EXHAUSTIF et sans `default` — repris de l'ancienne refonte,
 * avec sa raison : un sixième genre ajouté au type somme ne compilera pas tant
 * qu'il n'est pas rendu. Un `default` qui rendrait `null` transformerait cette
 * erreur de compilation en un bloc SILENCIEUSEMENT absent de la page.
 */
function RenderedBlock({ block, lead }: { block: Block; lead: boolean }) {
  switch (block.kind) {
    case 'paragraphes':
      return (
        <>
          {block.body.map((text) => (
            <p key={text}>{text}</p>
          ))}
        </>
      );
    case 'list':
      return <Chips items={block.items} />;
    case 'questions':
      return <QuestionPanels items={block.items} openFirst={lead} />;
    case 'cartes':
      return (
        <ul className="grid gap-3 sm:grid-cols-2">
          {block.cards.map((card) => (
            <BlockCard key={card.title} card={card} />
          ))}
        </ul>
      );
    case 'accent':
      return (
        <p
          className="rounded-card px-4 py-3 font-medium"
          style={{
            backgroundColor: 'color-mix(in srgb, var(--color-ios-brand) 10%, transparent)',
            borderInlineStart: '3px solid var(--color-ios-brand)',
          }}
        >
          {block.body}
        </p>
      );
    case 'encadre':
      return (
        <ul
          className="space-y-1.5 rounded-card p-4"
          style={{ backgroundColor: 'var(--color-ios-card)', border: '0.5px solid var(--color-edge)' }}
        >
          {block.rows.map((row) => (
            <FramedRowView key={row.text} row={row} />
          ))}
        </ul>
      );
    case 'mee':
      return (
        <div className="grid gap-3 sm:grid-cols-2">
          {block.views.map((view) => (
            <MeeFigure key={view.sticker} view={view} size={96} />
          ))}
        </div>
      );
  }
}

/**
 * Un thème de questions s'annonce par un surtitre (planche vitrine § 6) : ce
 * sont les questions qu'on lit, le thème ne fait que les ranger. `lead`
 * désigne la section qui tient ouverte la première question de la page.
 */
function RenderedSection({ section, lead }: { section: Section; lead: boolean }) {
  const theme = isQuestionSection(section);
  return (
    <section id={sectionId(section.title)} className={theme ? 'inst-section inst-section--theme' : 'inst-section mt-8 md:mt-12'}>
      {theme ? (
        <h2 className="inst-theme-title">{section.title}</h2>
      ) : (
        <h2 className="text-thread leading-snug font-bold md:text-[1.625rem]" style={{ color: 'var(--color-ios-ink)' }}>
          {section.title}
        </h2>
      )}
      <div className={theme ? 'inst-theme-body' : 'mt-3 space-y-3'}>
        {section.blocks.map((block, i) => (
          <RenderedBlock key={i} block={block} lead={lead && i === section.blocks.findIndex((b) => b.kind === 'questions')} />
        ))}
      </div>
    </section>
  );
}

/** Un sommaire n'a de sens qu'au-delà de trois sections ; au-delà de six, le téléphone le replie (planche vitrine § 5). */
const TOC_MIN_SECTIONS = 4;
const TOC_OPEN_MAX = 6;
const TOC_LABEL = 'Sur cette page';
/** Une page de questions se parcourt par thèmes : puces sur téléphone, sommaire « Thèmes » en bureau (planche vitrine § 6). */
const THEMES_LABEL = 'Thèmes';

function TocLinks({ sections }: { sections: readonly Section[] }) {
  return (
    <ol>
      {sections.map((section) => (
        <li key={section.title}>
          <a href={`#${sectionId(section.title)}`}>{section.title}</a>
        </li>
      ))}
    </ol>
  );
}

/**
 * LE FIL D'ARIANE — le groupe du pied qui range la page, puis la page. Le
 * groupe n'est pas une page : il se dit sans lien. Le séparateur est dessiné
 * par la feuille, hors de l'arbre d'accessibilité.
 */
function Breadcrumb({ route }: { route: SitePage }) {
  const group = footerGroupOf(COPY, route);
  return (
    <nav className="inst-crumb" aria-label="Fil d’Ariane">
      <ol>
        {group === undefined ? null : <li>{group}</li>}
        <li>
          <a href={`/${route}`} aria-current="page">
            {sitePageLabel(COPY, route)}
          </a>
        </li>
      </ol>
    </nav>
  );
}

/**
 * LA CARTE D'AIDE — la rangée de suite, dans une carte : le premier lien est
 * l'appel principal, les autres restent discrets. Une page ne pousse pas cinq
 * boutons pleins à égalité.
 */
function HelpCard({ run }: { run: ContentPage['run'] }) {
  return (
    <section className="inst-help" aria-labelledby="inst-help-title">
      <h2 id="inst-help-title">{run.title}</h2>
      {run.hero ? <p>{run.hero}</p> : null}
      <div className="inst-actions">
        {run.links.map((link, i) => (
          <a key={link.href} href={link.href} className={`ld-btn ld-btn--${i === 0 ? 'primary' : 'ghost'}`}>
            {link.label}
          </a>
        ))}
      </div>
    </section>
  );
}

export function InstitutionalPage({ page, route, version, buildNumber }: { page: ContentPage; route: SitePage; version: string; buildNumber?: number | null | undefined }) {
  const themed = isQuestionPage(page);
  const tocSections = themed ? page.sections.filter(isQuestionSection) : page.sections;
  const toc = tocSections.length >= TOC_MIN_SECTIONS;
  const tocLabel = themed ? THEMES_LABEL : TOC_LABEL;
  const leadSection = page.sections.findIndex(isQuestionSection);
  return (
    /* L'encre PLEINE sur tout le corps — charte règle 18 : « l'encre du contenu
       est --color-text ; le gris est réservé à ce qu'on peut ne pas lire ». La
       première version posait l'encre SECONDAIRE ici, ce qui faisait lire une
       politique de confidentialité entière en couleur d'accompagnement. Seuls
       le fil d'Ariane, la date et le pied prennent l'encre atténuée. */
    <div className="flex min-h-dvh flex-col" style={{ backgroundColor: 'var(--color-ios-surface)', color: 'var(--color-ios-ink)' }}>
      <a href="#contenu" className="skip-link">
        Aller au contenu
      </a>

      <SiteHeader language="fr" copy={COPY} onLanding={false} languageControl={<LanguageMenu language="fr" copy={COPY} />} />

      {/* La colonne de lecture : 44 rem au plus (≈ 70 signes par ligne), des
          marges qui s'élargissent avec l'écran — jamais un texte collé au bord.
          En bureau, le sommaire se colle à sa gauche (planche vitrine § 5). */}
      <main id="contenu" className={toc ? 'inst-main inst-main--toc grow text-body leading-relaxed' : 'inst-main grow text-body leading-relaxed'}>
        {toc ? (
          <aside className="inst-toc-side">
            <nav aria-label={tocLabel}>
              <h2>{tocLabel}</h2>
              <TocLinks sections={tocSections} />
            </nav>
          </aside>
        ) : null}
        <div className="inst-column">
          <div className="inst-doc-head">
            <Breadcrumb route={route} />
            <h1 className="inst-h1">{page.title}</h1>
            <p className="inst-meta">
              {page.mention ? <span>{page.mention}</span> : null}
              <span>{readingMinutes(page)} min de lecture</span>
            </p>
            {page.hero ? <p className="text-secondary">{page.hero}</p> : null}
            {page.mee ? (
              <div className="mt-3">
                <MeeFigure view={page.mee} size={132} lead />
              </div>
            ) : null}
          </div>

          {page.contact ? <ContactCards cards={page.contact} /> : null}

          {toc && themed ? (
            <div className="inst-toc-phone">
              <ThemeChips sections={tocSections} label={tocLabel} />
            </div>
          ) : null}
          {toc && !themed ? (
            <nav className="inst-toc-phone" aria-label={TOC_LABEL}>
              <details className="inst-toc" open={page.sections.length <= TOC_OPEN_MAX}>
                <summary>{TOC_LABEL}</summary>
                <TocLinks sections={page.sections} />
              </details>
            </nav>
          ) : null}

          {page.sections.map((section, i) => (
            <RenderedSection key={section.title} section={section} lead={i === leadSection} />
          ))}

          <HelpCard run={page.run} />
        </div>
      </main>

      <SiteFooter language="fr" copy={COPY} onLanding={false} languageLinks={false}>
        <div className="ld-wrap ld-footer-signature">
          <BrandSignature version={version} buildNumber={buildNumber} language="fr" />
        </div>
      </SiteFooter>
    </div>
  );
}
