import { sectionId } from './text';
import type { ContentPage, Question, Section } from './type';

/**
 * LA FAQ EN VOLETS (#21170, planche vitrine § 6).
 *
 * Une question est un `<details>` : le navigateur l'ouvre et le ferme sans
 * script, la recherche dans la page trouve le texte replié, et plusieurs
 * volets restent ouverts à la fois pour comparer (aucun `name`, donc rien
 * d'exclusif). Le titre du thème est un titre de SECTION, jamais un titre dans
 * le résumé : un lecteur d'écran expose `summary` comme un bouton et jette le
 * titre qu'il contiendrait.
 *
 * L'ANCRE EST SUR LA RÉPONSE, pas sur le volet. Un navigateur qui suit
 * `/faq#qui-traduit-mes-messages` ouvre le `<details>` qui CONTIENT la cible
 * (Chromium, donc la coque Android, et Firefox) ; une ancre posée sur le volet
 * lui-même le laisserait fermé. Là où le navigateur ne sait pas ouvrir le
 * volet (Safari d'avant la révélation des `<details>`), la puce de thème mène
 * toujours au groupe de la question, et la question s'ouvre d'un toucher.
 */
export const isQuestionSection = (section: Section): boolean =>
  section.blocks.some((block) => block.kind === 'questions');

export const questionItems = (page: ContentPage): readonly Question[] =>
  page.sections.flatMap((section) => section.blocks.flatMap((block) => (block.kind === 'questions' ? block.items : [])));

export const isQuestionPage = (page: ContentPage): boolean => page.sections.some(isQuestionSection);

/** La première question de la page se tient ouverte : on voit d'emblée qu'une question se déplie. */
export function QuestionPanels({ items, openFirst }: { items: readonly Question[]; openFirst: boolean }) {
  return (
    <div className="inst-qa-list">
      {items.map((item, i) => (
        <details key={item.question} className="inst-qa" open={openFirst && i === 0}>
          <summary>{item.question}</summary>
          <div className="inst-qa-answer" id={sectionId(item.question)}>
            <p>{item.answer}</p>
          </div>
        </details>
      ))}
    </div>
  );
}

/**
 * LES THÈMES SUR TÉLÉPHONE — des puces qui sont des ANCRES, pas des filtres :
 * aucun script, aucune question cachée. La rangée défile de côté en elle-même,
 * jamais la page.
 */
export function ThemeChips({ sections, label }: { sections: readonly Section[]; label: string }) {
  return (
    <nav className="inst-chips" aria-label={label}>
      <ul>
        {sections.map((section) => (
          <li key={section.title}>
            <a className="inst-chip" href={`#${sectionId(section.title)}`}>
              {section.title}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
