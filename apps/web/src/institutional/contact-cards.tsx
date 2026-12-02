import type { ContactCard } from './type';

/**
 * LES TROIS CARTES DU CONTACT (#21170, planche vitrine § 7) — écrire, lire
 * l'aide, trouver l'adresse. Chacune agit d'un toucher : l'e-mail est l'appel
 * principal, l'aide un appel discret, l'adresse se lit dans un `<address>`.
 * Empilées sur téléphone, l'e-mail en tête ; trois colonnes en bureau.
 */
const ICON_PATHS: Readonly<Record<ContactCard['icon'], string>> = {
  write: 'M4 6h16v12H4z M4 7l8 6 8-6',
  help: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6 M12 17h.01',
  address: 'M4 11l8-7 8 7 M6 9.5V20h12V9.5 M10 20v-5h4v5',
};

function ContactIcon({ icon }: { icon: ContactCard['icon'] }) {
  return (
    <span className="inst-contact-icon" aria-hidden="true">
      <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d={ICON_PATHS[icon]} />
      </svg>
    </span>
  );
}

export function ContactCards({ cards }: { cards: readonly ContactCard[] }) {
  return (
    <ul className="inst-contact">
      {cards.map((card, i) => (
        <li key={card.title} className="inst-contact-card">
          <ContactIcon icon={card.icon} />
          <h2>{card.title}</h2>
          {card.rows ? (
            <address>
              {card.rows.map((row) => (
                <span key={row}>{row}</span>
              ))}
            </address>
          ) : null}
          {card.action ? (
            <a className={`ld-btn ld-btn--${i === 0 ? 'primary' : 'ghost'}`} href={card.action.href}>
              {card.action.label}
            </a>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
