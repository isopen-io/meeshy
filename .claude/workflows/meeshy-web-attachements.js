export const meta = {
  name: 'meeshy-web-attachements',
  description:
    "Chantier web « zone de saisie, pièces jointes, My Kernel et stickers » de bout en bout : inventaire des issues ouvertes (et ouverture de celles qui manquent), puis EN CONTINU, tour après tour et lot après lot sur apps/web, sans jamais attendre la CI : lecture des erreurs de la CI de dev et correction en tête de lot, développement par meeshy-issues-dev (sonnet pour un lot simple, opus pour un lot sensible ou complexe), REVUE FABLE EN EFFORT MAX à la fin de chaque lot (architecture, optimisation, UI/UX, maintenabilité, sécurité, et les treize dimensions), corrections (opus pour la sécurité, l'architecture et les lots sensibles, sonnet pour le reste) jusqu'à une revue sans constat bloquant ni important, nouvel audit adversarial des lots sensibles corrigés, guichet qui refusionne dev, corrige les erreurs de CI vues et fusionne aussitôt (la CI de dev part à la fusion et se lit au lot suivant), issues de suivi pour le reste. Une revue Fable max d'ensemble clôt le tour.",
  whenToUse:
    "Développer entièrement sur le web la zone de saisie, les pièces jointes, le coffre My Kernel et les stickers. Args, tous optionnels : { attribution (lignes de pied de commit de la session ; défaut aucune), parapluie (issue parente du chantier ; défaut : retrouvée ou ouverte), domaines (['socle','saisie','pieces-jointes','stickers','kernel'] par défaut), issues ([n] : impose la liste au lieu de l'inventaire), seulement / sauter ([cles]), lotsMax (6, par tour), toursMax (4), toursRevue (3), fusionner (true), revueFinale (true), essais (2), qualite ('auto' : sonnet ou opus selon l'étape et le lot | 'extra' : opus partout), repo ('/home/user/meeshy'), base ('dev') }.",
  phases: [
    { title: 'Inventorier', detail: 'issues web ouvertes du périmètre, ordre de dépendance, issues manquantes ouvertes', model: 'opus' },
    { title: 'Santé de dev', detail: 'lit la CI de dev (dev-verte.mjs, journaux des jobs rouges) sans attendre un run en cours', model: 'sonnet' },
    { title: 'Développer', detail: 'un lot à la fois, par meeshy-issues-dev : sonnet si simple, opus si sensible ou complexe' },
    { title: 'Revue Fable', detail: 'fable en effort max : architecture, optimisation, UI/UX, maintenabilité, sécurité', model: 'fable' },
    { title: 'Améliorer', detail: 'corrige les constats bloquants et importants en TDD : opus (sécurité, architecture, sensible) ou sonnet' },
    { title: 'Auditer', detail: 'auditeur-adversarial rejoué si un lot sensible a été corrigé après revue' },
    { title: 'Fusionner', detail: 'guichet : dev dans la branche, erreurs de CI de dev corrigées, gates locaux, fusion immédiate sans attendre la CI : sonnet, opus si sensible' },
    { title: 'Revue d ensemble', detail: 'fable en effort max sur tout ce que le tour a fusionné, constats en issues', model: 'fable' },
  ],
}

// ---------------------------------------------------------------------------
// PARAMÈTRES
// ---------------------------------------------------------------------------
const A = args && typeof args === 'object' ? args : {}
const REPO = typeof A.repo === 'string' && A.repo ? A.repo : '/home/user/meeshy'
const GH = 'isopen-io/meeshy'
const BASE = typeof A.base === 'string' && A.base ? A.base : 'dev'
const ATTR = typeof A.attribution === 'string' ? A.attribution.trim() : ''
const PARAPLUIE = Number.isInteger(A.parapluie) ? A.parapluie : 0
const DOMAINES_TOUS = ['socle', 'saisie', 'pieces-jointes', 'stickers', 'kernel']
const DOMAINES = Array.isArray(A.domaines) && A.domaines.length ? A.domaines.filter(d => DOMAINES_TOUS.includes(d)) : DOMAINES_TOUS
const IMPOSEES = Array.isArray(A.issues) ? A.issues.filter(Number.isInteger) : []
const SAUTER = new Set(Array.isArray(A.sauter) ? A.sauter : [])
const SEULEMENT = new Set(Array.isArray(A.seulement) ? A.seulement : [])
const LOTS_MAX = Number.isInteger(A.lotsMax) && A.lotsMax > 0 ? A.lotsMax : 6
const TOURS_MAX = Number.isInteger(A.toursMax) && A.toursMax > 0 ? A.toursMax : 4
const TOURS_REVUE = Number.isInteger(A.toursRevue) && A.toursRevue > 0 ? A.toursRevue : 3
const FUSIONNER = A.fusionner !== false
const REVUE_FINALE = A.revueFinale !== false
const ESSAIS = Number.isInteger(A.essais) && A.essais >= 0 ? A.essais : 2
const EXTRA = A.qualite === 'extra'
// LE BON MODÈLE À LA BONNE ÉTAPE — fable juge, opus tranche, sonnet exécute.
// opus : ce qui exige du jugement (inventaire, lot sensible ou complexe, correction de sécurité ou d'architecture,
//        fusion d'un lot sensible). sonnet : l'exécution cadrée (lot simple, correction locale, guichet ordinaire).
const FABLE = { model: 'fable', effort: 'max' }
const OPUS = { model: 'opus', effort: 'xhigh' }
const SONNET = EXTRA ? OPUS : { model: 'sonnet', effort: 'high' }
const AXES_OPUS = ['securite', 'architecture']
const lotDifficile = l => l.sensible || l.complexite === 'complexe'
const modeleDev = l => (EXTRA || lotDifficile(l) ? 'extra' : 'standard')
const modeleCorrection = (l, constats) => (l.sensible || constats.some(c => AXES_OPUS.includes(c.axe) && c.gravite === 'bloquant') || constats.length > 4 ? OPUS : SONNET)
const modeleGuichet = l => (l.sensible ? OPUS : SONNET)
const nomModele = m => `${m.model}/${m.effort}`
const PIED = ATTR ? `Pied de tout commit que tu crées :\n${ATTR}` : 'Aucune ligne Co-Authored-By dans tes commits.'
const PIED_GH = 'Termine tout commentaire ou corps d\'issue GitHub par « --- » puis « _Generated by [Claude Code](https://claude.ai/code)_ ».'

const PREUVE_WEB = 'Gates web, en local dans le conteneur, depuis `apps/web` : suite complète (`bun test`), `tsc --noEmit`, build Vite, cliquets et gate de poids ; puis `node scripts/ci/gates-transverses.mjs web` (un verdict PARTIEL dû aux binaires absents se dit, il ne se cache pas). Préconditions de mesure, après CHAQUE fusion de dev : `cd packages/shared && bun run build && npx prisma generate --generator client`.'
const PREUVE_SERVEUR = '`bun run test:coverage` du gateway, tests de `packages/shared`, `tsc`, puis `node scripts/ci/gates-transverses.mjs gateway` et `shared` (parité bun de la CI).'
const CHEMINS = { web: ['apps/web/'], serveur: ['services/gateway/', 'packages/shared/'] }

const DOMAINE_TXT = {
  socle: "le panneau d'ajout du web (le (+) qui déplie le panneau sous la barre, onglets Récents · Galerie · Fichiers · Stickers · Sondage · Position · Contact · Emoji · Meeshy, la même feuille sur une scène) — planche `docs/product/panneau-d-ajout-vue-finale.md`, chantier #22411, et les clés de lot web de `.claude/workflows/meeshy-panneau-d-ajout.js`",
  saisie: "la ZONE DE SAISIE du web, en conversation, en fil de discussion, en commentaire et en édition : le champ (hauteur qui suit le texte, limite, retour à la ligne, Entrée/Maj+Entrée), la bande de pièces jointes du composer (aperçus, progression, retrait, réordre, légende), le glisser-déposer et le collage (fichier, image, texte, lien), la réponse et la citation (bande de réponse), les mentions et leur suggestion, la barre de mise en forme, les emoji rapides et la feuille emoji, la pastille de langue (Prisme), le bouton d'envoi et ses états (vide, prêt, en cours, refusé), l'enregistrement vocal et sa coupe, le brouillon par conversation qui survit au rechargement (texte ET pièces en cours), l'émission de frappe (typing), l'édition d'un message envoyé, les refus et l'accès invité ou chiffré — `apps/web/src/components/composer*.tsx`, `comment-composer*.tsx`, `message-edit-composer.tsx`, `mention-suggestions.tsx`, `thread-composer-*.tsx`, `apps/web/src/lib/send/` (draft-store, paste-route, composer-refill, use-composer-access, attachment-reply), `apps/web/src/lib/api/typing-*`",
  'pieces-jointes': "les pièces jointes du web : choix, aperçu, téléversement (résumable, progression durable, reprise), envoi optimiste, refus motivés, lecture (images, vidéos, sons, documents), pièces protégées (vue unique, floutée, éphémère, chiffrée), réactions, suppression, enregistrement — `apps/web/src/lib/send/`, `apps/web/src/lib/api/attachment*`, `apps/web/src/components/attachment-*`, `composer-attachment-panel.tsx`",
  stickers: "les stickers du web : envoi et lecture PAR RÉFÉRENCE de pack (zéro octet téléversé), feuilles nourries des packs installés, catalogue hors de l'image web, recherche par le sens dans les sept langues, favoris, boutique et créateur, stickers animés et à deux, KLIPY (GIF et stickers par recherche, clé servie par `GET /api/v1/integrations`), stickers vivants",
  kernel: "le coffre My Kernel sur le web : ouverture du coffre et source « Scènes » (#21489), chiffrement sur l'appareil (client OPAQUE), verrouillage dès qu'on en sort, « Ajouter au Kernel » sur tout média enregistrable (#22603), parcours comme une photothèque, envoi sans confirmation, effacement devant un serveur qui ne le sert pas — planche `docs/product/kernel-attachements/`",
}

const COMMUN = `Chantier WEB « zone de saisie, pièces jointes, My Kernel et stickers ». La RÉFÉRENCE est \`apps/ios\` + \`packages/MeeshySDK\` (disposition, hiérarchie, états, gestes, libellés) ; la sémantique vient des planches (\`docs/product/panneau-d-ajout-vue-finale.md\`, \`docs/product/kernel-attachements/\`) et, pour les stickers, des issues de leurs milestones. Si le jumeau iOS d'un lot n'est pas encore livré, le web suit la planche et le code iOS actuel, et le dit dans la PR — il n'attend pas. ` +
  `NE RÉIMPLÉMENTE RIEN : avant la première ligne, inventorie dans ${BASE} ce qui fait déjà tout ou partie du lot (comportement → fichier:ligne → réutilisé, étendu, extrait ou absent) ; seul l'absent s'écrit. Le web CONSOMME \`@meeshy/shared\` (types, résolveurs du Prisme, présence) au lieu de les recopier. ` +
  `Règles qui tiennent pour chaque lot : Cache-First et Stale-While-Revalidate (aucun spinner sur un cache non vide), mise à jour optimiste avec retour arrière, lecture hors ligne, rétrocompatibilité serveur ↔ client, conversation chiffrée de bout en bout = rien en clair vers le serveur (fail-closed), contenu protégé jamais exposé à côté de ce qui est gardé (vignette, nom, URL, transcription), les sept langues du catalogue, accessibilité (clavier, lecteur d'écran, cibles 44 px, RTL), budget de taille des fichiers (1 000–1 200 lignes) et cohésion.`
const PUBLIER = `PUBLIER AU PLUS TÔT : pousse chaque commit sur le remote dès qu'il est fait (jamais de travail local non poussé), et ouvre la PR vers ${BASE} EN BROUILLON dès le premier push du lot (titre = résultat attendu, « Refs #n ») ; les étapes suivantes poussent sur cette même PR et la passent prête à la fin.`
const DEJA_PUBLIES = args.dejaPublies || []

const regleChemins = p => `CHEMINS : tu n'écris QUE sous ${CHEMINS[p].map(c => `\`${c}\``).join(' et ')}. Un besoin hors de ces chemins (un type partagé, une route, une clé) devient une issue « Serveur : … » sous le parapluie, et le lot reste rétrocompatible (champ absent ⇒ ancien comportement) — sauf si le lot est lui-même de plateforme « serveur ».`

// ---------------------------------------------------------------------------
// SCHÉMAS
// ---------------------------------------------------------------------------
const S_INVENTAIRE = {
  type: 'object',
  properties: {
    parapluie: { type: 'number' },
    lots: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          n: { type: 'number' },
          cle: { type: 'string' },
          titre: { type: 'string' },
          domaine: { type: 'string', enum: ['socle', 'saisie', 'pieces-jointes', 'stickers', 'kernel'] },
          complexite: { type: 'string', enum: ['simple', 'complexe'] },
          plateforme: { type: 'string', enum: ['web', 'serveur'] },
          sensible: { type: 'boolean' },
          apres: { type: 'string' },
          notes: { type: 'string' },
          creee: { type: 'boolean' },
        },
        required: ['n', 'cle', 'titre', 'domaine', 'complexite', 'plateforme', 'sensible', 'apres', 'notes', 'creee'],
      },
    },
    horsPerimetre: { type: 'array', items: { type: 'object', properties: { n: { type: 'number' }, raison: { type: 'string' } }, required: ['n', 'raison'] } },
  },
  required: ['parapluie', 'lots', 'horsPerimetre'],
}

const AXES = ['architecture', 'optimisation', 'ui-ux', 'maintenabilite', 'securite']
const S_REVUE = {
  type: 'object',
  properties: {
    verdict: { type: 'string', enum: ['pret', 'a-corriger'] },
    constats: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          axe: { type: 'string', enum: AXES },
          gravite: { type: 'string', enum: ['bloquant', 'important', 'mineur'] },
          fichier: { type: 'string' },
          ligne: { type: 'number' },
          constat: { type: 'string' },
          preuve: { type: 'string' },
          correction: { type: 'string' },
        },
        required: ['id', 'axe', 'gravite', 'fichier', 'constat', 'preuve', 'correction'],
      },
    },
    dimensionsMures: { type: 'array', items: { type: 'string' } },
    dimensionsRestantes: { type: 'array', items: { type: 'string' } },
    resume: { type: 'string' },
  },
  required: ['verdict', 'constats', 'dimensionsMures', 'dimensionsRestantes', 'resume'],
}

const S_CORRECTION = {
  type: 'object',
  properties: {
    corriges: { type: 'array', items: { type: 'string' } },
    refuses: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, raison: { type: 'string' } }, required: ['id', 'raison'] } },
    sha: { type: 'string' },
    vert: { type: 'boolean' },
    sensibleTouche: { type: 'boolean' },
    raison: { type: 'string' },
  },
  required: ['corriges', 'refuses', 'vert', 'sensibleTouche', 'raison'],
}

const S_AUDIT = {
  type: 'object',
  properties: { passe: { type: 'boolean' }, constats: { type: 'array', items: { type: 'string' } }, raison: { type: 'string' } },
  required: ['passe', 'constats', 'raison'],
}

const S_GUICHET = {
  type: 'object',
  properties: { fusionne: { type: 'boolean' }, sha: { type: 'string' }, devContenu: { type: 'string' }, ciRun: { type: 'string' }, raison: { type: 'string' }, suivis: { type: 'array', items: { type: 'number' } } },
  required: ['fusionne', 'raison', 'suivis'],
}

const S_FINALE = {
  type: 'object',
  properties: { constats: S_REVUE.properties.constats, issuesOuvertes: { type: 'array', items: { type: 'number' } }, resume: { type: 'string' } },
  required: ['constats', 'issuesOuvertes', 'resume'],
}

// ---------------------------------------------------------------------------
// 1. INVENTAIRE — les issues existantes d'abord, les manquantes ensuite
// ---------------------------------------------------------------------------
const inventorier = tour => agent(`Dépôt \`${GH}\`, clone \`${REPO}\` (fais \`git fetch origin ${BASE}\` et lis l'arbre de \`origin/${BASE}\`). Tu prépares la liste ORDONNÉE des lots web d'un chantier. Tu ne développes rien.

${COMMUN}

PÉRIMÈTRE (domaines retenus) :
${DOMAINES.map(d => `- ${d} : ${DOMAINE_TXT[d]}`).join('\n')}

1. PARAPLUIE. ${PARAPLUIE ? `L'issue parente est #${PARAPLUIE}.` : `Cherche une issue ouverte qui porte « clé de chantier : web-attachements » (\`gh api -X GET search/issues -f q='repo:${GH} is:issue is:open "clé de chantier : web-attachements" in:body'\`). Absente ⇒ ouvre-la (outil GitHub MCP \`issue_write\`, chargé par ToolSearch, sinon \`gh api repos/${GH}/issues -f title=… -f body=…\`) : titre « Le web saisit, joint, garde et envoie tout comme iOS : zone de saisie, pièces jointes, My Kernel et stickers », corps Contexte · Preuve · Critère de fin · Dimensions visées · Source (\`.claude/workflows/meeshy-web-attachements.js\`), puis la ligne « clé de chantier : web-attachements ».`} ${PIED_GH}
2. ISSUES EXISTANTES. ${IMPOSEES.length ? `La liste est IMPOSÉE : ${IMPOSEES.map(n => `#${n}`).join(', ')}. Lis chacune ; n'en ajoute aucune.` : `Balaye les issues OUVERTES dont le livrable est sur le web dans le périmètre : sous-issues du parapluie ; recherches par titre et corps (« web », « sticker », « KLIPY », « Kernel », « pièce jointe », « attachment », « téléversement », « panneau d'ajout », « composer », « zone de saisie », « brouillon », « mention », « coller », « réponse », « vocal ») ; milestones des stickers, du Kernel et du panneau d'ajout (\`gh api "repos/${GH}/milestones?state=open&per_page=100&page=N"\`, puis leurs issues). Attends 3 s entre deux recherches (quota). Garde une issue si une partie de son livrable se fait dans \`apps/web\` (ou côté serveur pour un contrat que le web attend) ; écarte, dans \`horsPerimetre\`, celles qui ne visent qu'iOS ou Android, celles qui attendent une \`décision-produit\` non tranchée, et les doublons (garde la plus précise).`}
3. MANQUES. ${IMPOSEES.length ? 'Aucune création.' : `Compare le code web de ${BASE} à iOS dans chaque domaine retenu. Pour chaque écart réel qu'aucune issue ne porte, ouvre une issue (titre sémantique = le résultat attendu, corps Contexte · Preuve · Critère de fin · Dimensions visées · Source, puis la ligne « clé de lot : <clé> », \`parent\` = le parapluie, et le milestone existant du domaine). Pour le panneau d'ajout, reprends EXACTEMENT les clés et titres web de \`.claude/workflows/meeshy-panneau-d-ajout.js\` (\`web-panneau-socle\`, \`web-galerie\`, …) pour que ce workflow-là les retrouve. Au plus 12 créations par tour : dis dans \`horsPerimetre\` (n: 0) ce que tu as laissé.`}
4. ORDRE. Range les lots par dépendance : zone de saisie (ce que les autres lots posent dans le composer) et socle du panneau → pièces jointes → stickers → Kernel ; un contrat serveur avant l'écran qui le lit (lot de plateforme « serveur » dans les chemins ${CHEMINS.serveur.join(', ')}) ; pour le Kernel, l'ouverture du coffre web (#21489, partie web) avant toute porte vers le Kernel. \`apres\` = la clé du lot dont celui-ci dépend dans la liste, ou ''.
5. Pour chaque lot : \`cle\` = la « clé de lot » de l'issue si elle en porte une, sinon \`web-<n>-<slug court>\` ; \`sensible\` = vrai s'il touche chiffrement, Kernel, authentification, contrôle d'accès, contenu protégé ou migration ; \`notes\` = 4 à 8 lignes concrètes pour le développeur (ce que fait iOS et où, ce que le web a déjà et où, ce qui manque, les témoins attendus, ce qui part À CÔTÉ de ce qu'on garde) ; \`creee\` = vrai si tu viens de l'ouvrir ; \`complexite\` = « complexe » si le lot touche plusieurs couches (store, réseau, socket, rendu), un état partagé, un pipeline (téléversement, file hors ligne), plus de ~5 fichiers, ou une logique sans jumeau iOS lisible — sinon « simple ». Ce champ choisit le modèle (opus ou sonnet) : en cas de doute, « complexe ».`, { label: tour ? `inventaire#${tour + 1}` : 'inventaire', phase: 'Inventorier', model: 'opus', effort: 'high', schema: S_INVENTAIRE })

phase('Inventorier')
const inventaire = await inventorier(0)

if (!inventaire) return { erreur: 'inventaire perdu : relancer le workflow' }
const parapluie = inventaire.parapluie

// ---------------------------------------------------------------------------
// 2. LA REVUE FABLE — le juge de fin de chaque lot
// ---------------------------------------------------------------------------
const revue = (l, pr, tour, dejaRefuses) => agent(`REVUE DE FIN DE LOT — tour ${tour + 1}/${TOURS_REVUE}. Lot « ${l.cle} » (issue #${l.n} : ${l.titre}), PR #${pr} de \`${GH}\`, clone \`${REPO}\`. Tu LIS, tu n'écris rien (ni commit, ni commentaire).

Lis l'issue, puis le diff COMPLET de la PR contre \`origin/${BASE}\` (\`gh api repos/${GH}/pulls/${pr}\` pour la branche de tête, puis \`git fetch origin <branche> ${BASE}\` et \`git diff origin/${BASE}...origin/<branche>\`), et le code voisin que le diff appelle ou remplace. Compare au comportement iOS de référence (\`apps/ios\`, \`packages/MeeshySDK\`).

${COMMUN}

Juge le lot sur CINQ AXES, chacun à fond :
- architecture : frontières (composant de kit agnostique vs orchestration app), direction des dépendances, une seule source de vérité (\`@meeshy/shared\` consommé, pas recopié), jumelle divergente, couplage au réseau, état (Zustand) au bon niveau ;
- optimisation : temps avant que l'utilisateur VOIE quelque chose (cache d'abord, rien de bloquant au montage), re-rendus inutiles, listes longues virtualisées, images et vidéos paresseuses et dimensionnées, poids du bundle (imports lourds, découpage), mémoire (écouteurs, URL objet, workers, caches non bornés libérés au démontage), requêtes en double ;
- ui-ux : conformité à iOS et à la planche (disposition, hiérarchie, états vide / chargement / erreur / hors ligne / refus), retour instantané, animation qui explique, accessibilité (clavier, focus, lecteur d'écran, contrastes, cibles 44 px, RTL), libellés dans les sept langues, motifs modernes du web (charge la compétence \`modern-web-guidance\` pour les dialogues, formulaires, défilements et transitions) ;
- maintenabilite : TypeScript strict sans \`any\` ni assertion injustifiée, Zod aux frontières, fonctions ≤ 80 lignes, fichiers sous le budget, immuabilité, tests de COMPORTEMENT par l'API publique (pas d'implémentation), témoin qui tomberait si la règle cassait, aucune duplication d'un existant ;
- securite : fail-closed, contenu protégé et chiffré (rien en clair vers le serveur, rien À CÔTÉ de ce qui est gardé : vignette, nom, URL, transcription, cache), XSS et injection HTML, URL non fiables, clés et secrets (aucune clé embarquée, \`/integrations\` seul), révocation et verrouillage du Kernel, données laissées en mémoire ou en stockage local.
Puis les treize dimensions du CLAUDE.md racine : lesquelles sont mûres, lesquelles restent.

Règles du verdict :
- un constat = un défaut VÉRIFIÉ dans le code (fichier, ligne, et la preuve : extrait, commande jouée, scénario qui casse), avec la correction attendue. Pas de goût personnel, pas de « on pourrait ».
- gravité : « bloquant » = faille, perte de données, régression, règle du dépôt violée, test absent pour un comportement livré ; « important » = lenteur visible, état manquant, défaut d'accessibilité, dette qui gênera le lot suivant ; « mineur » = le reste.
- id stable : \`<axe>-<fichier court>-<mot clé>\`, identique d'un tour à l'autre pour le même défaut.
${dejaRefuses.length ? `- Constats déjà REFUSÉS par le correcteur, avec sa raison — ne les reprends que si sa raison est fausse, et dis pourquoi dans \`preuve\` : ${dejaRefuses.map(r => `${r.id} (${r.raison})`).join(' ; ')}` : ''}
\`verdict\` = « pret » s'il ne reste aucun constat bloquant ni important.`, { label: `revue-fable:${l.cle}#${tour + 1}`, phase: 'Revue Fable', ...FABLE, schema: S_REVUE })

const ameliorer = (l, pr, constats) => agent(`AMÉLIORATION APRÈS REVUE — lot « ${l.cle} » (issue #${l.n}), PR #${pr} de \`${GH}\`, clone \`${REPO}\`. ${regleChemins(l.plateforme)}

Travaille dans un worktree de la branche de tête de la PR (\`git worktree add ${REPO.replace(/\/[^/]+$/, '')}/wt-revue-${l.cle} <branche>\`, quatre worktrees au plus dans tout le dépôt : range d'abord s'il le faut). Commence par \`git fetch origin ${BASE}\` et \`git merge --no-edit origin/${BASE}\` (la correction déjà sur ${BASE} se garde).

Corrige CHACUN de ces constats, à la cause racine, en TDD (témoin rouge d'abord, puis le vert minimal) :
${constats.map(c => `- [${c.id}] (${c.axe}, ${c.gravite}) ${c.fichier}${c.ligne ? `:${c.ligne}` : ''} — ${c.constat}\n  preuve : ${c.preuve}\n  correction attendue : ${c.correction}`).join('\n')}

Un constat que tu juges faux se REFUSE avec une raison vérifiable (commande, extrait) — jamais en silence. Rien d'autre que ces constats : pas de refonte opportuniste.
Rejoue : ${l.plateforme === 'serveur' ? PREUVE_SERVEUR : PREUVE_WEB} Rouge ⇒ cause racine, au plus ${ESSAIS} tours ; jamais un test sauté ni désactivé. Commit (message qui cite #${l.n} et les ids corrigés), push (\`git push -u origin <branche>\`, 4 essais espacés sur erreur réseau). Retire le worktree s'il est propre et poussé.
${PIED}
Rends \`corriges\` (ids), \`refuses\`, le \`sha\` poussé, \`vert\` (gates verts au SHA poussé), \`sensibleTouche\` (vrai si tu as changé du code de chiffrement, de Kernel, d'authentification, de contrôle d'accès ou de contenu protégé), \`raison\` (une phrase).`, { label: `ameliorer:${l.cle}`, phase: 'Améliorer', ...modeleCorrection(l, constats), schema: S_CORRECTION })

const reAudit = (l, pr) => agent(`Lot SENSIBLE « ${l.cle} » (issue #${l.n}), PR #${pr} de \`${GH}\`, clone \`${REPO}\`. Des corrections ont été poussées APRÈS l'audit du développement : audite de nouveau le diff complet de la PR contre \`origin/${BASE}\`, en cherchant à casser (fuite de clair, contenu protégé exposé à côté, clé ou session qui survit au verrouillage, contrôle d'accès contourné, rétrocompatibilité rompue). Tu n'écris rien. \`passe\` = aucun constat bloquant.`, { label: `reaudit:${l.cle}`, phase: 'Auditer', agentType: 'auditeur-adversarial', ...OPUS, schema: S_AUDIT })

const S_CI = {
  type: 'object',
  properties: {
    verdict: { type: 'string', enum: ['vert', 'rouge', 'aucun', 'illisible'] },
    sha: { type: 'string' },
    run: { type: 'string' },
    avance: { type: 'number' },
    enCours: { type: 'array', items: { type: 'string' } },
    erreurs: { type: 'array', items: { type: 'object', properties: { job: { type: 'string' }, fichier: { type: 'string' }, message: { type: 'string' }, toujours: { type: 'boolean' } }, required: ['job', 'message', 'toujours'] } },
    resume: { type: 'string' },
  },
  required: ['verdict', 'erreurs', 'resume'],
}

// LA CI DE DEV SE LIT, ELLE NE S'ATTEND JAMAIS : le verdict du lot précédent arrive pendant le lot suivant.
const etatCiDev = moment => agent(`ÉTAT DE LA CI DE \`${BASE}\` — clone \`${REPO}\`, dépôt \`${GH}\`. Tu LIS, tu n'écris rien, et tu n'ATTENDS rien : un run en cours se note et se laisse.
1. \`git fetch origin ${BASE}\` puis \`node scripts/ci/dev-verte.mjs\` (0 vert · 1 rouge · 3 aucun verdict · 2 lecture impossible) : verdict, SHA jugé, run, et de combien de commits \`${BASE}\` a avancé depuis. Relève aussi les runs de \`ci.yml\` encore en cours sur \`${BASE}\` (\`gh api "repos/${GH}/actions/workflows/ci.yml/runs?branch=${BASE}&status=in_progress&per_page=5"\`), sans les attendre.
2. Rouge : pour chaque job en échec du run jugé (\`gh api repos/${GH}/actions/runs/<id>/jobs\`, puis \`gh api repos/${GH}/actions/jobs/<job>/logs\`), extrais CHAQUE erreur : fichier:ligne, message exact (compilation, témoin, cliquet, garde de texte). Une annulation n'est pas une erreur.
3. Pour chaque erreur, \`toujours\` = l'erreur existe-t-elle encore sur la tête de \`origin/${BASE}\` ? Vérifie par le code (le commit fautif a-t-il été corrigé depuis ?) et, si c'est rapide, en rejouant le seul témoin concerné en local (préconditions : \`cd packages/shared && bun run build && npx prisma generate --generator client\`). Range à part ce qui relève d'un binaire absent du conteneur (tableau du CLAUDE.md racine) : ce n'est pas une erreur du dépôt.
Rends le verdict, les erreurs et un \`resume\` d'une phrase.`, { label: `ci-dev:${moment}`, phase: 'Santé de dev', model: 'sonnet', effort: 'medium', schema: S_CI })

const erreursCi = ci => (ci && ci.erreurs ? ci.erreurs.filter(e => e.toujours) : [])
const consigneCi = ci => {
  const e = erreursCi(ci)
  return e.length
    ? `ERREURS DE LA CI DE \`${BASE}\` À CORRIGER D'ABORD (run ${ci.run || '?'}, SHA ${ci.sha || '?'}) — après la synchronisation de \`${BASE}\`, avant toute autre ligne : corrige chacune à sa cause racine et rejoue en local le témoin ou la compilation qui la montre. Si le fichier fautif sort de tes chemins, touche ce seul fichier, au minimum, garde les corrections déjà sur \`${BASE}\`, et dis-le dans la PR (« Correction de la CI de ${BASE} »).\n${e.map(x => `- [${x.job}] ${x.fichier || ''} — ${x.message}`).join('\n')}`
    : `CI de \`${BASE}\` : ${ci ? ci.resume : 'non lue'} — rien à corriger d'abord.`
}
const SANS_CI = `TU N'ATTENDS AUCUNE CI. Le lot se développe d'un trait ; il se vérifie par la lecture du code et par les gates LOCAUX. La CI part d'elle-même à la fusion dans \`${BASE}\`, et son verdict se lit au lot suivant.`

const guichet = (l, pr, derniere, ci) => agent(`GUICHET DE FUSION — lot « ${l.cle} », PR #${pr} de \`${GH}\` (issue #${l.n}, parapluie #${parapluie}), clone \`${REPO}\`. Tu fusionnes cette PR dans \`${BASE}\` MAINTENANT, sans attendre aucune CI, ou tu dis pourquoi tu ne le fais pas. Outils GitHub MCP par ToolSearch (\`pull_request_read\`, \`merge_pull_request\`, \`issue_write\`, \`add_issue_comment\`), sinon \`gh api\` (REST seulement).

1. Fichiers de la PR. ${regleChemins(l.plateforme)} Exception : une correction d'erreur de la CI de \`${BASE}\` peut toucher le fichier fautif, au minimum. Tout autre fichier hors chemins ⇒ \`fusionne: false\`.
2. Worktree de la branche (\`${REPO.replace(/\/[^/]+$/, '')}/wt-guichet-${l.cle}\`, quatre au plus) : \`git fetch origin ${BASE}\` puis \`git merge --no-edit origin/${BASE}\` — jamais de rebase ni de \`--ours\` global ; la correction déjà sur ${BASE} se garde et le lot s'y adapte. Conflit indécidable sans perdre un comportement ⇒ \`git merge --abort\`, \`fusionne: false\`.
3. ${consigneCi(ci)}
4. Rejoue sur l'arbre FUSIONNÉ : ${l.plateforme === 'serveur' ? PREUVE_SERVEUR : PREUVE_WEB} Rouge ⇒ cause racine (au plus ${ESSAIS} tours), jamais un test sauté. Un rouge qui se reproduit à l'identique sur \`origin/${BASE}\` nu (vérifie-le) n'est pas du lot : corrige-le s'il est simple, sinon fusionne quand même et dis-le. Un rouge DU LOT toujours là ⇒ \`fusionne: false\`.
5. Push (4 essais espacés sur erreur réseau). JUSTE AVANT de fusionner : \`git fetch origin ${BASE}\` ; si ${BASE} a avancé, refusionne-la, rejoue \`tsc\` et les témoins des fichiers touchés, pousse. Puis fusionne AUSSITÔT (méthode \`merge\`) : n'attends ni checks ni CI. Si GitHub refuse la fusion (checks requis, protection), rends \`fusionne: false\` avec le message exact.
6. La poussée sur \`${BASE}\` lance \`ci.yml\` : relève l'id du run (\`gh api "repos/${GH}/actions/workflows/ci.yml/runs?branch=${BASE}&head_sha=<sha de fusion>"\`) et rends-le dans \`ciRun\`, SANS l'attendre. Son verdict sera lu au lot suivant.
7. Commente l'issue #${l.n} : PR, SHA fusionné, SHA de ${BASE} contenu (« ${BASE} fusionnée dans la branche, ses corrections gardées, gardes locales rejouées sur l'arbre fusionné »), erreurs de CI de ${BASE} corrigées, run CI lancé, et le bilan de la revue Fable : ${derniere ? `verdict « ${derniere.verdict} », ${derniere.resume} Dimensions mûres : ${derniere.dimensionsMures.join(', ') || '—'} ; restantes : ${derniere.dimensionsRestantes.join(', ') || '—'}.` : 'non disponible.'} Ferme l'issue si la PR ne l'a pas fermée (une issue multi-plateformes reste ouverte : commente seulement la livraison web).
8. SUIVIS — ouvre une issue sous le parapluie #${parapluie} (titre sémantique, corps Contexte · Preuve · Critère de fin, ligne « clé de lot : web-suivi-<id> », milestone de l'issue #${l.n}) pour CHAQUE constat restant non corrigé${derniere && derniere.constats.length ? ` : ${derniere.constats.map(c => `[${c.id}] ${c.gravite} — ${c.constat} (${c.fichier})`).join(' ; ')}` : ' (aucun)'} et pour chaque dimension restante. Cherche d'abord si une issue la porte déjà, pour ne rien doubler.
9. Retire le worktree s'il est propre et poussé. ${PIED} ${PIED_GH}
Rends \`fusionne\`, \`sha\`, \`devContenu\`, \`ciRun\`, \`raison\` (une phrase), \`suivis\`.`, { label: `guichet:${l.cle}`, phase: 'Fusionner', ...modeleGuichet(l), schema: S_GUICHET })

// ---------------------------------------------------------------------------
// 3. EN CONTINU — tour après tour, lot après lot, sans jamais attendre la CI.
// Une seule branche web vivante à la fois (apps/web ne se dispute pas) ; un lot qui échoue
// n'arrête que ceux qui dépendent de lui.
// ---------------------------------------------------------------------------
const bilan = []
const livres = new Set()
const echoues = new Set()
const traites = new Set()
const ensembles = []
let inv = inventaire

for (let tour = 0; tour < TOURS_MAX; tour++) {
  if (tour > 0) {
    phase('Inventorier')
    inv = await inventorier(tour)
    if (!inv) { log(`Tour ${tour + 1} : inventaire perdu, arrêt`); break }
  }
  const tous = inv.lots.filter(l => DOMAINES.includes(l.domaine))
  const choisis = tous.filter(l => !traites.has(l.cle) && !SAUTER.has(l.cle) && (!SEULEMENT.size || SEULEMENT.has(l.cle)))
  const LOTS = choisis.slice(0, LOTS_MAX)
  log(`Tour ${tour + 1}/${TOURS_MAX} — parapluie #${parapluie} : ${tous.length} lot(s) dans le périmètre, ${LOTS.length} pris : ${LOTS.map(l => `${l.cle} (#${l.n})`).join(', ') || 'aucun'}`)
  if (choisis.length > LOTS.length) log(`Pour le tour suivant (lotsMax = ${LOTS_MAX}) : ${choisis.slice(LOTS_MAX).map(l => l.cle).join(', ')}`)
  if (inv.horsPerimetre.length) log(`Hors périmètre : ${inv.horsPerimetre.map(h => `${h.n ? `#${h.n}` : '—'} ${h.raison}`).join(' ; ')}`)
  if (!LOTS.length) { log('Plus aucun lot à prendre : fin du chantier pour ce lancement'); break }
  const fusionnesDuTour = []

  for (const l of LOTS) {
    traites.add(l.cle)
    const amont = l.apres && (echoues.has(l.apres) || (traites.has(l.apres) && !livres.has(l.apres)) || LOTS.some(x => x.cle === l.apres && !livres.has(x.cle)))
    if (amont) {
      echoues.add(l.cle)
      bilan.push({ cle: l.cle, issue: l.n, etat: 'en attente', raison: `dépend de ${l.apres}, non fusionné` }); continue
    }
    const echec = (e) => { echoues.add(l.cle); bilan.push({ cle: l.cle, issue: l.n, ...e }); log(`Lot ${l.cle} : ${e.etat} — ${e.raison || ''} ; on continue`) }

    phase('Santé de dev')
    const ciAvant = await etatCiDev(`avant:${l.cle}`)
    if (ciAvant) log(`CI de ${BASE} avant ${l.cle} : ${ciAvant.verdict} — ${erreursCi(ciAvant).length} erreur(s) encore présente(s)`)

    phase('Développer')
    log(`Lot ${l.cle} (#${l.n}, ${l.domaine}, ${l.complexite}${l.sensible ? ', sensible' : ''}) : régime « ${modeleDev(l)} » (${modeleDev(l) === 'extra' ? 'opus' : 'sonnet, relecture opus'}), guichet ${nomModele(modeleGuichet(l))}`)
    const notes = `${COMMUN}${DEJA_PUBLIES.includes(l.cle) ? '' : `\n\n${PUBLIER}`}\n\n${SANS_CI}\n\n${consigneCi(ciAvant)}\n\n${l.notes}\n\n${regleChemins(l.plateforme)}\n${l.plateforme === 'serveur' ? PREUVE_SERVEUR : PREUVE_WEB}${l.sensible ? '\n\nLOT SENSIBLE : audit par l\'agent auditeur-adversarial avant toute fusion.' : ''}`
    let dev = null
    try {
      dev = await workflow({ scriptPath: `${REPO}/.claude/workflows/meeshy-issues-dev.js` }, {
        issues: [{ n: l.n, plateforme: l.plateforme, cle: l.cle, notes }],
        repo: REPO, base: BASE, essais: ESSAIS, qualite: modeleDev(l), worktrees: 1, ...(ATTR ? { attribution: ATTR } : {}),
      })
    } catch (e) { dev = null }
    const prInfo = dev && Array.isArray(dev.prs) ? dev.prs[0] : null
    if (!prInfo) { echec({ etat: 'bloqué au développement', raison: dev && dev.bloques && dev.bloques[0] ? dev.bloques[0].raison : 'développement perdu' }); continue }
    const pr = prInfo.pr

    const refuses = []
    let derniere = null
    let corrigeApresAudit = false
    let rouge = false
    for (let t = 0; t < TOURS_REVUE; t++) {
      derniere = await revue(l, pr, t, refuses)
      if (!derniere) break
      const aCorriger = derniere.constats.filter(c => c.gravite !== 'mineur' && !refuses.some(r => r.id === c.id))
      log(`Revue Fable ${l.cle} #${t + 1} : ${derniere.verdict} — ${derniere.constats.length} constat(s), ${aCorriger.length} à corriger (${AXES.map(a => `${a} ${derniere.constats.filter(c => c.axe === a).length}`).join(', ')})`)
      if (!aCorriger.length) break
      log(`Correction ${l.cle} : ${nomModele(modeleCorrection(l, aCorriger))}`)
      const corr = await ameliorer(l, pr, aCorriger)
      if (!corr) { rouge = true; break }
      refuses.push(...corr.refuses)
      if (corr.sensibleTouche) corrigeApresAudit = true
      if (!corr.vert) { rouge = true; break }
    }
    const restants = derniere ? derniere.constats.filter(c => c.gravite !== 'mineur' && !refuses.some(r => r.id === c.id)) : []
    if (!derniere || rouge || (derniere.verdict !== 'pret' && restants.length)) {
      echec({ pr, etat: 'PR ouverte : revue non soldée', raison: rouge ? 'gates locaux rouges après correction' : `${restants.length} constat(s) bloquant(s) ou important(s) après ${TOURS_REVUE} tours : ${restants.map(c => c.id).join(', ')}` }); continue
    }

    if (l.sensible && corrigeApresAudit) {
      phase('Auditer')
      const au = await reAudit(l, pr)
      if (!au || !au.passe) { echec({ pr, etat: 'PR ouverte : ré-audit rouge', raison: au ? `${au.raison} — ${au.constats.join(' ; ')}` : 'ré-audit perdu' }); continue }
    }

    if (!FUSIONNER) { livres.add(l.cle); bilan.push({ cle: l.cle, issue: l.n, pr, etat: 'PR prête, non fusionnée', revue: derniere.resume }); continue }

    phase('Santé de dev')
    const ciFusion = await etatCiDev(`fusion:${l.cle}`)
    phase('Fusionner')
    const g = await guichet(l, pr, derniere, ciFusion)
    if (g && g.fusionne) {
      livres.add(l.cle)
      fusionnesDuTour.push({ cle: l.cle, issue: l.n, pr })
      bilan.push({ cle: l.cle, issue: l.n, pr, etat: 'fusionné', sha: g.sha, devContenu: g.devContenu, ciRun: g.ciRun, suivis: g.suivis, dimensionsMures: derniere.dimensionsMures })
      log(`Lot ${l.cle} : PR #${pr} fusionnée dans ${BASE}, CI ${g.ciRun || 'lancée'} (non attendue)${g.suivis.length ? `, suivis ${g.suivis.map(n => `#${n}`).join(', ')}` : ''}`)
    } else {
      echec({ pr, etat: 'PR ouverte, non fusionnée', raison: g ? g.raison : 'guichet perdu' })
    }
  }

  // REVUE D'ENSEMBLE du tour — ce que les lots ne voient pas un par un ; ses constats nourrissent l'inventaire suivant
  if (REVUE_FINALE && fusionnesDuTour.length) {
    phase('Revue d ensemble')
    const f = await agent(`REVUE D'ENSEMBLE du tour ${tour + 1} — chantier web « zone de saisie, pièces jointes, My Kernel et stickers », parapluie #${parapluie}, clone \`${REPO}\` (\`git fetch origin ${BASE}\`). PR fusionnées ce tour : ${fusionnesDuTour.map(b => `#${b.pr} (${b.cle}, issue #${b.issue})`).join(', ')}.

Lis ces PR ensemble, puis l'état de \`apps/web\` sur \`origin/${BASE}\` dans leurs zones. Cherche ce qu'aucune revue de lot ne peut voir seule : deux lots qui ont écrit la même chose deux fois, deux composants jumeaux, un état réparti entre deux stores, un cache ou un écouteur non libéré à la jonction, des écarts de vocabulaire, d'icône ou de geste entre les domaines (zone de saisie, pièces jointes, stickers, Kernel), un chemin d'envoi qui contourne une garde posée par un autre lot, un poids de bundle qui a monté, une incohérence avec iOS. Mêmes cinq axes que la revue de lot (architecture, optimisation, ui-ux, maintenabilite, securite), mêmes règles de preuve.

Ensuite, pour chaque constat bloquant ou important, ouvre une issue sous le parapluie #${parapluie} (cherche d'abord qu'aucune ne le porte ; titre sémantique ; corps Contexte · Preuve · Critère de fin · Dimensions visées ; ligne « clé de lot : web-ensemble-<id> »). Le tour suivant les développe. Rien d'autre n'est écrit. ${PIED_GH}`, { label: `revue-fable:ensemble#${tour + 1}`, phase: 'Revue d ensemble', ...FABLE, schema: S_FINALE })
    if (f) { ensembles.push({ tour: tour + 1, resume: f.resume, issues: f.issuesOuvertes, constats: f.constats.length }); log(`Revue d'ensemble du tour ${tour + 1} : ${f.constats.length} constat(s), issues ${f.issuesOuvertes.map(n => `#${n}`).join(', ') || '—'}`) }
  }
}

phase('Santé de dev')
const ciFin = await etatCiDev('fin')

return {
  parapluie,
  fusionnes: bilan.filter(b => b.etat === 'fusionné').length,
  echoues: [...echoues],
  lots: bilan,
  revuesEnsemble: ensembles,
  ciDevFin: ciFin ? { verdict: ciFin.verdict, sha: ciFin.sha, run: ciFin.run, erreurs: erreursCi(ciFin) } : null,
  suite: `Relancer pour continuer : les issues fermées sont sautées, les lots en échec et leurs dépendants reviennent à l'inventaire, et les erreurs de la CI de ${BASE} sont corrigées par le premier lot.`,
}
