#!/usr/bin/env node
// Appel de bout en bout FORCÉ EN RELAIS contre un coturn (#19249, #12235).
//
// Deux RTCPeerConnection d'un vrai Chrome, `iceTransportPolicy: 'relay'`, une
// piste audio comme dans un appel : si le relais ne délivre pas, rien ne
// s'établit. La paire élue est LUE par `getStats` des deux côtés, et le verdict
// est le code de sortie : 0 relais exercé · 1 appel établi sans relais ou non
// établi · 2 lecture impossible (Chrome, identifiants, argument).
//
//   TURN_PROBE_USERNAME=… TURN_PROBE_CREDENTIAL=… \
//     node infrastructure/scripts/turn-relay-call-probe.mjs turn.staging.meeshy.me 3480 udp
//   TURN_SECRET=<64 hex> node … turn.staging.meeshy.me 443 tls   # mint local, jamais affiché
//
// Les identifiants passent par l'environnement, jamais en argument, et ne sont
// jamais imprimés. CHROME_BIN désigne le navigateur ; TURN_PROBE_BUDGET_MS fixe
// la cible de connexion (2000 par défaut) : la mesure est dite, pas jugée seule.

import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { iceServersFor, judge, mintCredential } from './turn-relay-call/pair.mjs';

const USAGE = 'usage: TURN_PROBE_USERNAME=… TURN_PROBE_CREDENTIAL=… (ou TURN_SECRET=…) turn-relay-call-probe.mjs <hote> <port> udp|tcp|tls';
const DEADLINE_MS = 20_000;

const PAGE = (config) => `(async () => {
  const config = ${JSON.stringify(config)};
  const started = performance.now();
  const rtc = { iceServers: config.iceServers, iceTransportPolicy: 'relay' };
  const a = new RTCPeerConnection(rtc), b = new RTCPeerConnection(rtc);
  a.onicecandidate = (e) => e.candidate && b.addIceCandidate(e.candidate);
  b.onicecandidate = (e) => e.candidate && a.addIceCandidate(e.candidate);
  const ctx = new AudioContext(), osc = ctx.createOscillator(), dest = ctx.createMediaStreamDestination();
  osc.connect(dest); osc.start();
  dest.stream.getTracks().forEach((t) => a.addTrack(t, dest.stream));
  a.addTransceiver('audio', { direction: 'recvonly' });
  const connected = (pc) => new Promise((resolve) => {
    const check = () => ['connected', 'completed'].includes(pc.iceConnectionState) && resolve(true);
    pc.addEventListener('iceconnectionstatechange', () => (pc.iceConnectionState === 'failed' ? resolve(false) : check()));
    check();
  });
  const both = Promise.all([connected(a), connected(b)]);
  await a.setLocalDescription(await a.createOffer());
  await b.setRemoteDescription(a.localDescription);
  await b.setLocalDescription(await b.createAnswer());
  await a.setRemoteDescription(b.localDescription);
  const timeout = new Promise((resolve) => setTimeout(() => resolve('timeout'), config.deadlineMs));
  const outcome = await Promise.race([both, timeout]);
  const connectMs = Math.round(performance.now() - started);
  const dump = async (pc) => { const out = []; (await pc.getStats()).forEach((v) => out.push(v)); return out; };
  return { outcome: outcome === 'timeout' ? 'timeout' : outcome.every(Boolean) ? 'connected' : 'failed', connectMs, a: await dump(a), b: await dump(b) };
})()`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForPort(profile) {
  for (let i = 0; i < 100; i += 1) {
    try { return readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n'); } catch { await sleep(100); }
  }
  throw new Error('Chrome n a pas ouvert son port de pilotage');
}

class Cdp {
  constructor(url) { this.ws = new WebSocket(url); this.next = 1; this.pending = new Map(); this.opened = new Promise((resolve, reject) => { this.ws.onopen = resolve; this.ws.onerror = reject; }); this.ws.onmessage = ({ data }) => { const m = JSON.parse(data); const p = this.pending.get(m.id); if (p) { this.pending.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); } }; }
  call(method, params = {}, sessionId) { const id = this.next++; this.ws.send(JSON.stringify({ id, method, params, sessionId })); return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject })); }
}

export async function runCall({ iceServers, chromeBin, deadlineMs = DEADLINE_MS }) {
  const profile = mkdtempSync(path.join(tmpdir(), 'turn-relay-probe-'));
  const chrome = spawn(chromeBin, ['--headless=new', '--no-sandbox', '--disable-gpu', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--autoplay-policy=no-user-gesture-required', 'about:blank'], { stdio: 'ignore' });
  try {
    const [port, endpoint] = await waitForPort(profile);
    const cdp = new Cdp(`ws://127.0.0.1:${port}${endpoint}`);
    await cdp.opened;
    const { targetId } = await cdp.call('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.call('Target.attachToTarget', { targetId, flatten: true });
    const { result, exceptionDetails } = await cdp.call('Runtime.evaluate', { expression: PAGE({ iceServers, deadlineMs }), awaitPromise: true, returnByValue: true }, sessionId);
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  } finally {
    chrome.kill('SIGKILL');
    rmSync(profile, { recursive: true, force: true });
  }
}

export async function main(argv, env, out = console) {
  const [host, portText, protocol] = argv;
  if (!host || !portText || !protocol) { out.error(USAGE); return 2; }
  let auth = { username: env.TURN_PROBE_USERNAME, credential: env.TURN_PROBE_CREDENTIAL };
  try {
    if (!auth.username || !auth.credential) auth = mintCredential({ secret: env.TURN_SECRET, userId: '000000000000000000000000', ttlSeconds: 600, nowMs: Date.now() });
    const iceServers = iceServersFor({ host, port: Number(portText), protocol, ...auth });
    const run = await runCall({ iceServers, chromeBin: env.CHROME_BIN ?? 'google-chrome' });
    const budgetMs = Number(env.TURN_PROBE_BUDGET_MS ?? 2000);
    const sides = { a: judge(run.a, { relayProtocol: protocol === 'tls' ? 'tls' : protocol }), b: judge(run.b) };
    const ok = run.outcome === 'connected' && sides.a.ok && sides.b.ok;
    out.log(JSON.stringify({ ok, outcome: run.outcome, connectMs: run.connectMs, withinBudget: run.connectMs <= budgetMs, budgetMs, a: sides.a.pair, b: sides.b.pair, reason: ok ? sides.a.reason : (run.outcome !== 'connected' ? `appel ${run.outcome}` : sides.a.ok ? sides.b.reason : sides.a.reason) }));
    return ok ? 0 : 1;
  } catch (error) {
    out.error(`lecture impossible : ${error.message}`);
    return 2;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) process.exit(await main(process.argv.slice(2), process.env));
