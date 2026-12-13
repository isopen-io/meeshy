# Planches « V4 · animés » : le prototype des stickers à deux et les catalogues animés (SVG en ligne, mouvement en CSS).
import json, html
R = json.load(open('/home/user/stk-canvas/net/out/anim-raw.json'))
BY = {s['id']: s for s in R}
OUT = '/home/user/stk-canvas/project/'
FONTS = '<link href="https://fonts.googleapis.com/css2?family=Baloo+2:wght@700;800&amp;family=Nunito:wght@400;600;700;800&amp;display=swap" rel="stylesheet">'
BASE = 'body{margin:0}\na{color:#0f766e}a:hover{color:#115e59}\n@media (prefers-reduced-motion:reduce){svg *{animation:none!important}}\n'
PLAIN = 'class Component extends DCLogic {\nrenderVals() {\nreturn {};\n}\n}'
MOODS = {'joie': 'Joie', 'rire': 'Rire', 'fete': 'Fête', 'amour': 'Amour', 'tendresse': 'Tendresse', 'coquin': 'Coquin', 'cool': 'Cool', 'fierte': 'Fierté', 'surprise': 'Surprise', 'peur': 'Peur', 'stress': 'Stress', 'rage': 'Rage', 'agacement': 'Agacement', 'refus': 'Refus', 'boude': 'Boude', 'jalousie': 'Jalousie', 'tristesse': 'Tristesse', 'coeur-brise': 'Cœur brisé', 'morose': 'Morose', 'nostalgie': 'Nostalgie', 'fatigue': 'Fatigue', 'douleur': 'Douleur', 'gene': 'Gêne', 'faim': 'Faim', 'salut': 'Salut', 'soutien': 'Soutien', 'defi': 'Défi', 'morbide': 'Morbide', 'quotidien': 'Quotidien'}
e = html.escape
def doc(title, helmet, body, script, w, h):
    return f'''<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<title>{e(title)}</title>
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
BALOO = "font-family: 'Baloo 2', sans-serif; font-weight: 800"
H1 = f"margin: 0; {BALOO}; font-size: 52px; line-height: 56px; height: 56px; white-space: nowrap"
LEAD = 'margin: 0; font-size: 19px; line-height: 28px; max-width: 1240px; color: #3d3a66'
H2 = f"margin: 0; {BALOO}; font-size: 30px; line-height: 40px; white-space: nowrap"
LAB = 'font-size: 12px; font-weight: 800; letter-spacing: .06em; text-transform: uppercase; color: #5b5880; line-height: 16px'
CHIP = 'padding: 2px 10px; border-radius: 999px; background: #ccfbf1; color: #0f766e; font-size: 12px; font-weight: 800; line-height: 18px; white-space: nowrap'
CHIP2 = 'padding: 2px 10px; border-radius: 999px; background: #fef3c7; color: #92400e; font-size: 12px; font-weight: 800; line-height: 18px; white-space: nowrap'
CARD = 'display: flex; flex-direction: column; gap: 10px; padding: 16px 18px; background: #ffffff; border: 1px solid #e4e0f5; border-radius: 18px'
WRAP = 'box-sizing: border-box; padding: 48px 40px 56px; background: #f7f5ff; font-family: Nunito, sans-serif; color: #1c1941; display: flex; flex-direction: column; gap: 28px; overflow: hidden'
def sec(title, sub): return f'<div style="display: flex; align-items: baseline; gap: 14px; height: 40px"><h2 style="{H2}">{e(title)}</h2><span style="font-size: 15px; font-weight: 800; color: #0f766e; white-space: nowrap">{e(sub)}</span></div>'

class Board:
    def __init__(self): self.css = {}; self.n = 0
    def svg(self, sid, size, body=None, css=None, label=None):
        st = BY[sid]; key = sid + ('|p' if body else '')
        if key not in self.css: self.css[key] = ('q%s-' % format(self.n, 'x'), css or st['css']); self.n += 1
        pre = self.css[key][0]
        return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" width="{size}" height="{size}" role="img" aria-label="{e(label or st["title"])}" style="display: block; overflow: visible; flex: none">{(body or st["body"]).replace("$", pre)}</svg>'
    def style(self): return ''.join(c.replace('$', p) for p, c in self.css.values())

def card(b, sid, size=200):
    st = BY[sid]; data = f'<span style="{CHIP2}">donnée vivante</span>' if st.get('slots') else ''
    return (f'<div style="width: 240px; height: 338px; display: flex; flex-direction: column; gap: 8px">'
            f'<div style="width: 240px; height: 228px; border-radius: 22px; background: #e9e5fb; display: flex; align-items: center; justify-content: center">{b.svg(sid, size)}</div>'
            f'<span style="{BALOO}; font-size: 20px; line-height: 24px; height: 24px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis">{e(st["title"])}</span>'
            f'<div style="display: flex; gap: 6px; height: 22px"><span style="{CHIP}">{MOODS[st["mood"]]}</span>{data}</div>'
            f'<p style="margin: 0; font-size: 13px; line-height: 18px; height: 36px; overflow: hidden; color: #4b4870">{e(" · ".join(st["kw"][:4]))}</p></div>')
def grid(b, ids): return '<div style="display: grid; grid-template-columns: repeat(5, 240px); gap: 26px 20px">' + ''.join(card(b, i) for i in ids) + '</div>'
def grid_h(n): rows = (n + 4) // 5; return rows * 338 + (rows - 1) * 26
H = {}
def catalogue(fname, title, lead, sections):
    b = Board(); parts = [f'<div style="display: flex; flex-direction: column; gap: 14px; height: 126px"><h1 style="{H1}">{e(title)}</h1><p style="{LEAD}; height: 56px">{lead}</p></div>']; h = 48 + 126
    for name, sub, cat in sections:
        ids = [s['id'] for s in R if s['cat'] == cat]
        parts.append(f'<div style="display: flex; flex-direction: column; gap: 12px">{sec(name, sub.format(n=len(ids)))}{grid(b, ids)}</div>'); h += 28 + 40 + 12 + grid_h(len(ids))
    h += 56
    body = f'<div style="width: 1360px; height: {h}px; {WRAP}">' + '\n'.join(parts) + '</div>'
    open(OUT + fname, 'w').write(doc(title, FONTS + '\n<style>\n' + BASE + b.style() + '\n</style>', body, PLAIN, 1360, h)); H[fname] = h

catalogue('AnimJeune.dc.html', 'Parler jeune : vingt mots qui bougent', 'Des mots qu’on s’envoie vraiment, chacun avec son geste : l’aura qui rayonne, le drapeau qui claque, le fantôme qui s’efface. Sous chaque sticker, son humeur et les mots qui le font sortir quand on écrit.', [('Parler jeune', '{n} stickers animés', 'jeune')])
catalogue('AnimCalins.dc.html', 'Étreintes et arcs-en-ciel', 'Deux animaux qui se serrent pour de vrai, chacun penché vers l’autre, et des arcs-en-ciel qui se tracent sous les yeux. Chaque morceau bouge séparément, et aucun ne sort du cadre : c’est vérifié image par image.', [('Étreintes entre animaux', '{n} stickers animés', 'etreinte'), ('Arcs-en-ciel', '{n} stickers animés', 'arc-en-ciel')])
catalogue('AnimTemps.dc.html', 'Comptes à rebours et trajets', 'Les chiffres défilent, le sable coule, le point avance sur la carte. Les stickers marqués « donnée vivante » sont des Instants : l’heure, la durée, le lieu ou la ligne se remplacent par les vraies valeurs.', [('Comptes à rebours', '{n} stickers animés', 'rebours'), ('Trajets', '{n} stickers animés, dont l’épingle « Je suis là » refaite sans coupure', 'trajet')])

# ------------------------------------------------------------------ les cinq duos, posés comme des additions
KEYS = [('calin', 'Câlin'), ('tope', 'Tope-là'), ('arc', 'Arc-en-ciel'), ('coeur', 'Cœur'), ('lune', 'Alunissage')]
def duos():
    b = Board(); rows = []
    op = lambda t: f'<span style="{BALOO}; font-size: 44px; line-height: 180px; width: 44px; text-align: center; color: #0f766e">{t}</span>'
    def cell(sid, tag):
        st = BY[sid]
        return (f'<div style="width: 360px; height: 180px; display: flex; gap: 16px; align-items: center"><div style="width: 180px; height: 180px; border-radius: 22px; background: #e9e5fb; display: flex; align-items: center; justify-content: center; flex: none">{b.svg(sid, 160)}</div>'
                f'<div style="display: flex; flex-direction: column; gap: 6px; width: 164px"><span style="{LAB}">{tag}</span><span style="{BALOO}; font-size: 19px; line-height: 22px">{e(st["title"])}</span><span style="{CHIP}; align-self: flex-start">{MOODS[st["mood"]]}</span><span style="font-size: 13px; line-height: 17px; height: 51px; overflow: hidden; color: #4b4870">{e(" · ".join(st["kw"][:3]))}</span></div></div>')
    for k, name in KEYS:
        rows.append(f'<div style="display: flex; align-items: center; height: 180px; padding: 20px 0; border-top: 1px solid #e4e0f5">{cell("duo-" + k + "-a", "Une moitié")}{op("+")}{cell("duo-" + k + "-b", "Sa réponse")}{op("=")}{cell("duo-" + k, "La fusion")}</div>')
    h = 48 + 126 + 28 + 5 * 221 + 56
    title = 'Les cinq premiers duos'
    lead = 'Chaque moitié montre en pointillé la place de celle qui manque. Seule, elle reste un sticker normal. Complétée, elle devient une animation commune. Quinze stickers, tous décrits comme les autres : humeur et mots-clés.'
    body = f'<div style="width: 1360px; height: {h}px; {WRAP}"><div style="display: flex; flex-direction: column; gap: 14px; height: 126px"><h1 style="{H1}">{title}</h1><p style="{LEAD}; height: 56px">{lead}</p></div><div style="display: flex; flex-direction: column">{"".join(rows)}</div></div>'
    open(OUT + 'AnimDuos.dc.html', 'w').write(doc(title, FONTS + '\n<style>\n' + BASE + b.style() + '\n</style>', body, PLAIN, 1360, h)); H['AnimDuos.dc.html'] = h
duos()

# ------------------------------------------------------------------ prototype : stickers à deux
CTX = {'calin': 'Journée compliquée…', 'tope': 'J’ai eu mon permis !!', 'arc': 'Ça va, toi ?', 'coeur': 'Tu rentres quand ?', 'lune': 'Tu arrives bientôt ?'}
LANGS = [('fr', 'Français'), ('en', 'English'), ('es', 'Español'), ('pt', 'Português')]
def proto():
    b = Board(); D = []
    for k, name in KEYS:
        a, bb, f = BY[f'duo-{k}-a'], BY[f'duo-{k}-b'], BY[f'duo-{k}']
        D.append({'key': k, 'name': name, 'ctx': CTX[k], 'a': {'t': a['title'], 'm': MOODS[a['mood']], 'k': ' · '.join(a['kw'][:3])}, 'b': {'t': bb['title'], 'm': MOODS[bb['mood']], 'k': ' · '.join(bb['kw'][:3])}, 'f': {'t': f['title'], 'm': MOODS[f['mood']], 'k': ' · '.join(f['kw'][:3])}, 'caps': f['capText']})
    cond = lambda v, inner, ph='false': f'<sc-if value="{{{{ {v} }}}}" hint-placeholder-val="{{{{ {ph} }}}}">{inner}</sc-if>'
    minis = ''.join(f'<button onClick="{{{{ pick{i} }}}}" aria-label="{e(BY["duo-" + k + "-a"]["title"])}" style="{{{{ tray{i} }}}}">{b.svg("duo-" + k + "-a", 52)}</button>' for i, (k, n) in enumerate(KEYS))
    mine = ''.join(cond(f'a{i}', f'<div class="dPop" style="align-self: flex-end; display: flex; flex-direction: column; align-items: flex-end; gap: 6px">{b.svg("duo-" + k + "-a", 136)}<span style="{CHIP2}">En attente de sa moitié</span></div>') for i, (k, n) in enumerate(KEYS))
    theirs = ''.join(cond(f'a{i}', b.svg('duo-' + k + '-b', 96)) for i, (k, n) in enumerate(KEYS))
    fused = ''.join(cond(f'f{i}', f'<div class="{{{{ langClass }}}}" style="align-self: center; display: flex; flex-direction: column; align-items: center; gap: 4px">{b.svg("duo-" + k, 236, BY["duo-" + k]["proto"]["body"], BY["duo-" + k]["proto"]["css"], n)}<span style="{CHIP}">Fait à deux · Toi + Léa</span></div>') for i, (k, n) in enumerate(KEYS))
    BTN = 'height: 44px; padding: 0 20px; border: 0; border-radius: 999px; background: #0f766e; color: #ffffff; font: inherit; font-size: 15px; font-weight: 800; cursor: pointer; white-space: nowrap'
    BUB = 'align-self: flex-start; max-width: 250px; padding: 10px 14px; border-radius: 18px 18px 18px 6px; background: #ffffff; font-size: 15px; line-height: 21px; color: #1c1941; box-shadow: 0 1px 0 #e4e0f5'
    phone = f'''<div style="width: 390px; height: 780px; box-sizing: border-box; border: 10px solid #1c1941; border-radius: 46px; background: #ece8fb; overflow: hidden; display: flex; flex-direction: column; flex: none">
<div style="height: 64px; box-sizing: border-box; padding: 0 18px; display: flex; align-items: center; gap: 10px; background: #ffffff; border-bottom: 1px solid #e4e0f5"><span style="width: 36px; height: 36px; border-radius: 50%; background: #fbcfe8; display: flex; align-items: center; justify-content: center; {BALOO}; font-size: 17px; color: #9d174d">L</span><div style="display: flex; flex-direction: column"><span style="font-size: 16px; font-weight: 800; line-height: 20px">Léa</span><span style="font-size: 12px; line-height: 16px; color: #5b5880">{{{{ leaReads }}}}</span></div></div>
<div style="height: 490px; box-sizing: border-box; padding: 18px 16px; display: flex; flex-direction: column; gap: 14px">
<div style="{BUB}">{{{{ ctx }}}}</div>
{cond('isS0', '<p style="margin: 24px 0 0; align-self: center; width: 250px; text-align: center; font-size: 14px; line-height: 20px; color: #5b5880">Choisis ta moitié en bas, puis envoie-la.</p>', 'true')}
{mine}
{fused}
</div>
<div style="height: 206px; box-sizing: border-box; padding: 14px 16px 16px; background: #ffffff; border-top: 1px solid #e4e0f5; display: flex; flex-direction: column; gap: 10px">
{cond('isS0', f'<span style="{LAB}">Tes moitiés</span><div style="display: flex; gap: 8px; padding: 3px; height: 62px">{minis}</div><button onClick="{{{{ send }}}}" style="{BTN}; align-self: stretch">{{{{ sendLabel }}}}</button>', 'true')}
{cond('isS1', f'<span style="{LAB}">Côté Léa : la moitié qui complète arrive en premier</span><div style="display: flex; align-items: center; gap: 14px; height: 100px"><div style="width: 100px; height: 100px; border-radius: 18px; background: #ece8fb; display: flex; align-items: center; justify-content: center; flex: none">{theirs}</div><div style="display: flex; flex-direction: column; gap: 8px"><span style="font-size: 14px; line-height: 19px; color: #3d3a66">{{{{ bTitle }}}}</span><button onClick="{{{{ complete }}}}" style="{BTN}">Compléter</button></div></div>')}
{cond('isS2', f'<span style="{LAB}">Fusion faite</span><p style="margin: 0; font-size: 14px; line-height: 20px; height: 60px; color: #3d3a66">{{{{ readerNote }}}}</p><button onClick="{{{{ again }}}}" style="{BTN}; align-self: stretch">Recommencer avec un autre duo</button>')}
</div>
</div>'''
    PILLS = lambda lst: f'<div style="display: flex; flex-wrap: wrap; gap: 8px"><sc-for list="{{{{ {lst} }}}}" as="p" hint-placeholder-count="4"><button onClick="{{{{ p.pick }}}}" style="{{{{ p.style }}}}">{{{{ p.label }}}}</button></sc-for></div>'
    sem = lambda tag, key: f'<div style="display: flex; flex-direction: column; gap: 3px"><div style="display: flex; align-items: center; gap: 8px; height: 22px"><span style="font-size: 13px; font-weight: 800; color: #5b5880; width: 78px">{tag}</span><span style="{BALOO}; font-size: 16px; line-height: 22px; white-space: nowrap">{{{{ {key}T }}}}</span><span style="{CHIP}">{{{{ {key}M }}}}</span></div><span style="font-size: 13px; line-height: 18px; height: 18px; overflow: hidden; white-space: nowrap; color: #4b4870; padding-left: 86px">{{{{ {key}K }}}}</span></div>'
    P = 'margin: 0; font-size: 15px; line-height: 22px; color: #3d3a66'
    left = f'''<div style="width: 410px; display: flex; flex-direction: column; gap: 16px">
<div style="{CARD}"><span style="{LAB}">1 · Choisis un duo</span>{PILLS('duos')}</div>
<div style="{CARD}"><span style="{LAB}">2 · Envoie, puis complète</span><p style="{P}">Dans le téléphone, envoie ta moitié. Passe ensuite du côté de Léa et complète. Les deux moitiés disparaissent et la fusion se joue.</p></div>
<div style="{CARD}"><span style="{LAB}">3 · Change la langue de Léa</span>{PILLS('langs')}<p style="{P}; height: 44px">{{{{ langNote }}}}</p></div>
<div style="{CARD}"><span style="{LAB}">Ce que chaque sticker veut dire</span>{sem('Ta moitié', 'a')}{sem('Sa moitié', 'b')}{sem('La fusion', 'f')}</div>
</div>'''
    right = f'''<div style="width: 400px; display: flex; flex-direction: column; gap: 16px">
<div style="{CARD}"><span style="{LAB}">L’idée</span><p style="{P}">Un sticker est d’habitude un message à sens unique. Ici, une moitié en appelle une autre : la réponse transforme le sticker reçu, et la conversation fabrique une image que ni l’un ni l’autre n’avait dans son tiroir.</p></div>
<div style="{CARD}"><span style="{LAB}">Pourquoi ça donne envie de revenir</span><p style="{P}">Une moitié envoyée attend sa réponse, comme une main tendue. On la complète en un geste, et on veut voir les autres fusions. Les duos peuvent se collectionner, et de nouveaux arriver à chaque saison.</p></div>
<div style="{CARD}"><span style="{LAB}">Ce que l’application doit savoir</span><p style="{P}">Chaque moitié porte la clé de son duo et son rôle. Quand une moitié arrive, sa complémentaire monte en tête des suggestions. Quand elle part en réponse, les deux messages s’affichent comme une seule fusion.</p><p style="{P}">Une ancienne version de l’application voit simplement deux stickers qui se répondent : rien ne casse.</p></div>
<div style="{CARD}"><span style="{LAB}">Dans la langue de chacun</span><p style="{P}">La légende de la fusion suit le Prisme : chaque lecteur la voit dans sa langue, sans rien demander.</p></div>
</div>'''
    Hh = 48 + 126 + 28 + 780 + 56
    title = 'Stickers à deux : une moitié appelle l’autre'
    lead = 'Tu envoies une moitié. L’autre personne la complète avec la sienne. Les deux fusionnent en une seule animation, faite ensemble, et chacun lit la légende dans sa langue. Essaie avec les cinq premiers duos.'
    body = f'<div style="width: 1360px; height: {Hh}px; {WRAP}"><div style="display: flex; flex-direction: column; gap: 14px; height: 126px"><h1 style="{H1}">{title}</h1><p style="{LEAD}; height: 56px">{lead}</p></div><div style="display: flex; gap: 40px; height: 780px">{left}{phone}{right}</div></div>'
    langcss = ''.join('.L-%s .cap-%s{display:none}' % (l, o) for l, _ in LANGS for o, _ in LANGS if o != l)
    css = '@keyframes dPop{0%{transform:scale(.3) rotate(-8deg);opacity:0}60%{transform:scale(1.08) rotate(2deg);opacity:1}100%{transform:none;opacity:1}}.dPop{animation:dPop 420ms cubic-bezier(.2,.9,.3,1.2) both;transform-origin:100% 100%}' + langcss
    script = 'const D = ' + json.dumps(D, ensure_ascii=False) + ';\nconst LANGS = ' + json.dumps(LANGS, ensure_ascii=False) + ''';
const NAMES = { fr: 'français', en: 'anglais', es: 'espagnol', pt: 'portugais' };
const pill = (on) => 'height: 36px; padding: 0 16px; border-radius: 999px; cursor: pointer; font: inherit; font-size: 14px; font-weight: 800; border: 0; color: ' + (on ? '#ffffff' : '#1c1941') + '; background: ' + (on ? '#0f766e' : '#f3f0ff');
class Component extends DCLogic {
  constructor(p) { super(p); this.state = { duo: 0, step: 0, lang: 'es' }; }
  renderVals() {
    const s = this.state; const d = D[s.duo]; const cap = d.caps[s.lang];
    const v = {
      isS0: s.step === 0, isS1: s.step === 1, isS2: s.step === 2,
      ctx: d.ctx, langClass: 'L-' + s.lang,
      leaReads: 'lit en ' + NAMES[s.lang],
      sendLabel: 'Envoyer « ' + d.a.t + ' »', bTitle: 'Léa peut répondre « ' + d.b.t + ' »',
      readerNote: s.lang === 'fr' ? 'Vous lisez tous les deux « ' + cap + ' ».' : 'Léa lit « ' + cap + ' ». Toi, tu lis « ' + d.caps.fr + ' ». C’est la même fusion.',
      langNote: s.step === 2 ? 'La légende de la fusion vient de changer dans le téléphone.' : 'La légende de la fusion s’affichera en ' + NAMES[s.lang] + ' pour Léa.',
      aT: d.a.t, aM: d.a.m, aK: d.a.k, bT: d.b.t, bM: d.b.m, bK: d.b.k, fT: d.f.t, fM: d.f.m, fK: d.f.k,
      send: () => this.setState({ step: 1 }), complete: () => this.setState({ step: 2 }), again: () => this.setState({ duo: (s.duo + 1) % D.length, step: 0 }),
      duos: D.map((x, i) => ({ label: x.name, style: pill(i === s.duo), pick: () => this.setState({ duo: i, step: 0 }) })),
      langs: LANGS.map((l) => ({ label: l[1], style: pill(l[0] === s.lang), pick: () => this.setState({ lang: l[0] }) }))
    };
    D.forEach((x, i) => {
      v['a' + i] = s.duo === i && s.step === 1; v['f' + i] = s.duo === i && s.step === 2;
      v['pick' + i] = () => this.setState({ duo: i, step: 0 });
      v['tray' + i] = 'width: 58px; height: 58px; padding: 0; display: flex; align-items: center; justify-content: center; border-radius: 16px; cursor: pointer; border: 0; background: ' + (i === s.duo ? '#d5f5ef' : '#f3f0ff') + '; box-shadow: ' + (i === s.duo ? '0 0 0 3px #0f766e' : 'none');
    });
    return v;
  }
}
'''
    open(OUT + 'Duo.dc.html', 'w').write(doc(title, FONTS + '\n<style>\n' + BASE + css + b.style() + '\n</style>', body, script, 1360, Hh)); H['Duo.dc.html'] = Hh
proto()
print(H)

# ------------------------------------------------------------------ index
cv = json.load(open(OUT + 'canvas.json'))
cv['pages'] = [{'id': 'v4', 'name': 'V4 · animés, à deux'}] + [p for p in cv['pages'] if p['id'] != 'v4']
cv['launch'] = {'view': 'canvas', 'page': 'v4'}
new = [('Duo.dc.html', 0, 'Stickers à deux (essaie)', True), ('AnimDuos.dc.html', 1440, 'Les cinq premiers duos', False), ('AnimJeune.dc.html', 2880, 'Parler jeune : 20 stickers animés', False), ('AnimCalins.dc.html', 4320, 'Étreintes et arcs-en-ciel', False), ('AnimTemps.dc.html', 5760, 'Comptes à rebours et trajets', False)]
for f, x, t, inter in new:
    cv['boards'][f] = {'x': x, 'y': 0, 'w': 1360, 'h': H[f], 'title': t, 'page': 'v4'}
    if inter: cv['boards'][f]['is_interactive'] = True
cv['order'] = [k for k in cv['order'] if k not in [n[0] for n in new]] + [n[0] for n in new]
json.dump(cv, open(OUT + 'canvas.json', 'w'), ensure_ascii=False)
import os
print(json.dumps(cv['pages'], ensure_ascii=False), cv['launch'], {n[0]: os.path.getsize(OUT + n[0]) // 1024 for n in new})
