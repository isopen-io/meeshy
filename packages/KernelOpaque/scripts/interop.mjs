#!/usr/bin/env node
/**
 * Interopérabilité fil à fil : le CLIENT natif (opaque-ke via ce crate) contre
 * le SERVEUR de la passerelle (`@serenity-kit/opaque`, la dépendance réelle de
 * services/gateway), et le client JS de la passerelle contre lui-même en témoin.
 *
 *   cargo build --release --manifest-path packages/KernelOpaque/rust/Cargo.toml
 *   node packages/KernelOpaque/scripts/interop.mjs
 *
 * Prouve : même code ⇒ même export_key des deux côtés de l'enregistrement et de
 * la connexion ; mauvais code ⇒ aucun résultat côté client ; preuve finale
 * acceptée par le serveur de la passerelle avec l'identité `meeshy-kernel`.
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import readline from 'node:readline';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const require = createRequire(path.join(root, 'services/gateway/package.json'));
const opaque = require('@serenity-kit/opaque');
const bin = path.join(here, '../rust/target/release/kernel-opaque-interop');

const child = spawn(bin, [], { stdio: ['pipe', 'pipe', 'inherit'] });
const lines = readline.createInterface({ input: child.stdout });
const pending = [];
lines.on('line', (l) => pending.shift()(JSON.parse(l)));
const call = (op, args) => new Promise((resolve) => { pending.push(resolve); child.stdin.write(JSON.stringify({ op, ...args }) + '\n'); });

const identifiers = { server: 'meeshy-kernel' };
let failures = 0;
const check = (label, ok) => { console.log(`${ok ? '✓' : '✗'} ${label}`); if (!ok) failures++; };

await opaque.ready;
const serverSetup = opaque.server.createSetup();
const credentialId = 'kernel:vault:1:VAULT';

// 1. Enregistrement par le client natif, serveur de la passerelle.
const reg = await call('startRegistration', { password: '483920' });
const { registrationResponse } = opaque.server.createRegistrationResponse({ serverSetup, userIdentifier: credentialId, registrationRequest: reg.registrationRequest });
const fin = await call('finishRegistration', { password: '483920', clientRegistrationState: reg.clientRegistrationState, registrationResponse });

// 2. Connexion native avec le bon code.
const login = await call('startLogin', { password: '483920' });
const started = opaque.server.startLogin({ serverSetup, registrationRecord: fin.registrationRecord, startLoginRequest: login.startLoginRequest, userIdentifier: credentialId, identifiers });
const done = await call('finishLogin', { password: '483920', clientLoginState: login.clientLoginState, loginResponse: started.loginResponse });
check('le bon code ouvre (client natif)', done !== null);
check('export_key identique à l’enregistrement', done?.exportKey === fin.exportKey);
let serverOk = false;
try {
  const { sessionKey } = opaque.server.finishLogin({ serverLoginState: started.serverLoginState, finishLoginRequest: done.finishLoginRequest, identifiers });
  serverOk = sessionKey === done.sessionKey;
} catch { serverOk = false; }
check('le serveur de la passerelle accepte la preuve et partage la clé de session', serverOk);

// 3. Mauvais code.
const bad = await call('startLogin', { password: '483921' });
const badStarted = opaque.server.startLogin({ serverSetup, registrationRecord: fin.registrationRecord, startLoginRequest: bad.startLoginRequest, userIdentifier: credentialId, identifiers });
const badDone = await call('finishLogin', { password: '483921', clientLoginState: bad.clientLoginState, loginResponse: badStarted.loginResponse });
check('un mauvais code ne donne rien côté client', badDone === null);

// 4. Croisé : enregistré par le client JS (web), ouvert par le client natif (iOS).
const jsReg = opaque.client.startRegistration({ password: 'alpha-Kernel-9' });
const jsResp = opaque.server.createRegistrationResponse({ serverSetup, userIdentifier: credentialId, registrationRequest: jsReg.registrationRequest });
const jsFin = opaque.client.finishRegistration({ password: 'alpha-Kernel-9', clientRegistrationState: jsReg.clientRegistrationState, registrationResponse: jsResp.registrationResponse, identifiers, keyStretching: 'memory-constrained' });
const nat = await call('startLogin', { password: 'alpha-Kernel-9' });
const natStarted = opaque.server.startLogin({ serverSetup, registrationRecord: jsFin.registrationRecord, startLoginRequest: nat.startLoginRequest, userIdentifier: credentialId, identifiers });
const natDone = await call('finishLogin', { password: 'alpha-Kernel-9', clientLoginState: nat.clientLoginState, loginResponse: natStarted.loginResponse });
check('un coffre créé sur le web s’ouvre sur iOS avec la même export_key', natDone?.exportKey === jsFin.exportKey);

child.stdin.end();
process.exit(failures === 0 ? 0 : 1);
