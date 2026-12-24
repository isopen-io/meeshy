// LA RECETTE : l'application du lot, au simulateur ou au navigateur, face au staging (#26358).
//
// Le pilote compile, démarre et connecte ; le modèle conduit l'écran depuis le bac. Le mot de
// passe du compte vit dans le trousseau et ne passe jamais par le modèle.

import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { lisRecette } from './regles.mjs';
import { ARBRE, arrete, dis, dossierDe, exige, git, ICI, lance, MAISON, NATIF, octetsDuBac, ouvre, panne, porte, poseNatif, PRINCIPAL } from './poste.mjs';

export const SERVEURS = { staging: 'https://gate.staging.meeshy.me', production: 'https://gate.meeshy.me' };
const COMPTE = 'swe_recette';
// Un simulateur par serveur : une session du staging ne s'ouvre jamais face à la production.
export const SIMULATEURS = { staging: 'Meeshy-SWE', production: 'Meeshy-SWE-Production' };
const DERIVE = join(homedir(), 'MeeshyAuto/derive');
const APP = 'me.meeshy.app';
const PORTS = { ios: 8130, web: 8140 };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

const motDePasse = () => exige('security', ['find-generic-password', '-a', COMPTE, '-s', 'meeshy-swe-staging', '-w']);
export const udid = (serveur = 'staging') => {
  const nom = SIMULATEURS[serveur];
  const { devices } = JSON.parse(exige('xcrun', ['simctl', 'list', '-j', 'devices', 'available']));
  return Object.values(devices).flat().find((d) => d.name === nom)?.udid ?? panne(`le simulateur ${nom} manque : relance l’installation`);
};
const ecran = (port, ...mots) => lance(process.execPath, [join(ICI, 'outils/ecran.mjs'), String(port), ...mots], { delai: 150_000 });
const attends = async (condition, secondes, quoi, vivant = () => true) => {
  for (let i = 0; i < secondes / 2 && vivant(); i += 1) { if (await condition()) return; await pause(2000); }
  panne(quoi);
};
// L'outil est debout et l'écran ne vient pas : c'est l'application du lot, pas le Mac.
const attendsApp = async (condition, secondes, quoi) => { try { await attends(condition, secondes, quoi); } catch { arrete(quoi); } };
const montre = (port, ...textes) => textes.some((t) => ecran(port, 'lire').texte.includes(t));

export const compileIOS = async (numero, racine) => {
  const trace = join(dossierDe(numero), 'compilation-ios.log');
  const r = await porte([
    'xcodebuild build-for-testing -quiet', `-project '${racine}/apps/ios/Meeshy.xcodeproj' -scheme MeeshyDeviceMetrics`,
    `-destination 'platform=iOS Simulator,id=${udid()}' -derivedDataPath '${DERIVE}'`, '-skipMacroValidation -skipPackagePluginValidation',
  ].join(' '), { hote: true, trace });
  if (r.code !== 0) arrete(`l’application ne compile pas pour le simulateur : ${r.sortie.split('\n').filter((l) => /error:/.test(l)).slice(0, 8).join('\n') || r.sortie.slice(-800)}`);
};

const connecteIOS = async (port) => {
  const SESSION = ['header.friends', 'onboarding.skipAll'];
  await attendsApp(() => montre(port, 'welcome.signIn', 'auth.login.identifier', ...SESSION), 60, 'l’application n’affiche ni accueil, ni connexion, ni session');
  if (montre(port, ...SESSION)) {
    if (montre(port, 'onboarding.skipAll')) ecran(port, 'toucher', 'onboarding.skipAll');
    return;
  }
  if (montre(port, 'welcome.signIn')) ecran(port, 'toucher', 'welcome.signIn');
  await attendsApp(() => montre(port, 'auth.login.identifier'), 30, 'l’écran de connexion ne s’ouvre pas');
  ecran(port, 'toucher', 'auth.login.identifier'); ecran(port, 'ecrire', COMPTE);
  // Le secret ne se tape que dans un champ masqué, trouvé à l'écran.
  const masque = ecran(port, 'lire').texte.match(/^SecureTextField \((\d+),(\d+)\)/m) ?? arrete('le champ du mot de passe est introuvable');
  ecran(port, 'xy', masque[1], masque[2]); await pause(800); ecran(port, 'ecrire', motDePasse());
  ecran(port, 'toucher', 'auth.login.submit');
  await attendsApp(() => !montre(port, 'auth.login.submit'), 60, 'la connexion au staging n’aboutit pas');
  // « Enregistrer le mot de passe ? » appartient au système : l'arbre de l'app ne le montre pas.
  await pause(4000); ecran(port, 'xy', '127', '547'); await pause(1500);
  if (montre(port, 'onboarding.skipAll')) ecran(port, 'toucher', 'onboarding.skipAll');
};

export const ouvreIOS = async ({ numero, serveur = 'staging', racine = NATIF }) => {
  const id = udid(serveur);
  if (serveur === 'production') { lance('xcrun', ['simctl', 'shutdown', id]); exige('xcrun', ['simctl', 'erase', id]); }
  lance('xcrun', ['simctl', 'boot', id]);
  exige('xcrun', ['simctl', 'bootstatus', id, '-b']);
  exige('xcrun', ['simctl', 'spawn', id, 'defaults', 'write', APP, 'meeshy_selected_environment', new URL(SERVEURS[serveur]).host]);
  const resultat = join(DERIVE, `recette-${numero}.xcresult`);
  lance('rm', ['-rf', resultat]);
  const runner = ouvre('xcodebuild', ['test-without-building', '-project', join(racine, 'apps/ios/Meeshy.xcodeproj'), '-scheme', 'MeeshyDeviceMetrics',
    '-destination', `platform=iOS Simulator,id=${id}`, '-derivedDataPath', DERIVE, '-resultBundlePath', resultat, '-only-testing:MeeshyUIDeviceTests/DeviceRemoteTests/test_serve'],
  { hote: true, trace: join(dossierDe(numero), 'telecommande.log'), env: { TEST_RUNNER_IPHONE_REMOTE_PORT: String(PORTS.ios), TEST_RUNNER_IPHONE_REMOTE_LIVE_NETWORK: '1', TEST_RUNNER_IPHONE_REMOTE_LAUNCH_ARGUMENTS: '-AppleLanguages (fr) -AppleLocale fr_FR' } });
  const ferme = async () => {
    ecran(PORTS.ios, 'attendre', '0');
    runner.arrete();
    await pause(2000);
    lance('xcrun', ['simctl', 'shutdown', id]);
    lance('rm', ['-rf', resultat]);
  };
  try {
    await attends(() => ecran(PORTS.ios, 'attendre', '0').code === 0, 240, 'la télécommande du simulateur ne démarre pas', runner.vivant);
    if (serveur === 'staging') await connecteIOS(PORTS.ios);
    return { port: PORTS.ios, capture: (f) => lance('xcrun', ['simctl', 'io', id, 'screenshot', f]), ferme };
  } catch (e) {
    // Un écran inattendu se comprend en le voyant.
    lance('xcrun', ['simctl', 'io', id, 'screenshot', join(dossierDe(numero), 'ios-echec.png')]);
    writeFileSync(join(dossierDe(numero), 'ios-echec.txt'), ecran(PORTS.ios, 'lire').texte);
    await ferme();
    throw e;
  }
};

export const ouvreWeb = async ({ numero, serveur = 'staging' }) => {
  const nav = ouvre('node', [join(MAISON, 'outils/navigateur.mjs'), ARBRE, String(PORTS.web), SERVEURS[serveur], join(MAISON, `navigateur-${serveur}`)], { trace: join(dossierDe(numero), 'navigateur.log') });
  const ferme = async () => nav.arrete();
  try {
    await attends(() => ecran(PORTS.web, 'attendre', '0').code === 0, 180, 'le navigateur de recette ne démarre pas', nav.vivant);
    if (serveur === 'staging') {
      ecran(PORTS.web, 'ouvrir', '/me');
      await attendsApp(() => montre(PORTS.web, 'login-username', `@${COMPTE}`), 60, 'le web n’affiche ni connexion, ni profil');
      if (montre(PORTS.web, 'login-username')) {
        ecran(PORTS.web, 'toucher', 'login-username'); ecran(PORTS.web, 'ecrire', COMPTE);
        ecran(PORTS.web, 'toucher', 'login-password'); ecran(PORTS.web, 'ecrire', motDePasse());
        ecran(PORTS.web, 'touche', 'Enter');
        await attendsApp(() => !montre(PORTS.web, 'login-password'), 60, 'la connexion web au staging n’aboutit pas');
        ecran(PORTS.web, 'toucher', 'Passer tout');
      }
      // Le web de développement sait aussi afficher des données factices : une recette n'y prouverait rien.
      ecran(PORTS.web, 'ouvrir', '/me');
      await attendsApp(() => montre(PORTS.web, `@${COMPTE}`), 40, 'le web n’affiche pas le compte de recette : il ne lit pas le staging');
      ecran(PORTS.web, 'ouvrir', '/chats');
    }
    return { port: PORTS.web, capture: (f) => {
      if (ecran(PORTS.web, 'shot', join(ARBRE, '.swe/ecran.png')).code !== 0) return;
      const image = octetsDuBac('ecran.png');
      if (image) writeFileSync(f, image);
    }, ferme };
  } catch (e) { await ferme(); throw e; }
};

const ECRANS = [
  ['ios', /^(apps\/ios\/Meeshy|packages\/MeeshySDK\/Sources)\/.*\.(swift|xcstrings)$/, 'iOS (simulateur)'],
  ['web', /^(apps\/web\/(src|public)|packages\/design-tokens)\/.*\.(tsx?|css|json)$/, 'le web (navigateur mobile)'],
];

const debout = async (serveur) => {
  const sante = await fetch(`${SERVEURS[serveur]}/health`, { signal: AbortSignal.timeout(15_000) }).then((r) => r.status, (e) => e.message);
  if (sante !== 200) panne(`${SERVEURS[serveur]} ne répond pas : ${sante}`);
  dis(`${serveur} : serveur debout`);
};

export const recette = async (lot, chemins, demande) => {
  const numero = lot.issue.number;
  const visibles = chemins.filter((c) => !/\.test\.tsx?$/.test(c));
  const cibles = ECRANS.filter(([, r]) => visibles.some((c) => r.test(c)));
  const android = visibles.some((c) => /^apps\/android\/.*\/src\/main\//.test(c));
  if (cibles.length === 0 && !android) return { vu: 'sans objet', constats: [], echecs: [] };
  const constats = android ? [{ critere: 'écran Android', etat: 'non vérifiable', vu: 'pas encore de recette Android sur ce poste' }] : [];
  if (cibles.length > 0) await debout('staging');
  for (const [nom, , plateforme] of cibles) {
    dis(`recette sur ${plateforme}`);
    if (nom === 'ios') { poseNatif(git('rev-parse', 'HEAD')); await compileIOS(numero, NATIF); }
    const session = await (nom === 'ios' ? ouvreIOS : ouvreWeb)({ numero });
    try {
      session.capture(join(dossierDe(numero), `${nom}-avant.png`));
      const sortie = await demande(lot, 'recette', '', true, { __ECRAN__: `node ${join(MAISON, 'outils/ecran.mjs')} ${session.port}`, __PLATEFORME__: plateforme });
      session.capture(join(dossierDe(numero), `${nom}-apres.png`));
      constats.push(...lisRecette(sortie));
    } finally { await session.ferme(); }
  }
  writeFileSync(join(dossierDe(numero), 'recette.json'), JSON.stringify(constats, null, 2));
  const etats = new Set(constats.map((c) => c.etat));
  return { vu: etats.size === 1 && etats.has('prouvé') ? 'oui' : 'non', constats, echecs: constats.filter((c) => c.etat === 'faux') };
};

// Le compte naît sur le staging à l'installation ; son mot de passe n'existe que dans le trousseau.
export const compte = async () => {
  const api = async (route, corps) => {
    const r = await fetch(`${SERVEURS.staging}/api/v1/auth/${route}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corps), signal: AbortSignal.timeout(20_000) });
    return { code: r.status, corps: await r.json().catch(() => ({})) };
  };
  if (lance('security', ['find-generic-password', '-a', COMPTE, '-s', 'meeshy-swe-staging']).code === 0) return dis(`compte ${COMPTE} : au trousseau`);
  const password = `Aa1${randomBytes(12).toString('hex')}`;
  const r = await api('register', { username: COMPTE, email: `${COMPTE}@meeshy.test`, password, displayName: 'Recette SWE', systemLanguage: 'fr' });
  if (!r.corps.success) arrete(r.code === 409 ? `le compte ${COMPTE} existe déjà sur le staging, mais son mot de passe n’est pas dans ce trousseau : copie l’élément « meeshy-swe-staging » depuis l’autre Mac` : `inscription refusée (${r.code}) : ${r.corps.error ?? ''}`);
  exige('security', ['add-generic-password', '-a', COMPTE, '-s', 'meeshy-swe-staging', '-w', password]);
  return dis(`compte ${COMPTE} créé sur le staging`);
};

// La fumée : l'application de dev s'ouvre face à un serveur. En production elle s'arrête à
// l'écran d'accueil : aucun compte, aucune écriture.
export const fumee = async (serveur) => {
  if (!Object.hasOwn(SERVEURS, serveur)) arrete(`serveur : ${Object.keys(SERVEURS).join(' ou ')}`);
  await debout(serveur);
  exige('git', ['-C', PRINCIPAL, 'fetch', '-q', 'origin', 'dev']);
  poseNatif(exige('git', ['-C', PRINCIPAL, 'rev-parse', 'origin/dev']));
  mkdirSync(dossierDe(0), { recursive: true });
  await compileIOS(0, NATIF);
  const session = await ouvreIOS({ numero: 0, serveur });
  try {
    const f = join(dossierDe(0), `fumee-${serveur}.png`);
    await attends(() => montre(session.port, 'welcome.signIn', 'auth.login', 'header.friends'), 60, 'l’application n’affiche pas son premier écran');
    session.capture(f);
    console.log(ecran(session.port, 'lire').texte.slice(0, 1500));
    if (serveur === 'production' && montre(session.port, 'header.friends')) arrete('une session est ouverte face à la production : elle ne devrait jamais l’être');
    dis(`capture : ${f}`);
  } finally { await session.ferme(); }
};
