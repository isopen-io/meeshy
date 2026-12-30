import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'bun:test';

import { isMeasured, measurePress, pressRatchetProblems } from './press-ratchet.mjs';

/**
 * **TOUT BOUTON RÉPOND À L'APPUI DANS L'IMAGE MÊME** (#18412, contrat web) —
 * cliquet sur la dette mesurée le jour du lot. Deux comptes :
 *
 * - les balises `<button>` et `<Link>` hors du kit dont ni la balise ouvrante
 *   ni le contenu ne portent une réponse d'appui reconnue (`PRESS_MARKS`) ;
 *   un `className` non littéral sans marque compte comme muet ;
 * - les durées Tailwind littérales `duration-N`, qu'une durée nommée remplace.
 *
 * Le plafond ne fait que descendre : un lot qui en résorbe l'abaisse dans le
 * même commit, sinon le second témoin rougit.
 */

const APP = fileURLToPath(new URL('../..', import.meta.url));

const walk = (dir: string): readonly string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? walk(join(dir, entry.name)) : entry.name.endsWith('.tsx') ? [join(dir, entry.name)] : [],
  );

const sourcesOfTree = () =>
  walk(join(APP, 'src')).map((path) => ({ path: relative(APP, path).split('\\').join('/'), text: readFileSync(path, 'utf8') }));

/**
 * LE 797 DU JOUR (#18412), mesuré par ce script sur la tête de dev du
 * commit : 1 105 balises, dont 1 019 sans réponse d'appui ; 21 durées
 * littérales dans 20 fichiers. Il ne descend que par un lot d'écran, et se
 * grave plus bas dans le même commit. 20 durées dans 19 fichiers depuis que
 * le disque du Bring laisse la feuille porter son fondu. 1011 balises muettes
 * depuis l'étape du code SMS, la rangée des teintes et la carte de la série
 * (#18326), puis 938 depuis que toute la zone du kit répond à l'appui
 * (`press-kit-navigation.test.ts`), 930 quand les couches temps réel des contacts répondent, puis 913 et 17 avec la carte de visite, les cercles et la fiche (#18320), 905 quand les boutons pleins de l'entrée répondent (#18322), puis 904 avec l’épure de l’administration (#18531), et 899 quand la bulle de l’appel réduit perd ses boutons (#19696).
 * La carte de contenu en conversation (#21165) en a posé cinq de plus (904) :
 * la bande d'auteur et les deux compteurs de `ContentCardFaceOverlay`
 * répondent désormais (901), mais les deux `<Link>` de `OpenLink`
 * (`content-link-card.tsx`) restent muets par construction — un calque
 * invisible étiré sous toute la carte n'a aucune image propre où montrer un
 * retour, et la règle #18412 l'exige DANS l'image du bouton, pas sur un
 * sibling. Dette nommée, pas un oubli : #21200. 898 sur l'arbre de la livraison
 * novembre-décembre fusionné avec dev (48baff04a3) : compte remesuré, le lot en
 * retire trois. Soldée par #21307 (896) : le calque porte désormais son propre
 * voile à l'appui (`.content-card-press:active`), dans SON image — il couvre
 * la face. Au #21317, la barre d'onglets et le filtre de Découvrir partent
 * (deux boutons muets de moins), et chaque geste de la vue Amis et de la bande
 * des suggestions répond à l'appui : 894 sur l'arbre fusionné avec dev (adfaa7e4).
 * Au #18318, les écrans de communauté répondent au toucher (`PRESS_FEEDBACK`) :
 * 865 sur l'arbre fusionné avec dev (c9ac33229e). Au #21530, les disques de la
 * visionneuse répondent au toucher et le menu de la vidéo est celui du chrome
 * commun : 861 sur l'arbre fusionné avec dev (b408c8d91a). Au #21529, les
 * lecteurs audio lisent par l'anneau du kit, dont chaque geste répond à
 * l'appui : 851 sur l'arbre fusionné avec dev (de3e69cd7e) ; puis les puces du
 * plein écran audio passent au verre du kit, la bannière vocale à la pastille
 * de vitesse partagée et le corps du mini-lecteur répond à l'appui : 846 sur
 * l'arbre fusionné avec dev (0c05d8a863). Au #21704, les portes de l'en-tête de la liste
 * nomment leur réponse d'appui (`DOOR_PRESS_CLASS`) et la porte « Ma Légende » part : 844 ; puis le retour de
 * l'entrée du Monde s'enfonce à l'appui : 843 sur l'arbre fusionné avec dev (90a9ea8735) ; puis les boutons d'état de
 * la liste, les disques flottants et la pastille de catégorie s'enfoncent par le kit : 839 sur l'arbre fusionné avec dev
 * (f6795d7f28). Au #21705, les contrôles du fil de conversation répondent à l'appui et ses fondus prennent
 * les durées nommées du mouvement : 831 et 16 sur l'arbre fusionné avec dev (fc0312792f). Au #21807, les réglages
 * s'enfoncent à l'appui (`btn-press` sur la bascule, les boutons de session, de lien et de reprise) : 823 sur l'arbre
 * fusionné avec dev (9d9009a7e4). Au #21806, les gestes du profil s'enfoncent par la recette du dépôt et ses boutons
 * d'état et ses appels passent au kit : 808 sur l'arbre fusionné avec dev (f644342014) ; puis les rangées,
 * les tuiles, les onglets et les petits disques du profil s'enfoncent à l'appui : 791. Au #21764, la relance des
 * stories et l'accueil de « Mes stories » passent au bouton du kit, puis les tuiles du rail, la cellule « soi », les
 * lignes et le (+) de /stories, la vignette et la bande de « Mes stories » s'enfoncent à l'appui, et « Retour » d'un
 * contenu refusé passe au bouton du kit : 797 sur l'arbre fusionné avec dev (5c2a12b8cb). Au #21765, les médias, la
 * portée et l'aperçu des commentaires de la carte du fil, les flèches du carrousel, la feuille des commentaires, l'humeur
 * et les états d'erreur du fil répondent par le kit, et le fondu d'une image du fil prend la durée nommée : 788 et 15
 * sur l'arbre fusionné avec dev (2754bb77f0). Le profil (#21806) et le fil (#21765) réunis : 771 et 15. Au #21807 encore,
 * les comptes, la permission de l'appareil et « Plus » répondent à l'appui : 765 sur l'arbre fusionné avec dev (791c9f5479).
 * Au #21935, les rails, la pilule et les boutons de l'appel bougent sur les jetons du kit : 765 et 12 ; puis tout bouton
 * de l'appel s'enfonce sur le ressort de la pilule (`call-button-press`, reconnu comme réponse d'appui) : 760 et 11 ; puis le journal, la fiche et le pavé
 * répondent à l'appui (`call-press`) : 757.
 * Au #21983, les gestes de la vue Amis, de la cloche et de la recherche générale s'enfoncent à l'appui et leurs
 * états d'erreur passent au kit : 751 sur l'arbre fusionné avec dev (033f4551cc), puis les actions rapides d'une
 * notification passent au bouton du kit : 748 sur l'arbre fusionné avec dev (ca36a5491c).
 * Les deux réunis (#21983 et #21935) : 734 et 11 sur l'arbre fusionné avec dev (b601713794).
 * Au #21955, les boutons des liens et de l'adhésion s'enfoncent à l'appui (`btn-press`) et les rangées d'actions des
 * fiches passent au kit : 750 sur l'arbre fusionné avec dev (033f4551cc). Puis « Voir les N arrivées » et la ligne
 * « rôle · membres » d'une communauté s'enfoncent à l'appui : 749 sur l'arbre fusionné avec dev (30fd292773).
 * Les liens (#21955) réunis à dev : 718 et 11 sur l'arbre fusionné avec dev (b81bce3a2c).
 * La carte unifiée plein écran (#22651) : le sélecteur de mode sous la carte cède au bouton flottant du kit, et la
 * porte du Feed comme le « Réessayer » d'une bannière s'enfoncent à l'appui : 716 et 11.
 * Puis le rail et les fiches de la carte (#22652) remplacent la liste et la fiche d'avant, dont le rappel muet : 715 et 11.
 * Puis l'inscription épurée (#23998) retire la carte « Votre compte » et son bouton « Valider mon compte maintenant » : 714 et 11.
 * La passe Découvrir, recherche, cloche (#21983) : le ✕ de la bannière s'enfonce à l'appui : 713 et 11 sur l'arbre
 * fusionné avec dev (e26b0922df).
 * L'entrée iso iOS (#25365) : onze gestes des portes d'accès s'enfoncent à l'appui, deux retours doublés partent :
 * 702 et 11 sur l'arbre fusionné avec dev. Sa relecture fait répondre au doigt la ligne du menu ⋯ d'un compte : 701 et 11.
 * Le studio de story (#25401) : ses disques passent au kit et ses gestes s'enfoncent à l'appui (`btn-press`) : 674 et
 * 10 sur l’arbre fusionné avec dev (le volet du flash ne déclare plus de durée littérale).
 * La console d'administration (#25402) passe ses gestes sur AdminButton, AdminCopyButton et AdminRetryButton : 644 et
 * 10 sur l’arbre fusionné avec dev.
 * Fusion de dev dans la passe du studio (#25401) : 642 et 10 remesurés sur l’arbre fusionné.
 * La passe Jeu et progression (#25400) : les gestes du guide, de la Flamme, du carnet, de la Ligue, des réglages et
 * des reprises passent au kit ou s'enfoncent à l'appui : 602 et 10 sur l'arbre fusionné avec dev (d8027f2697).
 * La relecture de la console d'administration (#25402) : 594 et 10 sur l'arbre fusionné avec dev (feea4943370).
 * Les restes de la console (#25534) : le registre des packs passe ses gestes au kit, 589 et 10 sur l'arbre fusionné
 * avec dev (c362f6cf17b).
 * Les liens et les invitations (#25443, #25449) : « Réinitialiser » de la barre, du vide filtré et des avis de filtre
 * passent sur AdminButton : 584 et 10 sur l'arbre fusionné avec dev.
 * Communautés, diffusions et classement (#25442, #25444, #25445) : « élargir la période » et le retrait d'un choix de
 * diffusion passent sur AdminButton : 582 et 10 sur l'arbre fusionné avec dev.
 * Publications et lens (#25450) : « retirer le filtre d'auteur » passe sur AdminButton : 581 et 10 sur l'arbre
 * fusionné avec dev.
 * La fiche membre (#25496) : la rangée d'une conversation répond à l'appui (`btn-press-fade`) : 580 et 10 sur l'arbre
 * fusionné avec dev (fdeefe95d66).
 * Les boutons de l'appel au verre du kit (#21990) : `CallButton` écrit son enfoncement en littéral, ses deux
 * `<button>` sont reconnus : 578 et 10 sur l'arbre fusionné avec dev (9f638f442de).
 * Plaque unique de l'appel (#24219) : le mot d'un contrôle quitte son bouton « Réglages » muet pour les actions de la
 * plaque, qui s'enfoncent (`call-button-press`) : 577 et 10 sur l'arbre fusionné avec dev (5b8aefceebb).
 * Les gestes du kit d'administration (#25594) : le pager et l'inversion du tri passent sur AdminButton, l'en-tête
 * triable, l'onglet, « Ouvrir » d'une carte de synthèse et la valeur d'un champ sur place s'enfoncent à l'appui : 571
 * et 10 sur l'arbre fusionné avec dev (5b8aefceebb) ; les deux lots fusionnés : 570 et 10 (be080dc29ef).
 * Les derniers gestes muets de la console (#25595) : les puces d'entité, la navigation, les actions et les rangées
 * de l'administration s'enfoncent à l'appui, l'interrupteur seul répondant par son pouce (`press-admin.test.ts`) :
 * 528 et 10 sur l'arbre fusionné avec dev (fa7fdcc780e).
 * Les contrôles de tête de la tuile vidéo du fil passent sur le verre du kit (#21550) : 526 et 10 sur l'arbre
 * fusionné avec dev (c930a67f3aa).
 * Le retour de « Messages favoris », « Favoris » et d'un hashtag passe dans le disque du chrome, et la sortie de
 * l'état vide de « Favoris » dans le bloc d'état du kit (#25760) : 522 et 10 sur l'arbre fusionné avec dev (88aa5b14af1).
 * La croix de l'humeur passe dans le disque de verre du kit et la question « sans un mot » dans la feuille de
 * confirmation partagée (#25763) : 519 et 10.
 * Les neuf états d'erreur, de refus et de vide restants (fil, commentaires, Messages favoris, Nouvelle conversation,
 * journal et fiche d'appel, pavé, adresse inconnue) sortent par le bloc d'état du kit (#25761) : 510 et 10 sur
 * l'arbre fusionné avec dev (b9184219922).
 * Les rangées de la recherche générale nomment leur réponse d'appui (`ROW_PRESS_LINK`) et l'onglet Communautés
 * arrive (#25788) : 505 et 10 sur l'arbre fusionné avec dev (3f4ea57ff0f), qui portait 508 (#25762).
 * Les actions libellées et les croix du studio et du composeur passent par `MeeshyButton` et `btn-icon`
 * (#25792) : 495 et 10.
 * « Terminé » du rognage audio, Créer / Coller / Gérer et « Plus dans la boutique » des stickers passent par
 * `MeeshyButton` et sa tenue de lien (#25804) : 491 et 10 sur l'arbre fusionné avec dev (938fd19e98b).
 * La pastille de suppression d'une page du studio passe par `MeeshyDeleteDot` du kit (#25840) : 490 et 10 sur
 * l'arbre fusionné avec dev (dda7a4c841c).
 * Les montées @fastify/rate-limit et @capacitor/core (#26011) trouvent dev à 488 et 10 sans que le plafond ait
 * suivi : 488 et 10 sur l'arbre fusionné avec dev (b9c8a26e4be).
 * La carte d'accord et l'avis d'enregistrement d'appel passent par la plaque de la barre du bas (#24229) :
 * 486 et 10.
 *
 * Le choix de langue quitte le menu du message (#26314) : la feuille de traduction le remplace, 485.
 * « Plus dans la boutique » quitte la feuille de stickers (#26352) : la boutique s'y lit entière, 484.
 * La barre et la feuille de langue des publications partent avec les stories (#26316) : 479.
 * Les écrans de liens et la feuille de création de lien répondent à l'appui (#18332), avec les tuiles de média : 469.
 * La galerie, le plateau et les modèles d’Imager, l’aperçu de conversation et « Post it » (#18317), avec les lots d’écran voisins : 446.
 * Les lignes de la liste de la carte (#21626), avec les lots d’écran voisins : 443.
 * Les billets de « Liens créés » écrivent leur réponse d’appui sur chaque lien (#19341), avec les notifications : 441.
 * L’accueil photo du Jeu, le choix de l’atmosphère et du cadre, et les boutiques de packs (#18328) : 418.
 * La corbeille de « Mes sons » et celle de l’ancien carnet (#18321) : 416.
 */
const PLAFOND = { mute: 416, durations: 10 } as const;

const source = (path: string, text: string) => ({ path, text });

describe('le cliquet des boutons muets et des durées littérales', () => {
  test('une balise sans marque est muette ; une marque sur la balise ou dans son contenu la fait répondre', () => {
    const measured = measurePress([
      source(
        'src/a.tsx',
        `const A = <button onClick={() => go()}>Muet</button>;
         const B = <button className="px-4 active:scale-95">Pressé</button>;
         const C = <Link href="/x"><span className="glass-touch">Verre</span></Link>;
         const D = <button className={BUTTON.primary}>Plein</button>;
         const E = <Link href="/y" className={cls}>Indirect</Link>;`,
      ),
    ]);
    expect(measured).toMatchObject({ elements: 5, mute: 2 });
  });

  test('l’enfoncement des boutons d’appel est une réponse d’appui reconnue', () => {
    const measured = measurePress([
      source('src/a.tsx', `const A = <button className="call-button-press">Ressort</button>; const B = <button className="call-press">Voile</button>;`),
    ]);
    expect(measured).toMatchObject({ elements: 2, mute: 0 });
  });

  test('un attribut qui contient > ou une flèche ne coupe pas la balise ouvrante', () => {
    const measured = measurePress([
      source('src/a.tsx', `const A = <button aria-label="a > b" onClick={() => (x > 1 ? f() : g())} className="kit-btn">Ok</button>;`),
    ]);
    expect(measured).toMatchObject({ elements: 1, mute: 0 });
  });

  test('une balise auto-fermante ne lit pas le contenu de la suivante', () => {
    const measured = measurePress([source('src/a.tsx', `const A = <><Link href="/a" /><Link href="/b" className="chrome-action">B</Link></>;`)]);
    expect(measured).toMatchObject({ elements: 2, mute: 1 });
  });

  test('un nom qui commence par Link n’est pas un Link', () => {
    expect(measurePress([source('src/a.tsx', `const A = <LinkPreview url="x" />;`)])).toMatchObject({ elements: 0, mute: 0 });
  });

  test('compte les durées littérales duration-N, pas les jetons voisins', () => {
    const measured = measurePress([
      source('src/a.tsx', `const A = "transition duration-200 motion-safe:duration-300"; const B = "--duration-x transition-duration-fast";`),
      source('src/b.tsx', `const C = "duration-150";`),
    ]);
    expect(measured).toMatchObject({ durations: 3, durationFiles: 2 });
  });

  test('ignore les commentaires, les tests, le kit et ses routes', () => {
    const measured = measurePress([
      source('src/a.tsx', `// <button>x</button>\n/* <button>y</button> duration-200 */ const A = 1;`),
      source('src/a.test.tsx', `const A = <button>x</button>;`),
      source('src/components/kit/b.tsx', `const A = <button>x</button>;`),
      source('src/routes/kit-gallery.tsx', `const A = <button>x</button>;`),
      source('src/a.ts', `const A = "duration-200";`),
    ]);
    expect(measured).toEqual({ elements: 0, mute: 0, durations: 0, durationFiles: 0 });
  });

  test('isMeasured', () => {
    expect(isMeasured('src/components/avatar.tsx')).toBe(true);
    expect(isMeasured('src/components/kit/x.tsx')).toBe(false);
    expect(isMeasured('src/routes/kit.tsx')).toBe(false);
    expect(isMeasured('src/components/avatar.test.tsx')).toBe(false);
  });

  test('le plafond ne fait que descendre : au-dessus et en dessous échouent', () => {
    const ceiling = { mute: 10, durations: 5 };
    expect(pressRatchetProblems({ measured: ceiling, ceiling })).toEqual([]);
    expect(pressRatchetProblems({ measured: { ...ceiling, mute: 11 }, ceiling })).toHaveLength(1);
    const below = pressRatchetProblems({ measured: { ...ceiling, durations: 4 }, ceiling });
    expect(below).toHaveLength(1);
    expect(below[0]).toContain('abaisse');
  });
});

describe('l’arbre de apps/web tient son plafond', () => {
  test(`au plus ${PLAFOND.mute} boutons muets et ${PLAFOND.durations} durées littérales, et le plafond colle au compte`, () => {
    const measured = measurePress(sourcesOfTree());
    expect(pressRatchetProblems({ measured, ceiling: PLAFOND })).toEqual([]);
  });

  test('le parcours atteint bien les écrans — il n’est pas vide', () => {
    expect(measurePress(sourcesOfTree()).elements).toBeGreaterThan(500);
  });
});
