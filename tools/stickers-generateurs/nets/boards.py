import json, html, sys
C = json.load(open('/home/user/stk-canvas/net/out/catalog.json'))
URL = {'temps': '07006ae017ac62bcac531cb1e77cb691', 'trajet': 'aadc8cb13b83fcda761f8f2bdf12d93f', 'ciel': '5cfdd1573343430bc82a6958408947b4', 'appareil': '52f037b14fc5e2a4dc600a3fe0abec72', 'corps': '2c363ed69ee4191744e80c2eae58ef3b', 'media': 'e488cd28c8a793e087ff2f1315787eb0', 'lien': '5a456e5a5b956df4cca3d894796ad786', 'quotidien': '3018ff40d131c7a776d1cedc5a90c5ea', 'evenement': 'd988f90ca1f4463c30d2705ed1491bec', 'jeu': '04e3e936c1fe780fa5bd6cbd5c23dcfd', 'scene': '801cce0ab42aef7f57fce7bad2a72df2'}
OUT = '/home/user/stk-canvas/project/'
FONTS = '<link href="https://fonts.googleapis.com/css2?family=Baloo+2:wght@700;800&amp;family=Nunito:wght@400;600;700;800&amp;display=swap" rel="stylesheet">'
BASE = 'body{margin:0}\na{color:#0f766e}a:hover{color:#115e59}\n'
PLAIN = 'class Component extends DCLogic {\nrenderVals() {\nreturn {};\n}\n}'
MOODS = {'joie': 'Joie', 'amour': 'In love', 'rage': 'Rage', 'tristesse': 'Tristesse', 'coeur-brise': 'Cœur brisé', 'morose': 'Morose', 'fatigue': 'Fatigue', 'faim': 'Faim', 'surprise': 'Surprise', 'peur': 'Stress', 'fete': 'Fête', 'cool': 'Cool'}
def sheet_css(names): return ''.join('.sh-%s{background-image:url(/_blob/%s);background-repeat:no-repeat}' % (n, URL[n]) for n in names)
def doc(title, helmet, body, script, w, h):
    return f'''<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<title>{html.escape(title)}</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
{helmet}
</helmet>
{body}
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{{"$preview":{{"width":{w},"height":{h}}}}}'>
{script}
</script>
</body>
</html>
'''
e = html.escape
H = {}
H1 = "margin: 0; font-family: 'Baloo 2', sans-serif; font-weight: 800; font-size: 52px; line-height: 56px; height: 56px; white-space: nowrap"
LEAD = 'margin: 0; font-size: 19px; line-height: 28px; height: 56px; max-width: 1200px; color: #3d3a66'
LAB = 'font-size: 12px; font-weight: 800; letter-spacing: .06em; text-transform: uppercase; color: #5b5880; line-height: 16px'
CARD = 'display: flex; flex-direction: column; gap: 10px; padding: 14px 16px; background: #ffffff; border: 1px solid #e4e0f5; border-radius: 18px'

# ------------------------------------------------------------------ catalogues : une ligne par type, six habillages
TS = 180
GROUPS = [('NetsTemps.dc.html', 'Instants nets : temps, trajets, lieux', ['temps', 'trajet']), ('NetsVie.dc.html', 'Instants nets : ciel, téléphone, corps, écrans', ['ciel', 'appareil', 'corps', 'media']), ('NetsNous.dc.html', 'Instants nets : entre nous, quotidien, événements, jeu', ['lien', 'quotidien', 'evenement', 'jeu'])]
FAM = dict(C['fams'])
def cat(fname, title, fams):
    parts = []; h = 48
    nt = sum(1 for t in C['types'] if t['fam'] in fams)
    parts.append(f'<div style="display: flex; flex-direction: column; gap: 14px; height: 98px"><h1 style="{H1}">{e(title)}</h1><p style="{LEAD}; height: 28px">{nt} types, {nt * 6} stickers. À gauche, ce que le sticker veut dire : sa donnée, son humeur et les mots qui le font sortir. À droite, ses six habillages.</p></div>'); h += 98
    for fam in fams:
        types = [t for t in C['types'] if t['fam'] == fam]
        rows = []
        for t in types:
            kws = ', '.join(t['kw'][:4])
            info = f'<div style="width: 200px; height: {TS}px; box-sizing: border-box; padding: 16px 16px 0 0; display: flex; flex-direction: column; gap: 6px; overflow: hidden"><span style="font-family: \'Baloo 2\', sans-serif; font-weight: 800; font-size: 21px; line-height: 24px">{e(t["title"])}</span><span style="font-size: 13px; line-height: 17px; color: #4b4870">Donnée : {e(t["src"])}</span><span style="align-self: flex-start; padding: 2px 10px; border-radius: 999px; background: #ccfbf1; color: #0f766e; font-size: 12px; font-weight: 800; line-height: 18px; white-space: nowrap">Humeur : {e(MOODS[t["mood"]].lower())}</span><span style="font-size: 13px; line-height: 17px; color: #3d3a66">{e(kws)}</span></div>'
            strip = f'<div class="sh-{fam}" role="img" aria-label="{e(t["title"])} : six habillages" style="width: {6 * TS}px; height: {TS}px; background-size: {6 * TS}px auto; background-position: 0 -{t["row"] * TS}px"></div>'
            rows.append(f'<div style="display: flex; height: {TS}px; border-top: 1px solid #e4e0f5">{info}{strip}</div>')
        sec = f'<div style="display: flex; flex-direction: column; gap: 8px"><div style="display: flex; align-items: baseline; gap: 14px; height: 40px"><h2 style="margin: 0; font-family: \'Baloo 2\', sans-serif; font-weight: 800; font-size: 30px; line-height: 40px; white-space: nowrap">{e(FAM[fam])}</h2><span style="font-size: 15px; font-weight: 800; color: #0f766e; white-space: nowrap">{len(types)} types, {len(types) * 6} stickers</span></div><div style="display: flex; flex-direction: column">{"".join(rows)}</div></div>'
        parts.append(sec); h += 28 + 40 + 8 + TS * len(types)
    h += 56
    body = f'<div style="width: 1360px; height: {h}px; box-sizing: border-box; padding: 48px 40px 56px; background: #f7f5ff; font-family: Nunito, sans-serif; color: #1c1941; display: flex; flex-direction: column; gap: 28px; overflow: hidden">' + '\n'.join(parts) + '</div>'
    open(OUT + fname, 'w').write(doc(title, FONTS + '\n<style>\n' + BASE + sheet_css(fams) + '\n</style>', body, PLAIN, 1360, h))
    return h
for f, t, fams in GROUPS: H[f] = cat(f, t, fams)

# ------------------------------------------------------------------ scène et discussion
Q = {'heure': 'Il est quelle heure chez toi ?', 'meteo': 'Il fait quel temps à Paris ?', 'arrivee': 'T’es où ? On t’attend', 'batterie': 'Pourquoi tu réponds plus ?', 'musique': 'Tu écoutes quoi ?', 'anniversaire': 'C’est l’anniversaire de Léa aujourd’hui', 'lieu': 'Tu es où exactement ?', 'vol': 'Ton avion est à quelle heure ?', 'soleil': 'Sors, regarde le ciel', 'jour': 'On sort ce soir ?', 'langues': 'Tu lui as écrit en quelle langue ?', 'match': 'Il y a combien au match ?'}
TY = {t['id']: t for t in C['types']}
picks = [{'id': p['id'], 'title': p['title'], 'kw': p['kw'][:4], 'skin': p['skin'], 'src': TY[p['id']]['src'], 'mood': MOODS[TY[p['id']]['mood']].lower(), 'q': Q[p['id']]} for p in C['scene']]
D = {'picks': picks}
SW, SH = 405, 720
scene_script = '''
const D = ''' + json.dumps(D, ensure_ascii=False) + ''';
const BG = [
  { name: 'Soir', sky: 'linear-gradient(165deg,#ffb37a 0%,#f0627f 46%,#5a2d91 100%)', sun: 'rgba(255,241,200,.92)', h1: 'rgba(73,31,120,.55)', h2: 'rgba(43,18,84,.75)', ink: '#ffffff' },
  { name: 'Nuit', sky: 'linear-gradient(170deg,#0b1030 0%,#27306e 60%,#5a3fa0 100%)', sun: 'rgba(226,232,255,.9)', h1: 'rgba(20,24,70,.7)', h2: 'rgba(9,11,40,.85)', ink: '#ffffff' },
  { name: 'Menthe', sky: 'linear-gradient(165deg,#d6fbef 0%,#7fdcc9 55%,#2f9ea8 100%)', sun: 'rgba(255,255,255,.85)', h1: 'rgba(19,120,128,.45)', h2: 'rgba(12,84,96,.6)', ink: '#0d3b44' },
  { name: 'Papier', sky: 'linear-gradient(180deg,#fbf6ec 0%,#efe6d6 100%)', sun: 'rgba(255,206,150,.7)', h1: 'rgba(214,196,168,.7)', h2: 'rgba(190,168,134,.75)', ink: '#3b2f22' }
];
const MOTION = [['Pose', 'm-fixe'], ['Flotte', 'm-flotte'], ['Bat', 'm-bat'], ['Balance', 'm-balance']];
const SIZES = [[128, 'Bulle'], [240, 'Posé'], [405, 'Plein cadre'], [640, 'Zoom']];
const sp = (i, px) => 'width: ' + px + 'px; height: ' + px + 'px; background-size: ' + 6 * px + 'px ' + 2 * px + 'px; background-position: -' + (i % 6) * px + 'px -' + Math.floor(i / 6) * px + 'px';
const pill = (on) => 'height: 44px; padding: 0 14px; border-radius: 14px; font: inherit; font-size: 14px; font-weight: 800; cursor: pointer; border: 1px solid ' + (on ? '#0f766e' : '#d9d4f0') + '; background: ' + (on ? '#0f766e' : '#ffffff') + '; color: ' + (on ? '#ffffff' : '#1c1941');
class Component extends DCLogic {
  constructor(p) { super(p); this.state = { sel: 0, size: 240, bg: 0, motion: 1, tick: 0 }; }
  renderVals() {
    const s = this.state; const P = D.picks; const p = P[s.sel]; const size = Math.max(96, Math.min(640, +s.size || 240)); const bg = BG[s.bg];
    const choose = (i) => () => this.setState({ sel: i, tick: s.tick + 1 });
    const tray = P.map((x, i) => ({ title: x.title, pick: choose(i), sprite: sp(i, 50), box: 'width: 58px; height: 58px; padding: 0; display: flex; align-items: center; justify-content: center; border-radius: 16px; cursor: pointer; border: 0; background: ' + (i === s.sel ? '#d5f5ef' : '#f3f0ff') + '; box-shadow: ' + (i === s.sel ? '0 0 0 3px #0f766e' : 'none') }));
    const others = [1, 2, 3, 4].map((d) => (s.sel + d) % P.length).map((i) => ({ title: P[i].title, pick: choose(i), sprite: sp(i, 56) }));
    return {
      title: p.title, skin: p.skin, src: p.src, mood: p.mood, q: p.q, kws: p.kw.map((k) => ({ k: k })), kw0: p.kw[0],
      sky: bg.sky, sun: bg.sun, hill1: bg.h1, hill2: bg.h2, ink: bg.ink,
      box: 'position: absolute; left: ' + Math.round((''' + str(SW) + ''' - size) / 2) + 'px; top: ' + Math.round(380 - size / 2) + 'px; width: ' + size + 'px; height: ' + size + 'px',
      big: sp(s.sel, size), bubble: sp(s.sel, 128), pop: s.tick % 2 ? 'popA' : 'popB', motion: MOTION[s.motion][1],
      size: size, sizeText: size + ' px, soit ' + Math.round(size / ''' + str(SW) + ''' * 100) + ' % de la largeur de la scène',
      onSize: (e) => this.setState({ size: +e.target.value }),
      sizes: SIZES.map((z) => ({ label: z[1], style: pill(size === z[0]), pick: () => this.setState({ size: z[0] }) })),
      motions: MOTION.map((m, i) => ({ label: m[0], style: pill(i === s.motion), pick: () => this.setState({ motion: i, tick: s.tick + 1 }) })),
      bgs: BG.map((b, i) => ({ name: b.name, pick: () => this.setState({ bg: i }), style: 'width: 88px; height: 44px; padding: 0; border-radius: 14px; cursor: pointer; font: inherit; font-size: 13px; font-weight: 800; color: ' + b.ink + '; background: ' + b.sky + '; border: 0; box-shadow: ' + (i === s.bg ? '0 0 0 3px #0f766e' : '0 0 0 1px #d9d4f0') })),
      tray: tray, others: others
    };
  }
}
'''
SCENE_CSS = '''
@keyframes netPop{0%{transform:scale(.3) rotate(-10deg);opacity:0}48%{transform:scale(1.12) rotate(3deg);opacity:1}68%{transform:scale(.95) rotate(-1deg)}84%{transform:scale(1.02)}100%{transform:none}}
@keyframes netPop2{0%{transform:scale(.3) rotate(-10deg);opacity:0}48%{transform:scale(1.12) rotate(3deg);opacity:1}68%{transform:scale(.95) rotate(-1deg)}84%{transform:scale(1.02)}100%{transform:none}}
.popA{animation:netPop 520ms cubic-bezier(.2,.9,.3,1.2) both}.popB{animation:netPop2 520ms cubic-bezier(.2,.9,.3,1.2) both}
@keyframes netFloat{0%,100%{transform:translateY(0) rotate(-1.2deg)}50%{transform:translateY(-7px) rotate(1.2deg)}}
@keyframes netBeat{0%,100%{transform:scale(1)}12%{transform:scale(1.07)}24%{transform:scale(.98)}36%{transform:scale(1.04)}48%{transform:scale(1)}}
@keyframes netSwing{0%,100%{transform:rotate(-5deg)}50%{transform:rotate(5deg)}}
.m-flotte{animation:netFloat 3.6s ease-in-out 520ms infinite}.m-bat{animation:netBeat 1.5s ease-in-out 520ms infinite}.m-balance{animation:netSwing 2.4s ease-in-out 520ms infinite;transform-origin:50% 0}
@media (prefers-reduced-motion: reduce){.popA,.popB,.m-flotte,.m-bat,.m-balance{animation:none}}
.strip{scrollbar-width:none}.strip::-webkit-scrollbar{display:none}
'''
fact = lambda t, d: f'<div style="flex: 1; display: flex; flex-direction: column; gap: 4px; padding: 14px 18px; background: #ffffff; border: 1px solid #e4e0f5; border-radius: 18px; height: 96px; box-sizing: border-box"><span style="font-family: \'Baloo 2\', sans-serif; font-weight: 800; font-size: 19px; line-height: 22px">{t}</span><span style="font-size: 14px; line-height: 20px; color: #3d3a66">{d}</span></div>'
GZ = int(sys.argv[1]) if len(sys.argv) > 1 else 0
SCH = 48 + 126 + 28 + 760 + 28 + 96 + 56
scene_body = f'''<div style="width: 1360px; height: {SCH}px; box-sizing: border-box; padding: 48px 40px 56px; background: #f7f5ff; font-family: Nunito, sans-serif; color: #1c1941; display: flex; flex-direction: column; gap: 28px; overflow: hidden">
<div style="display: flex; flex-direction: column; gap: 14px; height: 126px"><h1 style="{H1}">Instants nets : sur une scène, dans une discussion</h1><p style="{LEAD}">65 nouveaux types d’Instants, chacun en 6 habillages : {C["count"]} stickers remplis par une donnée du téléphone ou de la conversation. Ils sont dessinés en vectoriel. Choisis-en un, change sa taille, et regarde-le rester net.</p></div>
<div style="display: flex; gap: 28px; height: 760px">
<div style="width: {SW}px; display: flex; flex-direction: column; gap: 12px"><span style="{LAB}; height: 16px">Sur une scène 9:16</span>
<div style="position: relative; width: {SW}px; height: {SH}px; border-radius: 36px; overflow: hidden; background: {{{{ sky }}}}; box-shadow: 0 18px 40px rgba(28,25,65,.18)">
<div style="position: absolute; left: 236px; top: 96px; width: 190px; height: 190px; border-radius: 50%; background: {{{{ sun }}}}"></div>
<div style="position: absolute; left: -120px; top: 520px; width: 480px; height: 360px; border-radius: 50%; background: {{{{ hill1 }}}}"></div>
<div style="position: absolute; left: 120px; top: 580px; width: 460px; height: 340px; border-radius: 50%; background: {{{{ hill2 }}}}"></div>
<div style="{{{{ box }}}}"><div class="{{{{ pop }}}}" style="width: 100%; height: 100%"><div class="{{{{ motion }}}}" style="width: 100%; height: 100%"><div class="sh-scene" role="img" aria-label="{{{{ title }}}}" style="{{{{ big }}}}"></div></div></div></div>
<div style="position: absolute; left: 14px; right: 14px; top: 14px; display: flex; gap: 4px"><span style="flex: 1; height: 3px; border-radius: 2px; background: rgba(255,255,255,.95)"></span><span style="flex: 1; height: 3px; border-radius: 2px; background: rgba(255,255,255,.45)"></span><span style="flex: 1; height: 3px; border-radius: 2px; background: rgba(255,255,255,.45)"></span></div>
<div style="position: absolute; left: 14px; top: 28px; display: flex; align-items: center; gap: 8px; height: 36px; padding: 0 12px 0 4px; border-radius: 18px; background: rgba(28,25,65,.42)"><span style="width: 28px; height: 28px; border-radius: 50%; background: #14b8a6; color: #ffffff; font-weight: 800; font-size: 13px; display: flex; align-items: center; justify-content: center">J</span><span style="font-size: 13px; font-weight: 800; color: #ffffff; white-space: nowrap">Ta story, à l’instant</span></div>
<div style="position: absolute; left: 14px; right: 14px; bottom: 16px; display: flex; align-items: center; height: 44px; padding: 0 16px; border-radius: 22px; background: rgba(28,25,65,.42); color: #ffffff; font-size: 14px">Envoyer un message</div>
</div></div>
<div style="width: 439px; display: flex; flex-direction: column; gap: 12px">
<div style="{CARD}"><span style="{LAB}">Instant choisi</span><div style="display: flex; align-items: baseline; gap: 10px; height: 28px"><span style="font-family: 'Baloo 2', sans-serif; font-weight: 800; font-size: 24px; line-height: 28px; white-space: nowrap">{{{{ title }}}}</span><span style="font-size: 13px; color: #4b4870; white-space: nowrap">habillage {{{{ skin }}}}</span></div><span style="font-size: 14px; line-height: 20px; color: #3d3a66">Donnée : {{{{ src }}}}. Humeur : {{{{ mood }}}}.</span><div style="display: flex; flex-wrap: wrap; gap: 6px; height: 24px; overflow: hidden; align-content: flex-start"><sc-for list="{{{{ kws }}}}" as="k" hint-placeholder-count="4"><span style="padding: 2px 10px; border-radius: 999px; background: #ede9fe; color: #5b21b6; font-size: 12px; font-weight: 800; line-height: 20px; white-space: nowrap">{{{{ k.k }}}}</span></sc-for></div></div>
<div style="{CARD}"><label for="n-size" style="{LAB}">Taille sur la scène</label><input id="n-size" type="range" min="96" max="640" step="1" value="{{{{ size }}}}" onInput="{{{{ onSize }}}}" style="width: 100%; height: 32px; margin: 0; accent-color: #0f766e"><span style="font-size: 14px; line-height: 20px; height: 20px; color: #3d3a66">{{{{ sizeText }}}}</span><div style="display: flex; gap: 8px"><sc-for list="{{{{ sizes }}}}" as="z" hint-placeholder-count="4"><button onClick="{{{{ z.pick }}}}" style="{{{{ z.style }}}}">{{{{ z.label }}}}</button></sc-for></div></div>
<div style="{CARD}"><span style="{LAB}">Mouvement</span><div style="display: flex; gap: 8px"><sc-for list="{{{{ motions }}}}" as="m" hint-placeholder-count="4"><button onClick="{{{{ m.pick }}}}" style="{{{{ m.style }}}}">{{{{ m.label }}}}</button></sc-for></div></div>
<div style="{CARD}"><span style="{LAB}">Fond de la scène</span><div style="display: flex; gap: 10px; padding: 3px"><sc-for list="{{{{ bgs }}}}" as="b" hint-placeholder-count="4"><button onClick="{{{{ b.pick }}}}" style="{{{{ b.style }}}}">{{{{ b.name }}}}</button></sc-for></div></div>
<div style="{CARD}"><span style="{LAB}">Douze Instants à essayer</span><div style="display: flex; flex-wrap: wrap; gap: 8px; padding: 3px"><sc-for list="{{{{ tray }}}}" as="t" hint-placeholder-count="12"><button onClick="{{{{ t.pick }}}}" aria-label="{{{{ t.title }}}}" style="{{{{ t.box }}}}"><span class="sh-scene" style="{{{{ t.sprite }}}}"></span></button></sc-for></div></div>
</div>
<div style="width: 380px; display: flex; flex-direction: column; gap: 12px"><span style="{LAB}; height: 16px">Dans une discussion</span>
<div style="width: 380px; height: {SH}px; border-radius: 36px; overflow: hidden; background: #f7f5ff; border: 1px solid #e4e0f5; box-sizing: border-box; display: flex; flex-direction: column; box-shadow: 0 18px 40px rgba(28,25,65,.12)">
<div style="display: flex; align-items: center; gap: 12px; padding: 22px 16px 12px; background: #ffffff; border-bottom: 1px solid #ebe8f7"><div style="width: 38px; height: 38px; border-radius: 50%; background: #8b5cf6; color: #ffffff; display: flex; align-items: center; justify-content: center; font-weight: 800">S</div><div style="display: flex; flex-direction: column"><span style="font-weight: 800; font-size: 16px">Sam</span><span style="font-size: 12px; color: #4b4870">en ligne</span></div></div>
<div style="flex: 1; min-height: 0; display: flex; flex-direction: column; justify-content: flex-end; gap: 8px; padding: 12px 16px; overflow: hidden">
<div style="align-self: flex-start; max-width: 78%; padding: 10px 14px; background: #ffffff; border-radius: 20px 20px 20px 6px; font-size: 15px; line-height: 20px; border: 1px solid #ebe8f7">{{{{ q }}}}</div>
<div style="align-self: flex-end; display: flex; flex-direction: column; align-items: flex-end; gap: 4px"><div class="{{{{ pop }}}}" style="width: 128px; height: 128px; transform-origin: 50% 100%"><div class="sh-scene" role="img" aria-label="{{{{ title }}}}" style="{{{{ bubble }}}}"></div></div><span style="font-size: 12px; line-height: 16px; color: #4b4870">Sorti par « {{{{ kw0 }}}} »</span></div>
</div>
<div style="background: #ffffff; border-radius: 24px 24px 0 0; box-shadow: 0 -8px 24px rgba(28,25,65,.08); padding: 10px 16px 18px; display: flex; flex-direction: column; gap: 8px">
<span style="font-size: 11px; font-weight: 800; letter-spacing: .06em; text-transform: uppercase; color: #5b5880; line-height: 14px">Suggestions, en petit</span>
<div style="display: flex; gap: 8px"><sc-for list="{{{{ others }}}}" as="o" hint-placeholder-count="4"><button onClick="{{{{ o.pick }}}}" aria-label="{{{{ o.title }}}}" style="width: 80px; height: 68px; padding: 0; border: 0; border-radius: 16px; background: #f3f0ff; display: flex; align-items: center; justify-content: center; cursor: pointer"><span class="sh-scene" style="{{{{ o.sprite }}}}"></span></button></sc-for></div>
<div style="display: flex; gap: 8px; align-items: center"><div style="flex: 1; display: flex; align-items: center; height: 44px; padding: 0 16px; border-radius: 22px; background: #f3f0ff; font-size: 15px; color: #6b6890">Message…</div><div style="width: 44px; height: 44px; border-radius: 50%; background: #14b8a6; display: flex; align-items: center; justify-content: center"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"></path></svg></div></div>
</div>
</div></div>
</div>
<div style="display: flex; gap: 16px; height: 96px">{fact("Un seul dessin, toutes les tailles", "Le même tracé sert à 56 px dans la barre, à 128 px dans une bulle et en plein cadre sur une scène.")}{fact("Léger", f"Les {C['count']} Instants pèsent {GZ / 1e6:.1f} Mo compressés en tout, soit environ {round(GZ / C['count'] / 1000)} Ko par sticker.".replace('.', ',', 1))}{fact("Le mouvement est un réglage", "Le dessin reste fixe et net. La pose, le flottement, le battement et le balancier sont appliqués par l’application.")}</div>
</div>'''
open(OUT + 'NetsScene.dc.html', 'w').write(doc('Instants nets : sur une scène, dans une discussion', FONTS + '\n<style>\n' + BASE + sheet_css(['scene']) + SCENE_CSS + '</style>', scene_body, scene_script.strip(), 1360, SCH))
H['NetsScene.dc.html'] = SCH
json.dump(H, open('/home/user/stk-canvas/net/out/heights.json', 'w'))
print(H)

# ------------------------------------------------------------------ index
cv = json.load(open(OUT + 'canvas.json'))
pages = [p for p in cv['pages'] if p['id'] != 'v3']
cv['pages'] = [{'id': 'v3', 'name': 'V3 · net et zoomable'}] + pages
cv['launch'] = {'view': 'canvas', 'page': 'v3'}
new = [('NetsScene.dc.html', 0, 'Instants nets : scène et discussion (essaie)', True), ('NetsTemps.dc.html', 1440, 'Temps, trajets, lieux : 120 Instants', False), ('NetsVie.dc.html', 2880, 'Ciel, téléphone, corps, écrans : 132 Instants', False), ('NetsNous.dc.html', 4320, 'Entre nous, quotidien, événements, jeu : 138 Instants', False)]
for f, x, t, inter in new:
    b = {'x': x, 'y': 0, 'w': 1360, 'h': H[f], 'title': t, 'page': 'v3'}
    if inter: b['is_interactive'] = True
    cv['boards'][f] = b
cv['order'] = [k for k in cv['order'] if k not in [n[0] for n in new]] + [n[0] for n in new]
json.dump(cv, open(OUT + 'canvas.json', 'w'), ensure_ascii=False)
print(json.dumps(cv['boards'], ensure_ascii=False)[-700:])
