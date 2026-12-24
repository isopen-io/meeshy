# Réglages d'une conversation : la vue finale

> **La cible que iOS, le web et Android doivent atteindre** pour les réglages d'une conversation, la durée de vie de ses messages et les traces dans le fil. Issue : #26338, chapeau #26333. **Proposition du 2026-12-24, à valider par le porteur.** Une directive postérieure la supplante, et c'est alors l'issue fermée qui fait foi. L'état des tâches vit dans les issues.

- Planche : [`reglages-conversation-vue-finale/planche.html`](reglages-conversation-vue-finale/planche.html)
- Captures : [`reglages-conversation-vue-finale/vues/`](reglages-conversation-vue-finale/vues/), régénérées par `node docs/product/reglages-conversation-vue-finale/capture.mjs`, jamais posées à la main.
- Témoins : `node --test docs/product/reglages-conversation-vue-finale/planche.test.mjs`

**Conformité = disposition, hiérarchie, états, gestes et textes.** Polices, rayons et teintes viennent du design system de chaque plateforme.

## Les lois

1. **Une rangée par réglage, sa valeur en cours visible.** Une valeur à choisir porte un chevron et ouvre son écran. Un oui ou un non se règle sur la rangée. La description, plus longue, se lit sous son nom.
2. **Un choix s'applique dès qu'il est touché.** Pas de bouton « Enregistrer » sur la liste. Titre et description gardent une validation dans leur propre écran.
3. **Ordre : Infos, Messages, Permissions, Membres, Bannis, Plus**, sur les trois plateformes. Toutes les rangées iOS d'avant sont là. « Qui peut écrire » propose Tout le monde, Membres, Modérateurs, Admins ; en mode annonce, sa rangée devient « Admins », sans chevron. Mode lent : Désactivé, 10 s, 30 s, 1 min, 5 min.
4. **Qui peut changer quoi.** Groupe : la durée de vie et les permissions aux admins et au créateur ; les modérateurs gardent titre, description et images. Privé : les deux membres changent la durée.
5. **Une rangée non modifiable se lit sans contrôle** : ni chevron, ni interrupteur, ni voile d'appui, la valeur en toutes lettres.
6. **La durée se choisit entre Désactivée, 1 h, 24 h, 7 jours, 30 jours et 90 jours.** L'aperçu et sa phrase suivent le choix. Privé : le temps part quand tous ont reçu le message. Groupe : il part à l'envoi.
7. **Le texte dit la vérité sur la copie.** Un message « quitte la conversation ». Jamais « effacé », « supprimé » ni « détruit ». La copie de 13 mois est dite à l'admin comme au membre.
8. **Une trace a l'allure d'une arrivée** : l'heure, puis une capsule grise. Une ligne par personne et par geste, avec son compte à partir de deux. Elle suit la durée de la conversation ; sans durée, elle reste.
9. **L'en-tête du fil rappelle la durée** par un sablier et sa valeur, repli compris. Le toucher ouvre l'écran de la durée. Désactivée : rien. Le sablier dit la conversation, la flamme reste au message éphémère.
10. **Un échec se voit.** Hors ligne, la coche revient sur la valeur réelle, une note le dit et propose « Réessayer ». Le choix n'est pas mis en file.
11. **Accessibilité.** Texte agrandi : la valeur passe sous le nom, l'aperçu devient vertical. Arabe : tout se retourne, chronologie comprise.

## Les textes

| Cas | Texte |
|---|---|
| Privé | Les messages quittent la conversation 1 h après que tous les ont reçus. |
| Groupe | Les messages quittent la conversation 1 h après l'envoi, reçus ou non. |
| Désactivée | Les messages restent dans la conversation. |
| Copie | Meeshy en garde une copie 13 mois, consultable seulement si un membre signale un abus. |
| Copie, chiffré de bout en bout | Meeshy en garde une copie chiffrée 13 mois et ne peut pas la lire. Pour signaler un abus, un membre choisit les messages qu'il remet. |
| Portée | Le changement vaut pour les messages suivants. |
| Avis du fil | Awa a réglé la durée de vie sur 1 h |
| Traces | Awa a épié la conversation · 3 fois — Kofi a fait une capture d'écran — Kofi a enregistré l'écran |

## Composants du kit

Rangées `MeeshyToggleRow` (K06), cartes `MeeshyGroupCard` (K43), titres `MeeshySectionHeader` en surtitre (K44), phrases et échec `MeeshyNote` (K46). Les six durées sont des rangées à coche (K06) et non des puces (K04) : elles se lisent d'un trait et tiennent en texte agrandi.

## Les vues

### La liste des réglages

| Vue | Ce qu'elle montre |
|---|---|
| ![R1](reglages-conversation-vue-finale/vues/R1.png) | **R1 · Un groupe, vu par un admin.** Tout ce que l'application propose déjà est là, plus la durée de vie. Titre, description, durée, « Qui peut écrire » et mode lent s'ouvrent au toucher. Un oui ou un non se règle sur place. |
| ![R2](reglages-conversation-vue-finale/vues/R2.png) | **R2 · Le même groupe, plus bas.** Membres, bannis et gestes rares gardent leur place. « Plus » est ouvert ici. Le créateur y trouve « Supprimer pour tous » au lieu de « Quitter ». |
| ![R3](reglages-conversation-vue-finale/vues/R3.png) | **R3 · Une conversation privée.** Cette page n'existe pas aujourd'hui. Elle n'a qu'un réglage partagé. La phrase dessous évite d'ouvrir l'écran pour savoir ce que « 1 h » veut dire. |
| ![R4](reglages-conversation-vue-finale/vues/R4.png) | **R4 · Un groupe, vu par un simple membre.** Les mêmes rangées au même endroit, sans flèche, interrupteur ni crayon. Un modérateur garde ce qu'il a déjà : titre, description et images. La phrase sur la copie gardée est écrite ici aussi, car elle concerne tout le monde. |

### La durée de vie des messages

| Vue | Ce qu'elle montre |
|---|---|
| ![D1](reglages-conversation-vue-finale/vues/D1.png) | **D1 · En privé : le temps part à la réception.** L'exemple change dès qu'on touche une durée. En privé, un message que l'autre n'a pas reçu ne compte pas encore son temps. |
| ![D2](reglages-conversation-vue-finale/vues/D2.png) | **D2 · En groupe : le temps part à l'envoi.** Une personne absente peut manquer un message. L'exemple la nomme pour que l'admin le comprenne avant de choisir. |
| ![D3](reglages-conversation-vue-finale/vues/D3.png) | **D3 · Conversation chiffrée de bout en bout.** Meeshy garde une copie, mais ne peut pas la lire. La note le dit, et dit aussi comment un abus peut être signalé. |
| ![D4](reglages-conversation-vue-finale/vues/D4.png) | **D4 · Désactivée, comme au départ.** C'est l'état de toute conversation tant que personne n'a choisi. Rien ne quitte la conversation, donc rien d'autre à expliquer. |

### Dans la conversation

| Vue | Ce qu'elle montre |
|---|---|
| ![F1](reglages-conversation-vue-finale/vues/F1.png) | **F1 · Un groupe : le réglage et les traces.** Une seule ligne par personne et par geste, avec son nombre. Même gris et même place qu'une arrivée. En haut, le sablier et « 1 h » : les toucher ouvre l'écran de la durée. |
| ![F2](reglages-conversation-vue-finale/vues/F2.png) | **F2 · En privé, en-tête ouvert, mode sombre.** Quand l'en-tête montre le nom, la durée passe dessous, à la suite de ce qui y est déjà. Les traces suivent la durée choisie, comme les messages. Sans durée, elles restent, comme un appel. |

### Les états

| Vue | Ce qu'elle montre |
|---|---|
| ![E1](reglages-conversation-vue-finale/vues/E1.png) | **E1 · Réglages en mode sombre.** Mêmes rangées, mêmes valeurs. |
| ![E2](reglages-conversation-vue-finale/vues/E2.png) | **E2 · Durée en mode sombre, sur 24 h.** L'exemple a suivi le choix : il compte maintenant en jours. |
| ![E3](reglages-conversation-vue-finale/vues/E3.png) | **E3 · Réglages en texte agrandi.** La valeur passe sous le nom du réglage plutôt que d'être coupée. La page défile. |
| ![E4](reglages-conversation-vue-finale/vues/E4.png) | **E4 · Durée en texte agrandi.** L'exemple se lit de haut en bas. Les six choix et la note suivent en défilant. |
| ![E5](reglages-conversation-vue-finale/vues/E5.png) | **E5 · Réglages en arabe.** Tout se lit de droite à gauche : valeurs, flèches et interrupteurs. |
| ![E6](reglages-conversation-vue-finale/vues/E6.png) | **E6 · Durée en arabe.** Le temps de l'exemple avance lui aussi vers la gauche. |
| ![E7](reglages-conversation-vue-finale/vues/E7.png) | **E7 · Hors ligne, le choix n'est pas passé.** On avait touché « 24 h ». La coche revient sur la vraie valeur et l'écran le dit. Le choix n'attend pas en secret : il change la conversation de tout le monde, il doit donc partir quand on le demande. |
