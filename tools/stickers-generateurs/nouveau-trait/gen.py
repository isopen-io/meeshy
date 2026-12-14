import json, html
M=json.load(open('meta.json')); B=open('blobs.txt').read().split()
for m,b in zip(M,B): m['blob']=b
remap={'colere':'humeur','salut':'quotidien'}
CATS=[('bagarre','La bagarre','Coquards, bosses et nuages de poussière.'),('couple','Le couple','Scènes de ménage, bouderies et réconciliations.'),('toilettes','Aux toilettes','Le seul endroit où l’on est enfin tranquille. Ou pas.'),('vol','En plein vol','Des colibris : ça vole vite, ça freine mal.'),('caricature','Caricatures','Les traits forcés : la diva, le costaud, le flemmard.'),('humeur','Humeurs','Rire, choc, gêne, rage, sommeil.'),('amour','Amour','Cœurs dans les yeux, bisous, câlins.'),('chagrin','Chagrin','Cœur brisé, torrents, nuage perso.'),('bouffe','La bouffe','Le bec-aiguille sert enfin à quelque chose.'),('quotidien','Le quotidien','Selfie, douche, fête, coucou, bonne nuit.')]
MOOD={'defi':'défi','jalousie':'jalousie','compassion':'compassion','nostalgie':'nostalgie','coquin':'coquin','douleur':'douleur','colere':'colère','boude':'boude','tendresse':'tendresse','tranquille':'tranquille','panique':'panique','urgence':'urgence','fonce':'fonce','ouch':'ouch','fier':'fier','amour':'amour','gene':'gêne','flemme':'flemme','fatigue':'fatigue','stress':'stress','rire':'rire','chagrin':'chagrin','tristesse':'tristesse','rage':'rage','morose':'morose','surprise':'surprise','gourmand':'gourmand','joie':'joie','fete':'fête','malade':'malade','agace':'agacé'}
WHO={'mee':'Mee','meo':'Meo','duo':'Mee & Meo'}
REN={'net':('net','#e6fbf4','#0b6a5c'),'pinceau':('pinceau','#fff4dc','#7a4a00'),'cartoon':('cartoon','#e3ecff','#1d3fa8'),'synthese':('synthèse','#f1e6ff','#5b21b6')}
e=html.escape
def card(m):
    kw=' · '.join(m['kw'][:5])
    return f'''<figure style="margin: 0; width: 200px; display: flex; flex-direction: column; gap: 6px"><div style="width: 200px; height: 200px; border-radius: 22px; background: #ffffff; border: 1px solid #e7e3f6; display: flex; align-items: center; justify-content: center"><img src="/_blob/{m['blob']}" alt="{e(m['title'])}, sticker animé de {WHO[m['who']]}" style="width: 184px; height: 184px; display: block"></div><figcaption style="display: flex; flex-direction: column; gap: 4px"><span style="font-weight: 800; font-size: 16px; line-height: 20px">{e(m['title'])}</span><span style="display: flex; gap: 6px; flex-wrap: wrap"><span style="font-size: 12px; font-weight: 800; padding: 2px 8px; border-radius: 10px; background: #e6fbf4; color: #0b6a5c">{WHO[m['who']]}</span><span style="font-size: 12px; font-weight: 800; padding: 2px 8px; border-radius: 10px; background: #fde8ee; color: #a3123a">{MOOD.get(m['mood'],m['mood'])}</span><span style="font-size: 12px; font-weight: 800; padding: 2px 8px; border-radius: 10px; background: {REN[m['rendu']][1]}; color: {REN[m['rendu']][2]}">{REN[m['rendu']][0]}</span></span><span style="font-size: 12.5px; line-height: 17px; color: #555178">{e(kw)}</span></figcaption></figure>'''
parts=[]
H=56
parts.append('''<header style="display: flex; flex-direction: column; gap: 12px"><span style="font-size: 15px; font-weight: 800; letter-spacing: 1px; text-transform: uppercase; color: #0f766e">Proposition · 7 décembre</span><h1 style="margin: 0; font-family: 'Baloo 2', sans-serif; font-weight: 800; font-size: 56px; line-height: 60px">Mee et Meo, fait main</h1><p style="margin: 0; font-size: 19px; line-height: 28px; max-width: 1120px; color: #3d3a66">Les deux colibris redessinés avec le moteur fait main : corps dodu tracé au pinceau, bec-aiguille qui porte l’expression, ailes floues de colibri qui battent. On garde ce qui les fait reconnaître (la crête rose en boucle de Mee, les trois plumes violettes de Meo, la queue orange de Meo, le cœur sur le ventre) et on lâche le cercle parfait. 83 scènes animées en deux lots, chacune avec son humeur, sa catégorie et ses mots-clés. Le rendu change selon la catégorie : trait net cartoon pour le registre comic (bagarre, couple, toilettes, vol), image de synthèse pour les caricatures, pinceau pour les émotions.</p></header>''')
H+=20+60+12+12+3*28+40

M2=json.load(open('meta2.json')); B2=open('blobs2.txt').read().split()
for m,b in zip(M2,B2): m['blob']=b
CATS2=[('bagarre','Bagarres et conflits','Coups de bec, plumes arrachées, oreillers, K.O.'),('bouderie','Bouderies','Au coin, porte claquée, silence radio, chacun son bout du canapé.'),('jalousie','Jalousie','Vert de jalousie, téléphone espionné, la fleur d’un autre.'),('tristesse','Tristesse','Pluie à la fenêtre, banc vide, pot de glace, la photo.'),('depart','Départs et bagages','La valise claquée, « Reviens… », et le départ en vacances.'),('soin','Soins et compassion','L’un s’occupe de l’autre : maladie, fièvre, bobo, larmes, pluie, froid.'),('attention','Petites attentions','Le café au lit, la fleur, sans raison.'),('amour','Amour','Dormir collés, le slow, la demande.'),('coquin','Coquin','Suggestif, jamais explicite : clin d’œil, bisous, couette, plumes qui volent.')]
parts.append('''<section style="display: flex; flex-direction: column; gap: 10px; padding: 28px 32px; border-radius: 26px; background: #1c1941; color: #ffffff"><span style="font-size: 15px; font-weight: 800; letter-spacing: 1px; text-transform: uppercase; color: #7ff0c8">Lot 2 · 8 décembre</span><h2 style="margin: 0; font-family: 'Baloo 2', sans-serif; font-weight: 800; font-size: 40px; line-height: 46px">En action, au trait net</h2><p style="margin: 0; font-size: 18px; line-height: 27px; max-width: 1100px; color: #e4e0f5">42 scènes dans un nouveau rendu « net » : contour lisse d’épaisseur constante, volume en dégradé doux, reflet sur la tête, plus aucun tremblé. Bagarres, bouderies, jalousie, tristesse, départs, soins et compassion, amour, et scènes coquines suggestives. Aperçus filmés en plus haute définition.</p></section>''')
H+=40+28*2+20+10+46+10+2*27+40
for cid,title,note in CATS2:
    items=[m for m in M2 if m['cat']==cid]
    rows=(len(items)+5)//6
    parts.append(f'''<section style="display: flex; flex-direction: column; gap: 14px"><div style="display: flex; align-items: baseline; gap: 14px"><h2 style="margin: 0; font-family: 'Baloo 2', sans-serif; font-weight: 800; font-size: 32px; line-height: 40px; white-space: nowrap">{e(title)}</h2><span style="font-size: 15px; font-weight: 800; color: #0f766e; white-space: nowrap">{len(items)} stickers</span><span style="font-size: 15px; color: #555178">{e(note)}</span></div><div style="display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 28px 16px">{''.join(card(m) for m in items)}</div></section>''')
    H+=40+40+14+rows*310+(rows-1)*28
parts.append('''<section style="display: flex; flex-direction: column; gap: 6px; padding-top: 12px; border-top: 2px solid #e4e0f5"><span style="font-size: 15px; font-weight: 800; letter-spacing: 1px; text-transform: uppercase; color: #0f766e">Lot 1 · 7 décembre</span><span style="font-family: 'Baloo 2', sans-serif; font-weight: 800; font-size: 34px; line-height: 40px">Le redessin, et trois rendus</span></section>''')
H+=40+12+6+20+40
parts.append('''<section style="display: flex; gap: 32px; align-items: flex-start"><div style="display: flex; flex-direction: column; gap: 10px; width: 420px"><h2 style="margin: 0; font-family: 'Baloo 2', sans-serif; font-weight: 800; font-size: 28px; line-height: 36px">Avant</h2><div style="width: 420px; height: 300px; border-radius: 22px; background: #ffffff; border: 1px solid #e7e3f6; display: flex; align-items: center; justify-content: center; overflow: hidden"><img src="/_blob/a80c1a74561f310eae75cdb98e9ee771" alt="Les Mee et Meo actuels, ronds et géométriques" style="width: 400px; height: 100px; object-fit: contain"></div><p style="margin: 0; font-size: 15px; line-height: 22px; color: #555178">Les 264 stickers actuels : cercle parfait, dégradés, symétrie. Mignons, mais figés.</p></div><div style="display: flex; flex-direction: column; gap: 10px; width: 828px"><h2 style="margin: 0; font-family: 'Baloo 2', sans-serif; font-weight: 800; font-size: 28px; line-height: 36px">Après : la planche d’expressions</h2><div style="width: 828px; height: 300px; border-radius: 22px; background: #ffffff; border: 1px solid #e7e3f6; display: flex; align-items: center; justify-content: center; overflow: hidden"><img src="/_blob/b6410b17033bf249f1f5fd22437ef000" alt="Planche animée des nouvelles expressions de Mee et Meo" style="width: 828px; height: 276px; object-fit: contain"></div><p style="margin: 0; font-size: 15px; line-height: 22px; color: #555178">Douze expressions de base, réutilisées par toutes les scènes : yeux, bec, sourcils, crête (droite, à plat, en feu), ailes (floues, levées, croisées), pattes.</p></div></section>''')
H+=32+36+10+300+10+44

CB=open('cmp-blobs.txt').read().split()
names=['La diva','Scène de ménage','In love','Plus de papier']
rows=[('Pinceau','trait à pression, tremblé, aquarelle : le plus doux, pour les émotions.'),('Cartoon','trait net et uniforme, aplats, ombre franche : le registre comic.'),('Synthèse','modelé, reflets, ailes translucides, gorge irisée, bec noir : le plus « réaliste ».')]
rh=''
for r,(t,n) in enumerate(rows):
    cells=''.join(f'<figure style="margin: 0; display: flex; flex-direction: column; gap: 6px; align-items: center"><div style="width: 200px; height: 200px; border-radius: 22px; background: #ffffff; border: 1px solid #e7e3f6; display: flex; align-items: center; justify-content: center"><img src="/_blob/{CB[r*4+k]}" alt="{names[k]}, rendu {t}" style="width: 184px; height: 184px; display: block"></div><figcaption style="font-size: 13px; font-weight: 700; color: #555178">{names[k]}</figcaption></figure>' for k in range(4))
    rh+=f'<div style="display: flex; gap: 24px; align-items: center"><div style="width: 300px; display: flex; flex-direction: column; gap: 6px"><span style="font-family: \'Baloo 2\', sans-serif; font-weight: 800; font-size: 26px; line-height: 32px">{t}</span><span style="font-size: 15px; line-height: 22px; color: #555178">{n}</span></div><div style="display: flex; gap: 16px">{cells}</div></div>'
parts.append(f'<section style="display: flex; flex-direction: column; gap: 18px"><div style="display: flex; align-items: baseline; gap: 14px"><h2 style="margin: 0; font-family: \'Baloo 2\', sans-serif; font-weight: 800; font-size: 32px; line-height: 40px; white-space: nowrap">Trois rendus, un seul moteur</h2><span style="font-size: 15px; color: #555178">La même scène, le même personnage, dessinés trois façons. Le rendu se choisit par catégorie, voire par sticker.</span></div>{rh}</section>')
H+=40+18+3*(230+18)
for cid,title,note in CATS:
    items=[m for m in M if remap.get(m['cat'],m['cat'])==cid]
    rows=(len(items)+5)//6
    parts.append(f'''<section style="display: flex; flex-direction: column; gap: 14px"><div style="display: flex; align-items: baseline; gap: 14px"><h2 style="margin: 0; font-family: 'Baloo 2', sans-serif; font-weight: 800; font-size: 32px; line-height: 40px; white-space: nowrap">{e(title)}</h2><span style="font-size: 15px; font-weight: 800; color: #0f766e; white-space: nowrap">{len(items)} stickers</span><span style="font-size: 15px; color: #555178">{e(note)}</span></div><div style="display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 28px 16px">{''.join(card(m) for m in items)}</div></section>''')
    H+=40+40+14+rows*310+(rows-1)*28
parts.append('''<section style="display: flex; flex-direction: column; gap: 10px; padding: 24px 28px; border-radius: 22px; background: #ffffff; border: 1px solid #e7e3f6"><h2 style="margin: 0; font-family: 'Baloo 2', sans-serif; font-weight: 800; font-size: 26px; line-height: 34px">Poids et format</h2><p style="margin: 0; font-size: 16px; line-height: 25px; color: #3d3a66">Chaque scène est un SVG animé en CSS, boucle de 2,25 s : en médiane 5 Ko compressé en cartoon et en synthèse, 7 Ko au pinceau (12 Ko au pire), donc du même ordre que les stickers actuels et transposable en .lottie pour iOS par le même chemin. Les WebP de cette planche (100 à 150 Ko à 200 px) ne servent qu’à l’aperçu. Chaque sticker porte un identifiant, un personnage, une humeur, une catégorie et des mots-clés, prêts pour la suggestion par contexte.</p></section>''')
H+=32+24+34+10+75+24+56
body=f'''<div style="width: 1360px; box-sizing: border-box; padding: 56px 48px 56px; background: #f7f5ff; font-family: Nunito, sans-serif; color: #1c1941; display: flex; flex-direction: column; gap: 40px">'''+'\n'.join(parts)+'</div>'
H=int(H*1.04)
doc=f'''<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<title>Mee et Meo fait main</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
<link href="https://fonts.googleapis.com/css2?family=Baloo+2:wght@700;800&amp;family=Nunito:wght@400;600;700;800&amp;display=swap" rel="stylesheet">
<style>
body{{margin:0}}
a{{color:#0f766e}}a:hover{{color:#115e59}}
</style>
</helmet>
{body}
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{{"$preview":{{"width":1360,"height":{H}}}}}'>
class Component extends DCLogic {{
renderVals() {{
return {{}};
}}
}}
</script>
</body>
</html>
'''
open('/home/user/mfm-canvas/project/Main.dc.html','w').write(doc)
idx={"v":3,"createdOnFiles":{"v":1,"at":"2026-12-07T23:20:00Z"},"title":"Mee et Meo fait main","launch":{"view":"canvas"},"pages":[],"boards":{"Main.dc.html":{"x":0,"y":0,"w":1360,"h":H,"title":"Mee et Meo, fait main · 83 scènes"}},"order":["Main.dc.html"],"notes":{},"designSystems":[]}
json.dump(idx,open('/home/user/mfm-canvas/project/canvas.json','w'),ensure_ascii=False)
print(H, len(doc))
