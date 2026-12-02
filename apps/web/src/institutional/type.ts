/**
 * LE TYPE DU CONTENU INSTITUTIONNEL.
 *
 * Repris tel quel de `apps/web-old-version3/app/institutionnel/document.ts` — avec les
 * cinq `contenu.ts` qui l'habitent. C'est le seul travail de l'ancienne refonte
 * qui se transporte sans réécriture, et pour une bonne raison : ce sont des
 * DONNÉES, pas du rendu. Le contenu lui-même vient du legacy mot pour mot
 * (`legacy-web-final:apps/web/locales/fr/`), parce qu'un texte juridique qui change en passant
 * d'une application à l'autre est un incident, pas une refonte.
 */

export type Card = {
  readonly title: string;
  readonly body?: string;
  /** La ligne qui QUALIFIE la carte — un tarif, une durée. Rendue en capitales espacées. */
  readonly mention?: string;
  readonly items?: readonly string[];
};

/**
 * Une ligne d'encadré. `href` la rend ACTIONNABLE : une adresse e-mail qu'on ne
 * peut pas ouvrir d'un geste est une adresse qu'il faut recopier à la main.
 */
export type FramedRow = {
  readonly text: string;
  readonly href?: string;
};

/**
 * UNE VUE DE MEE (#9034) — un sticker du catalogue (`src/lib/mee`), animé en
 * CSS pur dans la page statique, et la phrase qui le légende. La légende est
 * le texte : le dessin n'en double jamais une information.
 */
export type MeeView = {
  readonly sticker: string;
  readonly caption: string;
};

/**
 * UNE QUESTION ET SA RÉPONSE (#21170, planche vitrine § 6) — rendue en volet
 * `<details>` : la question est le résumé, la réponse ce qu'il déplie. La FAQ
 * les écrivait en cartes, ce qui posait la question en titre de carte et
 * dépliait les vingt-quatre réponses à la fois sur un téléphone.
 */
export type Question = {
  readonly question: string;
  readonly answer: string;
};

export type Block =
  | { readonly kind: 'paragraphes'; readonly body: readonly string[] }
  | { readonly kind: 'questions'; readonly items: readonly Question[] }
  | { readonly kind: 'list'; readonly items: readonly string[] }
  | { readonly kind: 'cartes'; readonly cards: readonly Card[] }
  | { readonly kind: 'accent'; readonly body: string }
  | { readonly kind: 'encadre'; readonly rows: readonly FramedRow[] }
  | { readonly kind: 'mee'; readonly views: readonly MeeView[] };

export type Section = {
  readonly title: string;
  readonly blocks: readonly Block[];
};

/** Un lien nommé — la forme du chrome, reprise telle quelle. */
export type LinkBlock = {
  readonly label: string;
  readonly href: string;
};

/**
 * La rangée de suite EST une section — titre, accroche facultative, puis des
 * liens. Son `accroche` existe parce que `/partners` termine sur « Devenir
 * Partenaire », un titre qu'elle portait DÉJÀ : la page l'affichait deux fois
 * de suite, une fois au-dessus du paragraphe, une fois au-dessus des boutons.
 */
export type FollowUpRow = {
  readonly title: string;
  readonly hero?: string;
  readonly links: readonly LinkBlock[];
};

/**
 * UNE CARTE DE CONTACT (planche vitrine § 7) — un moyen de nous joindre, qui
 * agit d'un toucher : son `action` est un lien (`mailto:`, une page), ses
 * `rows` une adresse qui se lit. Le pictogramme est décoratif.
 */
export type ContactCard = {
  readonly icon: 'write' | 'help' | 'address';
  readonly title: string;
  readonly rows?: readonly string[];
  readonly action?: LinkBlock;
};

export type ContentPage = {
  readonly title: string;
  /**
   * FACULTATIVE, et son absence est un CONTENU absent, pas un oubli de mise en
   * page : `/privacy` n'en a pas au catalogue, et lui en fabriquer une en
   * reprenant sa première section faisait lire deux fois le même paragraphe.
   */
  readonly hero?: string;
  /** « Dernière mise à jour : … » — les deux pages légales seules la portent. */
  readonly mention?: string;
  readonly description: string;
  /** Mee, ou Meo, qui accueille le lecteur sous le titre (#9034). */
  readonly mee?: MeeView;
  /** Les moyens de nous joindre, sous le titre — `/contact` seule les porte. */
  readonly contact?: readonly ContactCard[];
  readonly sections: readonly Section[];
  readonly run: FollowUpRow;
};
