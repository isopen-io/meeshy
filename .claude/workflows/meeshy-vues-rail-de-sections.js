export const meta = {
  name: 'meeshy-vues-rail-de-sections',
  description:
    "Rail de sections des vues complexes (#21605) : inventaire des vues qui empilent des sections sur les trois clients, qualification contradictoire (le principe « recherche, rail de puces, Tout par défaut » s'y applique-t-il ?), proposition de mise à jour de la planche, puis alignement délégué à meeshy-conformite-vues. N'écrit rien hors du mode « livrer ».",
  whenToUse:
    "Mettre à jour la liste des vues complexes et les aligner sur la planche docs/product/vues-complexes-vue-finale.md. Args (objet ou chaîne JSON) : { mode ('inventaire' | 'audit' | 'livrer', défaut 'audit'), plateformes (['ios','web','android'], la première est la référence), planche, seulement (noms de vues), sauter, grain, milestone (306), chantier (21605), attribution, date, consignes, votes (1 à 3 contradicteurs par vue, défaut 2) }.",
  phases: [
    { title: 'Inventorier', detail: 'une lecture par plateforme : les écrans qui empilent des sections ou portent déjà un rail' },
    { title: 'Rapprocher', detail: 'une même vue retrouvée sur les trois clients devient une seule ligne' },
    { title: 'Qualifier', detail: 'par vue : sections, puces, verdict, puis contradiction du verdict' },
    { title: 'Planche', detail: 'ce que la planche doit gagner ou perdre, sans rien écrire' },
    { title: 'Aligner', detail: 'meeshy-conformite-vues sur la planche : audit, ou livraison sur décision' },
  ],
}

// ---------------------------------------------------------------------------
// PARAMÈTRES
// ---------------------------------------------------------------------------
const lireArgs = (brut) => {
  if (brut && typeof brut === 'object') return brut
  if (typeof brut === 'string' && brut.trim().startsWith('{')) {
    try { return JSON.parse(brut) } catch (e) { return {} }
  }
  return {}
}
const A = lireArgs(args)
const REPO = '/home/user/meeshy'
const OUTILLAGE = 21605
const texte = (v, defaut) => (typeof v === 'string' && v ? v : defaut)
const entier = (v, defaut, max) => (Number.isInteger(v) && v > 0 ? Math.min(v, max) : defaut)
const PLANCHE = texte(A.planche, 'docs/product/vues-complexes-vue-finale.md')
const MODE = ['inventaire', 'audit', 'livrer'].includes(A.mode) ? A.mode : 'audit'
const VOTES = entier(A.votes, 2, 3)
const SEULEMENT = Array.isArray(A.seulement) && A.seulement.length ? new Set(A.seulement.map((s) => String(s).toLowerCase())) : null
const SAUTER = new Set((Array.isArray(A.sauter) ? A.sauter : []).map((s) => String(s).toLowerCase()))
const CONSIGNES = texte(A.consignes, '').slice(0, 4000)

const PLATEFORMES = {
  ios: {
    nom: 'iOS',
    racines: 'apps/ios/Meeshy/Features, packages/MeeshySDK/Sources/MeeshyUI',
    indices: 'ScrollView + LazyVStack à plusieurs MeeshySectionHeader, TabView, enum …Tab / …Filter : CaseIterable, HubTabButton, rails de puces (filterChips)',
  },
  web: {
    nom: 'web',
    racines: 'apps/web/src/routes, apps/web/src/components',
    indices: 'écrans à plusieurs <section>, paramètre ?onglet=, rails de filtres (role="tablist" ou toolbar), composants *-rail, *-chips, *-filter',
  },
  android: {
    nom: 'Android',
    racines: 'apps/android/feature, apps/android/sdk-ui/src/main/kotlin/me/meeshy/ui/component/kit',
    indices: 'LazyColumn à plusieurs en-têtes de section, TabRow, HorizontalPager, FilterChip, fichiers …Tab.kt et …Sections.kt',
  },
}
const demandees = (Array.isArray(A.plateformes) ? A.plateformes : ['ios', 'web', 'android']).filter((p) => PLATEFORMES[p])
const CIBLES = demandees.length ? demandees : ['ios', 'web', 'android']

const PRINCIPE = `LE PRINCIPE (planche ${PLANCHE}, issue #${OUTILLAGE}). Une vue complexe, c'est-à-dire une liste qui empile plusieurs sections,
porte SOUS sa barre de recherche un rail de puces à défilement horizontal qui liste ses sections. « Tout » est la première puce et l'état par
défaut : toutes les sections s'affichent, section par section. Toucher une puce n'affiche QUE sa section. Une section vide n'a ni section ni
puce. Le rail ne se pose pas sur une vue de moins de trois sections, ni sur un écran dont les blocs ne sont pas les parties d'une même liste
(une navigation de réglages, un formulaire, une fiche). Lis d'abord les lois de la planche : elles font foi sur ce résumé.`

const LECTURE = `Tu ne modifies RIEN : ni fichier, ni branche, ni issue. Tu lis ${REPO} par recherches ciblées (grep, glob), jamais un fichier
entier au-delà de ce qu'il faut. Chaque fichier que tu cites existe, chaque affirmation sur le code porte fichier:ligne.${CONSIGNES ? `\nConsignes de ce passage : ${CONSIGNES}` : ''}`

// ---------------------------------------------------------------------------
// SCHÉMAS
// ---------------------------------------------------------------------------
const CANDIDATES = {
  type: 'object',
  required: ['vues'],
  properties: {
    vues: {
      type: 'array',
      items: {
        type: 'object',
        required: ['nom', 'fichiers', 'sections', 'aujourdhui'],
        properties: {
          nom: { type: 'string', description: 'le nom que l’écran porte à l’écran, en français' },
          route: { type: 'string', description: 'la route ou la destination qui l’ouvre' },
          fichiers: { type: 'array', items: { type: 'string' }, description: 'chemin:ligne des fichiers qui portent la vue' },
          sections: { type: 'array', items: { type: 'string' }, description: 'les sections empilées, dans l’ordre' },
          aujourdhui: { type: 'string', enum: ['liste-a-sections', 'onglets', 'rail-de-filtres', 'mixte'] },
          recherche: { type: 'boolean', description: 'la vue a une barre de recherche' },
        },
      },
    },
    nonLu: { type: 'array', items: { type: 'string' }, description: 'ce qui n’a pas pu être parcouru' },
  },
}
const RAPPROCHEES = {
  type: 'object',
  required: ['vues'],
  properties: {
    vues: {
      type: 'array',
      items: {
        type: 'object',
        required: ['nom', 'plateformes'],
        properties: {
          nom: { type: 'string' },
          dansLaPlanche: { type: 'boolean' },
          plateformes: {
            type: 'array',
            items: {
              type: 'object',
              required: ['plateforme', 'fichiers', 'sections', 'aujourdhui'],
              properties: {
                plateforme: { type: 'string' },
                fichiers: { type: 'array', items: { type: 'string' } },
                sections: { type: 'array', items: { type: 'string' } },
                aujourdhui: { type: 'string' },
              },
            },
          },
        },
      },
    },
  },
}
const QUALIFICATION = {
  type: 'object',
  required: ['verdict', 'raison'],
  properties: {
    verdict: { type: 'string', enum: ['s-applique', 'ne-s-applique-pas', 'a-trancher'] },
    raison: { type: 'string', description: 'une phrase, avec la loi de la planche qui tranche' },
    puces: { type: 'array', items: { type: 'string' }, description: 'les puces dans l’ordre, « Tout » en tête, si le principe s’applique' },
    sousToutSeulement: { type: 'array', items: { type: 'string' } },
    divergences: { type: 'array', items: { type: 'string' }, description: 'ce qui diffère entre plateformes pour cette vue' },
    question: { type: 'string', description: 'la question à poser au porteur si « a-trancher »' },
  },
}
const CONTRADICTION = {
  type: 'object',
  required: ['refute', 'argument'],
  properties: {
    refute: { type: 'boolean' },
    argument: { type: 'string' },
    preuve: { type: 'string', description: 'fichier:ligne ou loi de la planche' },
  },
}
const MISE_A_JOUR = {
  type: 'object',
  required: ['ajouter', 'retirer', 'questions'],
  properties: {
    ajouter: { type: 'array', items: { type: 'string' }, description: 'vues à ajouter à la planche, avec leurs puces' },
    retirer: { type: 'array', items: { type: 'string' }, description: 'vues de la planche que le code ne porte plus' },
    corriger: { type: 'array', items: { type: 'string' }, description: 'vues de la planche dont les sections ont changé' },
    questions: { type: 'array', items: { type: 'string' } },
  },
}

// ---------------------------------------------------------------------------
// 1. INVENTORIER — une lecture par plateforme, aveugle aux autres
// ---------------------------------------------------------------------------
phase('Inventorier')
const lectures = await parallel(
  CIBLES.map((p) => () =>
    agent(
      `${PRINCIPE}\n\n${LECTURE}\n\nInventorie sur ${PLATEFORMES[p].nom} (${PLATEFORMES[p].racines}) TOUS les écrans qui empilent trois sections
ou plus dans une même liste, ou qui portent déjà des onglets, des filtres ou un rail. Indices à chercher : ${PLATEFORMES[p].indices}.
Ne juge pas si le principe s'applique : relève. Un écran absent de ta liste ne sera jamais aligné, donc préfère un relevé trop large.
Dis dans « nonLu » les répertoires que tu n'as pas parcourus.`,
      { label: `inventaire:${p}`, phase: 'Inventorier', schema: CANDIDATES, effort: 'medium' },
    ).then((r) => (r ? { plateforme: p, ...r } : null)),
  ),
)
const releves = lectures.filter(Boolean)
const manquantes = CIBLES.filter((p) => !releves.some((r) => r.plateforme === p))
if (manquantes.length) log(`Inventaire incomplet : aucune lecture rendue pour ${manquantes.join(', ')}.`)
releves.forEach((r) => (r.nonLu || []).length && log(`${r.plateforme} : non parcouru : ${r.nonLu.join(' ; ')}`))
if (!releves.length) return { mode: MODE, erreur: 'aucun relevé rendu', vues: [] }

// ---------------------------------------------------------------------------
// 2. RAPPROCHER — barrière voulue : une vue se reconnaît en confrontant les trois relevés
// ---------------------------------------------------------------------------
phase('Rapprocher')
const rapprochees = await agent(
  `${LECTURE}\n\nVoici les relevés de ${releves.length} plateformes. Une même vue porte des noms différents d'un client à l'autre
(« PeopleDiscoveryView », « discover », « FriendsTab ») : rapproche-les en UNE ligne par vue, sous le nom affiché à l'écran. Ne supprime
aucune vue : une vue présente sur une seule plateforme reste une ligne. Lis ${REPO}/${PLANCHE} et marque « dansLaPlanche » les vues qu'elle
décrit déjà (si le fichier n'existe pas, aucune ne l'est).\n\n${JSON.stringify(releves)}`,
  { label: 'rapprochement', phase: 'Rapprocher', schema: RAPPROCHEES },
)
const toutes = (rapprochees && rapprochees.vues) || []
const retenues = toutes.filter((v) => {
  const cle = v.nom.toLowerCase()
  return !SAUTER.has(cle) && (!SEULEMENT || SEULEMENT.has(cle))
})
if (retenues.length < toutes.length) log(`${toutes.length - retenues.length} vue(s) écartée(s) par « seulement » ou « sauter ».`)
log(`${retenues.length} vue(s) à qualifier, ${VOTES} contradicteur(s) chacune.`)

// ---------------------------------------------------------------------------
// 3. QUALIFIER — proposer, puis contredire sous des angles distincts
// ---------------------------------------------------------------------------
const ANGLES = [
  "l'usage : ces sections sont-elles vraiment les parties d'une même liste qu'on voudrait isoler, ou des blocs de nature différente ?",
  "le code : les sections existent-elles telles qu'annoncées (fichier:ligne), sur chaque plateforme citée ?",
  "la planche : une loi (« quand ne pas poser de rail ») ou une directive porteur du dépôt (CLAUDE.md, decisions.md de la plateforme) l'interdit-elle ?",
]
const qualifiees = await pipeline(
  retenues,
  (vue) =>
    agent(
      `${PRINCIPE}\n\n${LECTURE}\n\nQualifie cette vue. Vérifie ses sections dans le code avant de conclure. Si le principe s'applique,
donne ses puces dans l'ordre des sections, « Tout » en tête, et ce qui ne paraît que sous « Tout ». Si la réponse suppose un choix de
produit, rends « a-trancher » et la question, sans trancher.\n\n${JSON.stringify(vue)}`,
      { label: `qualifier:${vue.nom}`, phase: 'Qualifier', schema: QUALIFICATION },
    ),
  (proposition, vue) => {
    if (!proposition) return null
    if (proposition.verdict !== 's-applique') return { vue, ...proposition, contredit: false, objections: [] }
    return parallel(
      ANGLES.slice(0, VOTES).map((angle, i) => () =>
        agent(
          `${PRINCIPE}\n\n${LECTURE}\n\nUn agent conclut que le rail de sections S'APPLIQUE à la vue ci-dessous. Cherche à le RÉFUTER sous
cet angle : ${angle}\nDans le doute, « refute » vaut true.\n\nVue : ${JSON.stringify(vue)}\nProposition : ${JSON.stringify(proposition)}`,
          { label: `contredire:${vue.nom}:${i + 1}`, phase: 'Qualifier', schema: CONTRADICTION },
        ),
      ),
    ).then((avis) => {
      const rendus = avis.filter(Boolean)
      const objections = rendus.filter((a) => a.refute)
      const contredit = rendus.length === 0 || objections.length * 2 >= rendus.length
      return {
        vue,
        ...proposition,
        verdict: contredit ? 'a-trancher' : proposition.verdict,
        question: contredit ? objections.map((o) => o.argument).join(' / ') || 'aucun contradicteur rendu' : proposition.question,
        contredit,
        objections,
      }
    })
  },
)
const verdicts = qualifiees.filter(Boolean)
if (verdicts.length < retenues.length) log(`${retenues.length - verdicts.length} vue(s) sans verdict (agent perdu) : à rejouer.`)
const par = (v) => verdicts.filter((q) => q.verdict === v)
log(`Verdicts : ${par('s-applique').length} s'applique, ${par('ne-s-applique-pas').length} ne s'applique pas, ${par('a-trancher').length} à trancher.`)

// ---------------------------------------------------------------------------
// 4. PLANCHE — ce qu'elle doit gagner ou perdre ; la session écrit, pas le workflow
// ---------------------------------------------------------------------------
phase('Planche')
const miseAJour = await agent(
  `${LECTURE}\n\nCompare ${REPO}/${PLANCHE} à ces verdicts. Dis quelles vues la planche doit AJOUTER (verdict « s-applique », absentes),
RETIRER (décrites, mais que le code ne porte plus) ou CORRIGER (sections changées), et liste les questions à poser au porteur (verdicts
« a-trancher »). N'écris pas la planche : la session qui a lancé le workflow le fera, après validation.\n\n${JSON.stringify(
    verdicts.map((q) => ({ nom: q.vue.nom, dansLaPlanche: q.vue.dansLaPlanche, verdict: q.verdict, puces: q.puces, question: q.question })),
  )}`,
  { label: 'planche', phase: 'Planche', schema: MISE_A_JOUR },
)

const bilan = {
  mode: MODE,
  planche: PLANCHE,
  plateformes: CIBLES,
  vues: verdicts.map((q) => ({
    nom: q.vue.nom,
    verdict: q.verdict,
    raison: q.raison,
    puces: q.puces || [],
    sousToutSeulement: q.sousToutSeulement || [],
    divergences: q.divergences || [],
    question: q.question || '',
    fichiers: q.vue.plateformes,
  })),
  planche_a_mettre_a_jour: miseAJour,
  inventaire_incomplet: manquantes,
}
if (MODE === 'inventaire') return bilan

// ---------------------------------------------------------------------------
// 5. ALIGNER — la planche fait foi : l'audit et la livraison sont ceux de meeshy-conformite-vues
// ---------------------------------------------------------------------------
phase('Aligner')
const aAjouter = (miseAJour && miseAJour.ajouter) || []
if (MODE === 'livrer' && aAjouter.length) {
  log(`Livraison refusée : ${aAjouter.length} vue(s) qualifiée(s) manquent à la planche. Mets la planche à jour, fais-la valider, relance.`)
  return { ...bilan, alignement: null, refus: 'planche en retard sur l’inventaire' }
}
const alignement = await workflow('meeshy-conformite-vues', {
  planche: PLANCHE,
  mode: MODE,
  plateformes: CIBLES,
  grain: A.grain,
  seulement: A.seulementLots,
  sauter: A.sauterLots,
  chantier: Number.isInteger(A.chantier) ? A.chantier : OUTILLAGE,
  milestone: Number.isInteger(A.milestone) ? A.milestone : 306,
  attribution: A.attribution,
  enTetePr: A.enTetePr,
  date: A.date,
  run: A.run,
  base: A.base,
  devPar: A.devPar,
  maxFix: A.maxFix,
  consignes: `${PRINCIPE}\nRéemploie le composant de rail que la planche nomme pour chaque plateforme : aucun rail neuf.${CONSIGNES ? `\n${CONSIGNES}` : ''}`.slice(0, 4000),
})
return { ...bilan, alignement }
