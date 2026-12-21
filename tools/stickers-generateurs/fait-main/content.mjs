/** Chaque ligne : « texte|humeur|mots-clés[|style imposé] ». Sans style imposé, le profil fait tourner les siens. */
export const PERSONAS = [
  { id: 'jeune', title: 'Jeune : tags & graffitis', sheet: 'tags', styles: ['tag', 'wet', 'spray', 'tag', 'comic', 'gothic'], lines: `TKT|cool|t'inquiète,tkt,pas grave
LTB|rage|laisse tomber,ltb,tant pis
OMG|surprise|omg,oh mon dieu,incroyable
JTM|amour|je t'aime,jtm
MDR|joie|mdr,drôle,rire
PTDR|joie|ptdr,mort de rire
JPP|fatigue|j'en peux plus,jpp
OKLM|cool|oklm,tranquille,calme
WSH|cool|wesh,salut,wsh
TMTC|cool|toi même tu sais,tmtc
DSL|tristesse|désolé,dsl,pardon
STP|cool|s'il te plaît,stp
BG|amour|beau gosse,bg,canon
OSEF|morose|on s'en fout,osef
Askip|surprise|à ce qu'il paraît,askip,rumeur
Grave !|joie|grave,carrément,oui
Trop chaud|fete|chaud,motivé,partant
J’ai le seum|rage|seum,dégoûté,énervé
La flemme|fatigue|flemme,pas envie
C’est carré|cool|carré,ok,réglé
Validé|joie|validé,ok,top
Masterclass|fete|masterclass,incroyable,génial
Banger|fete|banger,son,musique
No cap|cool|no cap,sérieux,vrai
Slay|fete|slay,stylé,reine
GOAT|fete|goat,meilleur,légende
Red flag|peur|red flag,danger,toxique
Green flag|amour|green flag,parfait
Cringe|peur|cringe,gênant,malaise
Mood|morose|mood,humeur
Vibes|cool|vibes,ambiance
En PLS|fatigue|pls,ko,épuisé
Cheh|rage|cheh,bien fait
Wesh alors|cool|wesh,salut
C’est la hess|tristesse|hess,galère,fauché
Aura +1000|fete|aura,stylé,respect
POV|cool|pov,point de vue
Ratio|rage|ratio,clash
Je dead|joie|dead,mort de rire
Trop stylé|joie|stylé,beau,classe
Chanmé|joie|chanmé,génial
Posé|cool|posé,tranquille
T’es sérieux ?|surprise|sérieux,quoi
Balec|morose|balec,m'en fiche
Dinguerie|surprise|dingue,incroyable
Ça dit quoi ?|cool|ça dit quoi,quoi de neuf
Bien ou bien ?|cool|ça va,bien ou bien
Frérot|amour|frérot,frère,ami
La base|cool|la base,normal,évident
Respect|fete|respect,bravo` },
  { id: 'fratrie', title: 'Grand frère, grande sœur', sheet: 'tags', styles: ['tag', 'paper', 'comic', 'postit', 'bubble'], lines: `T’inquiète je gère|cool|je gère,t'inquiète
Dis rien à maman|peur|maman,secret
Je te couvre|cool|couvre,secret
Touche pas à ma sœur|rage|sœur,protéger
Touche pas à mon frère|rage|frère,protéger
Rends-moi mon pull|rage|pull,rends
Petit frère|amour|petit frère
Petite sœur|amour|petite sœur
Grand frère|cool|grand frère
Grande sœur|cool|grande sœur
Le sang|amour|sang,famille
C’est moi l’aîné·e|cool|aîné,aînée
Chiant·e mais je t’aime|amour|chiant,je t'aime
Appelle si y a un souci|peur|appelle,souci,problème
Je viens te chercher|cool|chercher,j'arrive
T’as pris mon chargeur ?|rage|chargeur
La famille avant tout|amour|famille
Fais pas comme moi|cool|conseil
Fier de toi frérot|joie|fier,bravo
La meilleure sista|joie|sœur,sista` },
  { id: 'amour', title: 'Messages d’amour, calligraphiés', sheet: 'amour', styles: ['calli', 'wash', 'calli', 'neon', 'calli', 'wash'], lines: `Je t’aime|amour|je t'aime,amour
Mon amour|amour|mon amour,chéri
Tu me manques|tristesse|manque,loin,tu me manques
Pour toujours|amour|toujours,éternel
Toi & moi|amour|toi et moi,nous
Je pense à toi|amour|pense à toi
À la folie|amour|folie,passionnément
Mon cœur|amour|mon cœur,chéri
Bonne nuit mon amour|fatigue|bonne nuit,dodo
Mille bisous|amour|bisous,bises
Reviens vite|tristesse|reviens,manque
Épouse-moi|amour|mariage,demande,épouse
C’est fini|coeur-brise|rupture,fini,séparation
Sans toi|coeur-brise|sans toi,seul,seule
XOXO|amour|bisous,xoxo|neon
Ma vie|amour|ma vie
Mon bébé|amour|bébé,chéri
Tu es belle|amour|belle,magnifique
Tu es beau|amour|beau
Avec toi|amour|ensemble,avec toi
Coup de foudre|amour|coup de foudre,crush
Je craque|amour|craque,crush
Tu me rends fou|amour|fou
Tu me rends folle|amour|folle
Notre histoire|amour|histoire,couple
Pardonne-moi|tristesse|pardon,désolé
Je t’attends|amour|attends
Cœur en miettes|coeur-brise|brisé,triste,miettes
Plus jamais|coeur-brise|jamais,fini
Love|amour|love|neon
Bonjour mon cœur|joie|bonjour,matin
Tendrement|amour|tendrement,tendresse` },
  { id: 'couple', title: 'Copine, copain, couple', sheet: 'amour', styles: ['postit', 'bubble', 'neon', 'calli', 'wash', 'paper'], lines: `Bien rentré·e ?|peur|rentré,arrivé
On se voit quand ?|amour|voir,quand
Câlin ?|amour|câlin,tendresse
Je boude|rage|boude,fâché
Date ce soir|fete|date,rendez-vous
Tu fais quoi ?|cool|fais quoi
Réponds-moi|rage|réponds,vu
Vu à 21 h 04…|rage|vu,ignoré
Tu dors ?|fatigue|dors,dormir
Film & plaid|cool|film,soirée,plaid
Je cuisine ce soir|faim|cuisine,dîner
J’ai hâte|joie|hâte,impatient
Tu me fais rire|joie|rire,drôle
On en parle ce soir|peur|parler,discussion
C’est qui elle ?|rage|jalousie,qui
C’est qui lui ?|rage|jalousie,qui
Je suis jalouse|rage|jalouse
Je suis jaloux|rage|jaloux
Viens me chercher|amour|chercher,viens
Week-end en amoureux|fete|week-end,amoureux
6 mois déjà|fete|anniversaire,mois
Prends soin de toi|amour|soin,attention` },
  { id: 'parent', title: 'Parent', sheet: 'proches', styles: ['postit', 'paper', 'bubble', 'chalk', 'notebook'], lines: `À table !|faim|à table,manger,dîner
Au lit !|fatigue|au lit,dodo,coucher
Range ta chambre|rage|range,chambre
Et les devoirs ?|peur|devoirs,école
Rentre pas tard|peur|rentre,tard,soirée
Fier de toi|joie|fier,bravo
Fière de toi|joie|fière,bravo
T’es où ?|peur|t'es où,où
Rappelle-moi|peur|rappelle,appel
C’est non.|rage|non,refus
Écran : terminé|rage|écran,téléphone
Mets ton manteau|cool|manteau,froid
Brosse tes dents|cool|dents,dodo
Bien arrivé ?|peur|arrivé,trajet
Je viens te chercher|cool|chercher,j'arrive
Pense à ton goûter|faim|goûter
Bisous mon grand|amour|bisous,mon grand
Bisous ma puce|amour|bisous,puce
On en reparle|rage|reparle,discussion
Parce que c’est comme ça|rage|parce que
Maman t’aime|amour|maman
Papa t’aime|amour|papa
Bonne journée mon cœur|joie|bonne journée
N’oublie pas tes clés|peur|clés,oublie
Qui a fini les céréales ?|rage|céréales,qui
Courses : lait, pain, œufs|cool|courses,liste
Réunion parents-profs|peur|réunion,école
Pas de dessert|rage|dessert,puni
Ce soir c’est pizza|fete|pizza,ce soir
Dodo, vraiment.|fatigue|dodo,dormir` },
  { id: 'enfant', title: 'Enfant', sheet: 'proches', styles: ['crayon', 'bubble', 'crayon', 'paper'], lines: `Encore !|joie|encore
C’est pas moi|peur|pas moi
Pourquoi ?|surprise|pourquoi
J’ai perdu une dent|surprise|dent
Bonne fête maman|amour|fête des mères,maman
Bonne fête papa|amour|fête des pères,papa
Même pas peur|cool|peur,courage
Je veux un chien|amour|chien
C’est quand qu’on arrive ?|fatigue|arrive,trajet,route
J’ai faim|faim|faim
Je t’aime grand comme ça|amour|je t'aime
Regarde !|joie|regarde
C’est trop bien|joie|trop bien
Pas dodo|rage|dodo
Mamie je t’aime|amour|mamie
Papi t’es le meilleur|amour|papi
J’ai eu un bon point|fete|bon point,école
On joue ?|joie|jouer,joue
C’est mon anniversaire|fete|anniversaire
Beurk|peur|beurk,dégoût` },
  { id: 'amis', title: 'Best friend, copines, amis', sheet: 'proches', styles: ['wash', 'neon', 'comic', 'tag', 'bubble', 'paper', 'wet'], lines: `Ma best|amour|best,meilleure amie
BFF|amour|bff,meilleurs amis|neon
Raconte !!!|surprise|raconte,potins
Je veux TOUT savoir|surprise|savoir,détails
On débriefe ?|cool|débrief,appel
J’arrive avec des glaces|amour|glace,réconfort
Il te mérite pas|rage|mérite,rupture
Elle te mérite pas|rage|mérite,rupture
Potins ?|surprise|potins,ragots
On se capte ?|cool|capte,voir
Ça fait un bail|joie|longtemps,bail
Team apéro|fete|apéro,verre
J’suis en bas|cool|en bas,arrivé
5 minutes (promis)|peur|retard,minutes
T’es où frérot ?|cool|où,t'es où
Soirée filles|fete|soirée,filles
Soirée mecs|fete|soirée,mecs
On sort ce soir ?|fete|sortir,ce soir
Tu me manques trop|tristesse|manque
Toujours là pour toi|amour|soutien,là pour toi
Partenaire de crime|cool|complice
T’es bête|joie|bête,drôle
Screenshot envoyé|surprise|screen,capture
Vocal de 8 minutes|fatigue|vocal
Appelle-moi|peur|appelle
T’as vu sa story ?|surprise|story
Courage ma belle|amour|courage
Force à toi|amour|force,courage
Bien joué|joie|bravo,bien joué
Brunch dimanche ?|faim|brunch,dimanche` },
  { id: 'travail', title: 'Travailleur, bureau', sheet: 'boulot', styles: ['postit', 'label', 'stamp', 'notebook', 'bubble'], lines: `En réunion|morose|réunion,occupé
En call|morose|call,visio
Deadline|peur|deadline,urgent,échéance
Vivement vendredi|fatigue|vendredi,week-end
RTT !|fete|rtt,congé
Télétravail|cool|télétravail,maison
ASAP|peur|asap,urgent
Out of office|cool|absent,congé
Charrette|fatigue|charrette,débordé
Pause café|cool|café,pause
Je décroche|fatigue|décroche,fini
Lundi…|morose|lundi
C’est vendredi !|fete|vendredi
Payé !|fete|paie,salaire
En congé|joie|congé,vacances
Je suis sous l’eau|fatigue|sous l'eau,débordé
Reply all…|peur|mail,répondre à tous
Ça part en prod|peur|prod,livraison
Bien reçu|cool|reçu,ok
Je reviens vers vous|cool|mail,reviens
Pas avant mon café|fatigue|café,matin
Heures sup|fatigue|heures sup,tard
Afterwork ?|fete|afterwork,verre
Open space|morose|bureau,open space
Entretien demain|peur|entretien,embauche
Embauché·e !|fete|embauché,job
J’ai démissionné|surprise|démission
Augmentation !|fete|augmentation
Pot de départ|fete|pot,départ
Point à 14 h|cool|point,réunion` },
  { id: 'chef', title: 'Chef d’entreprise', sheet: 'boulot', styles: ['stamp', 'neon', 'label', 'comic'], lines: `Deal !|fete|deal,accord
On signe|fete|signature,contrat
Levée de fonds|fete|levée,investisseur
Objectif atteint|fete|objectif
Go|joie|go,feu vert
No go|rage|no go,refus
Budget validé|joie|budget
On recrute|joie|recrute,embauche
Board à 9 h|peur|board,conseil
Pitch ce soir|peur|pitch
Rentable !|fete|rentable
Premier client|fete|client
Clôture comptable|fatigue|compta,bilan
On pivote|surprise|pivot
Cash is king|cool|trésorerie,cash
Lancement J-1|peur|lancement
Merci l’équipe|amour|équipe,merci
Facture envoyée|cool|facture
En déplacement|cool|déplacement
Vision 2030|cool|vision,stratégie` },
  { id: 'ingenieur', title: 'Ingénieur', sheet: 'boulot', styles: ['notebook', 'stamp', 'comic', 'chalk', 'tag'], lines: `Ça compile|joie|compile,code
Bug…|rage|bug,erreur
Ça marche chez moi|cool|marche,bug
Ship it|fete|livraison,ship
Erreur 404|surprise|404,introuvable
Hotfix|peur|hotfix,correctif
Ctrl + Z|peur|annuler,erreur
Eurêka|fete|eurêka,trouvé
Pas un bug, une feature|cool|feature,bug
Tests verts|joie|tests
Tests rouges|rage|tests
En prod vendredi|peur|prod,vendredi
Merge !|fete|merge
Rollback|peur|rollback
J’ai redémarré|cool|redémarrer
Ça passe en théorie|cool|théorie
Prototype|cool|prototype
Calcul en cours…|fatigue|calcul
It’s alive !|surprise|marche,alive
Plan B|cool|plan b` },
  { id: 'medecin', title: 'Médecin, soignant', sheet: 'metiers', styles: ['scribble', 'stamp', 'scribble', 'postit'], lines: `Ordonnance : repos|fatigue|repos,ordonnance
Garde de nuit|fatigue|garde,nuit
Au bloc|peur|bloc,opération
Prenez soin de vous|amour|soin
Diagnostic : flemme aiguë|fatigue|flemme,diagnostic
Guéris vite|amour|malade,guéris
Un câlin matin et soir|amour|câlin
1 comprimé de patience|cool|patience
Urgences|peur|urgences
Rien de grave|joie|rien de grave,rassure
Buvez de l’eau|cool|eau,boire
Arrêt de travail|fatigue|arrêt,malade
Vacciné·e|cool|vaccin
Fin de garde|fete|garde,fini
Bon rétablissement|amour|rétablissement
Dormez. Vraiment.|fatigue|dormir` },
  { id: 'avocat', title: 'Avocat, justice', sheet: 'metiers', styles: ['stamp', 'gothic', 'western', 'stamp'], lines: `Objection !|rage|objection
Votre honneur|cool|honneur,juge
Affaire classée|joie|classée,réglé
Coupable|rage|coupable
Non coupable|joie|innocent,non coupable
Preuve n°1|surprise|preuve
Accordé|joie|accordé,oui
Rejeté|rage|rejeté,non
Je plaide coupable|peur|coupable,avoue
Sans commentaire|cool|commentaire
Lu et approuvé|joie|approuvé,signé
Sous serment|cool|serment,juré
Verdict ?|peur|verdict
Dossier béton|cool|dossier` },
  { id: 'pilote', title: 'Pilote, voyage', sheet: 'metiers', styles: ['ticket', 'stamp', 'label', 'ticket'], lines: `Embarquement|joie|embarquement,avion
Décollage|fete|décollage
Bien atterri|joie|atterri,arrivé
Roger|cool|roger,reçu
Mayday|peur|mayday,urgence
Jet lag|fatigue|décalage,jet lag
Turbulences|peur|turbulences
Vol retardé|rage|retard,vol
Porte 42|cool|porte,aéroport
Escale|fatigue|escale
Cabine prête|cool|cabine
Bon vol|joie|bon vol,voyage
Passeport ?|peur|passeport
Vacances !|fete|vacances` },
  { id: 'conducteur', title: 'Conducteur', sheet: 'metiers', styles: ['ticket', 'comic', 'tag', 'postit', 'bubble'], lines: `Au volant|cool|volant,conduis
Bouchons…|rage|bouchons,embouteillage
Je conduis, je rappelle|cool|conduis,rappelle
Garé !|joie|garé,parking
Road trip|fete|road trip,route
Permis en poche|fete|permis
Radar…|peur|radar,amende
Plein fait|cool|essence,plein
J’arrive dans 10 min|cool|j'arrive,minutes
Covoit ?|cool|covoiturage
Panne…|rage|panne
Je tourne pour me garer|rage|garer,place
Péage|morose|péage
Bonne route|amour|bonne route` },
  { id: 'politique', title: 'Politique, citoyen', sheet: 'metiers', styles: ['stamp', 'comic', 'paper', 'western'], lines: `Votez !|cool|vote,élection
Je m’engage|cool|engage
Promis juré|cool|promis
Point presse|cool|presse
Motion de censure|rage|censure
Adopté|joie|adopté,voté
Langue de bois|morose|langue de bois
Aux urnes|cool|urnes,vote
Débat ce soir|peur|débat
Pour|joie|pour,oui
Contre|rage|contre,non
Abstention|morose|abstention
Mon programme|cool|programme
Je démens|rage|démens,faux
Infox|rage|infox,faux
Réforme|morose|réforme
Conseil municipal|cool|mairie,conseil
Merci, citoyens|amour|merci` },
  { id: 'eleve', title: 'Élève', sheet: 'ecole', styles: ['chalk', 'notebook', 'crayon', 'paper'], lines: `Devoirs…|morose|devoirs
Contrôle surprise|peur|contrôle,interro
Récré !|fete|récré
Cantine|faim|cantine
20/20|fete|note,bravo
Heure de colle|rage|colle,puni
Vacances !!!|fete|vacances
J’ai oublié mon cahier|peur|oublié,cahier
Prof absent|fete|prof,absent
Exposé demain|peur|exposé
Conseil de classe|peur|conseil de classe
Brevet|peur|brevet,examen
Sonnerie !|joie|sonnerie
Mot dans le carnet|peur|carnet,mot
Sortie scolaire|fete|sortie
Bulletin…|peur|bulletin,notes` },
  { id: 'etudiant', title: 'Étudiant', sheet: 'ecole', styles: ['notebook', 'postit', 'stamp', 'chalk', 'tag'], lines: `Partiels…|peur|partiels,examens
Révisions|fatigue|révisions
BU jusqu’à 22 h|fatigue|bu,bibliothèque
Validé !|fete|validé,semestre
Rattrapages|tristesse|rattrapages
Soirée BDE|fete|soirée,bde
Diplômé·e|fete|diplôme
Pâtes. Encore.|faim|pâtes
Mémoire à rendre|peur|mémoire
Amphi 8 h|fatigue|amphi,cours
Stage trouvé|fete|stage
Loyer payé|morose|loyer
Coloc|cool|coloc
Nuit blanche|fatigue|nuit blanche
Bac + galère|morose|galère
Admis·e !|fete|admis` },
  { id: 'journee', title: 'Moments de la journée', sheet: 'ecole', styles: ['wash', 'postit', 'neon', 'chalk', 'crayon'], lines: `Petit matin|fatigue|matin,réveil
Bonjour !|joie|bonjour
Midi pile|faim|midi
Pause déj|faim|déjeuner
Goûter|faim|goûter
Golden hour|joie|coucher de soleil
Bonne soirée|joie|soirée
Minuit passé|fatigue|minuit
Bonne nuit|fatigue|bonne nuit
Dimanche soir|morose|dimanche
Lundi matin|morose|lundi
Enfin le week-end|fete|week-end
Grasse mat’|joie|grasse matinée
Insomnie|fatigue|insomnie` },
  { id: 'fetes', title: 'Fêtes et moments de l’année', sheet: 'ecole', styles: ['wash'], lines: `Bonne année|fete|bonne année,nouvel an|comic
Joyeux Noël|fete|noël|noel
Saint-Valentin|amour|saint-valentin|calli
Aïd Moubarak|fete|aïd|calli
Ramadan Kareem|fete|ramadan|wash
Joyeuses Pâques|fete|pâques|crayon
14 Juillet|fete|14 juillet,fête nationale|comic
Halloween|peur|halloween|spooky
Bouh !|peur|bouh,peur|spooky
La rentrée|morose|rentrée|chalk
Bonne fête des mères|amour|fête des mères|calli
Bonne fête des pères|amour|fête des pères|wash
Joyeux Diwali|fete|diwali|neon
Hanouka Sameah|fete|hanouka|calli
Nouvel An lunaire|fete|nouvel an lunaire|comic
Fête de la musique|fete|musique|tag
Poisson d’avril|joie|poisson d'avril|crayon
Joyeuses fêtes|fete|fêtes|noel
Meilleurs vœux|fete|vœux|calli
Tabaski|fete|tabaski|wash` },
];
