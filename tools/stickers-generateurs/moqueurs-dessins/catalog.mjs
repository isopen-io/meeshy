import { INK, MOODS, face, fx, g, heart, star, sparkle, svg, esc } from './kit.mjs';
const O = (d,fill,extra='') => `<path d="${d}" fill="${fill}" stroke="${INK}" stroke-width="3" stroke-linejoin="round" ${extra}/>`;
const C = (cx,cy,r,fill) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${fill}" stroke="${INK}" stroke-width="3"/>`;
const E = (cx,cy,rx,ry,fill) => `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="${fill}" stroke="${INK}" stroke-width="3"/>`;
const R = (x,y,w,h,r,fill) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" stroke="${INK}" stroke-width="3"/>`;

/* OBJECTS: body svg, face center, face scale, box [l,t,r], category, keywords */
export const OBJECTS = [
 { k:'pizza', n:'Pizza', cat:'bouffe', kw:['pizza','manger','resto','faim','soirée'], body:`${O('M100 182 L40 52 Q100 28 160 52 Z','#fcd34d')}${O('M40 52 Q100 28 160 52 L154 66 Q100 44 46 66Z','#f59e0b')}<circle cx="78" cy="76" r="8" fill="#ef4444"/><circle cx="122" cy="82" r="7" fill="#ef4444"/><circle cx="100" cy="140" r="6" fill="#ef4444"/>`, f:[100,100,1], box:[44,40,156] },
 { k:'croissant', n:'Croissant', cat:'bouffe', kw:['croissant','petit-déj','matin','boulangerie','café'], body:`${O('M24 128 Q30 60 100 56 Q170 60 176 128 Q150 112 136 132 Q120 110 100 112 Q80 110 64 132 Q50 112 24 128Z','#f6b26b')}<path d="M64 132 Q70 96 84 70 M136 132 Q130 96 116 70" fill="none" stroke="#b45309" stroke-width="3" stroke-linecap="round"/>`, f:[100,86,.9], box:[30,56,170] },
 { k:'avocat', n:'Avocat', cat:'bouffe', kw:['avocat','healthy','toast','brunch'], body:`${O('M100 18 C140 18 162 80 162 120 C162 162 134 186 100 186 C66 186 38 162 38 120 C38 80 60 18 100 18Z','#4d7c0f')}${O('M100 34 C132 34 148 86 148 120 C148 154 128 172 100 172 C72 172 52 154 52 120 C52 86 68 34 100 34Z','#d9f99d','stroke-width="0"')}${C(100,136,22,'#92400e')}`, f:[100,86,.95], box:[44,24,156] },
 { k:'cafe', n:'Café', cat:'bouffe', kw:['café','matin','pause','boulot','réveil','thé'], body:`${O('M150 92 q30 0 28 26 q-2 26 -32 22','none','stroke-width="7"')}${O('M40 70 H156 L146 172 Q144 184 132 184 H64 Q52 184 50 172 Z','#fff7ed')}${O('M40 70 H156 L153 92 H43Z','#7c2d12')}`, f:[98,124,1], box:[44,60,156] },
 { k:'donut', n:'Donut', cat:'bouffe', kw:['donut','sucré','gourmand','goûter'], body:`${C(100,104,76,'#f6b26b')}${O('M30 98 Q34 34 100 30 Q166 34 170 98 Q160 120 140 108 Q122 128 100 114 Q78 128 60 108 Q40 120 30 98Z','#f472b6')}${C(100,104,16,'#fff')}<path d="M62 60 l8 4 M128 52 l6 7 M146 84 l8 -2 M80 44 l3 7" stroke="#fff" stroke-width="4" stroke-linecap="round"/>`, f:[100,140,.8], box:[30,30,170] },
 { k:'burger', n:'Burger', cat:'bouffe', kw:['burger','fast-food','faim','miam'], body:`${O('M30 92 Q32 30 100 28 Q168 30 170 92Z','#f59e0b')}${O('M26 104 Q60 92 100 104 Q140 92 174 104 L170 112 H30Z','#84cc16')}${R(30,110,140,22,10,'#7c2d12')}${O('M30 136 H170 Q170 172 100 174 Q30 172 30 136Z','#f59e0b')}<path d="M70 52 l4 2 M110 44 l4 3 M134 62 l4 1" stroke="#fef3c7" stroke-width="4" stroke-linecap="round"/>`, f:[100,64,.75], box:[30,28,170] },
 { k:'glace', n:'Glace', cat:'bouffe', kw:['glace','été','chaud','dessert','vacances'], body:`${O('M64 104 L100 190 L136 104Z','#f6b26b')}${C(100,78,46,'#f9a8d4')}<path d="M70 110 l12 14 M96 108 l16 22 M120 108 l8 10" stroke="#b45309" stroke-width="2.4"/>`, f:[100,76,.85], box:[54,32,146] },
 { k:'ramen', n:'Ramen', cat:'bouffe', kw:['ramen','soupe','asiatique','dîner','faim'], body:`${O('M24 96 H176 Q172 172 100 176 Q28 172 24 96Z','#ef4444')}${E(100,96,76,14,'#fde68a')}<path d="M126 30 L150 92 M140 26 L160 90" stroke="${INK}" stroke-width="5" stroke-linecap="round"/><path d="M40 160 q60 14 120 0" stroke="#fff" stroke-width="4" fill="none" opacity=".6"/>`, f:[100,130,.9], box:[30,70,170] },
 { k:'nuage', n:'Nuage', cat:'meteo', kw:['nuage','gris','temps','pluie','bof'], body:O('M40 150 a30 30 0 0 1 6 -58 a40 40 0 0 1 76 -18 a34 34 0 0 1 50 34 a28 28 0 0 1 -10 42Z','#f1f5f9'), f:[104,118,1], box:[30,60,170] },
 { k:'soleil', n:'Soleil', cat:'meteo', kw:['soleil','beau temps','été','chaud','plage','bonjour'], body:`<g class="sp">${[...Array(10)].map((_,i)=>`<path d="M100 100 L${100+Math.cos(i*Math.PI/5)*92} ${100+Math.sin(i*Math.PI/5)*92}" stroke="#f59e0b" stroke-width="10" stroke-linecap="round"/>`).join('')}</g>${C(100,100,58,'#fde047')}`, f:[100,96,1], box:[42,42,158] },
 { k:'lune', n:'Lune', cat:'temps', kw:['nuit','bonne nuit','dodo','soir','lune'], body:`${O('M128 22 A80 80 0 1 0 178 130 A62 62 0 1 1 128 22Z','#fde68a')}${C(70,140,6,'#fcd34d')}${C(92,168,4,'#fcd34d')}`, f:[86,104,.9], box:[30,30,170] },
 { k:'goutte', n:'Goutte', cat:'meteo', kw:['pluie','eau','larme','soif','piscine'], body:O('M100 16 C120 60 160 96 160 132 A60 60 0 0 1 40 132 C40 96 80 60 100 16Z','#7dd3fc'), f:[100,128,1], box:[44,40,156] },
 { k:'coeur', n:'Cœur', cat:'message', kw:['amour','cœur','je t’aime','love','bisous'], body:O('M100 180 C10 120 26 40 74 36 C90 34 98 44 100 56 C102 44 110 34 126 36 C174 40 190 120 100 180Z','#f43f5e'), f:[100,98,1], box:[24,36,176] },
 { k:'etoile', n:'Étoile', cat:'message', kw:['bravo','star','top','succès','génial'], body:O((()=>{const p=[...Array(10)].map((_,i)=>{const a=Math.PI/5*i-Math.PI/2,r=i%2?40:90;return `${(100+Math.cos(a)*r).toFixed(1)} ${(108+Math.sin(a)*r).toFixed(1)}`});return 'M'+p.join(' L')+'Z'})(),'#fbbf24','stroke-linejoin="round"'), f:[100,112,.85], box:[20,20,180] },
 { k:'telephone', n:'Téléphone', cat:'message', kw:['message','appel','téléphone','réponds','texto','vu'], body:`${R(52,16,96,172,20,'#1e1b4b')}${R(60,30,80,140,10,'#c7d2fe')}<circle cx="100" cy="178" r="4" fill="#fff"/>`, f:[100,96,.85], box:[52,16,148] },
 { k:'batterie', n:'Batterie', cat:'temps', kw:['batterie','fatigué','épuisé','crevé','plus de jus'], body:`${R(36,56,128,92,16,'#e5e7eb')}${R(164,84,12,36,4,'#9ca3af')}<rect x="46" y="66" width="30" height="72" rx="6" fill="#ef4444"/>`, f:[112,100,.9], box:[36,56,164] },
 { k:'horloge', n:'Réveil', cat:'temps', kw:['heure','retard','réveil','vite','temps','dans 5 min'], body:`${C(56,40,16,'#f87171')}${C(144,40,16,'#f87171')}${C(100,108,72,'#fff')}<path d="M60 178 l-10 12 M140 178 l10 12" stroke="${INK}" stroke-width="6" stroke-linecap="round"/>`, f:[100,108,1], box:[28,36,172] },
 { k:'maison', n:'Maison', cat:'lieu', kw:['maison','chez moi','rentré','home','canapé'], body:`${O('M28 96 L100 28 L172 96Z','#ef4444')}${R(42,92,116,92,6,'#fde68a')}${R(130,40,18,34,2,'#ef4444')}`, f:[100,132,.9], box:[30,40,170] },
 { k:'avion', n:'Avion', cat:'lieu', kw:['avion','voyage','vacances','aéroport','départ','vol'], body:`${O('M20 110 Q100 70 186 96 Q192 110 180 118 Q100 136 20 110Z','#e0f2fe')}${O('M96 98 L70 40 H88 L130 98Z','#38bdf8')}${O('M98 120 L80 168 H96 L130 120Z','#38bdf8')}${O('M30 106 L18 76 H32 L50 104Z','#38bdf8')}`, f:[150,104,.6], box:[20,60,186] },
 { k:'pin', n:'Épingle', cat:'lieu', kw:['ici','lieu','adresse','rendez-vous','localisation','je suis là'], body:`${O('M100 190 C60 130 40 104 40 78 A60 60 0 0 1 160 78 C160 104 140 130 100 190Z','#f43f5e')}`, f:[100,80,1], box:[40,20,160] },
 { k:'valise', n:'Valise', cat:'lieu', kw:['valise','voyage','départ','week-end','vacances'], body:`${O('M76 50 V30 H124 V50','none','stroke-width="7"')}${R(30,48,140,130,18,'#a78bfa')}<path d="M70 48 v130 M130 48 v130" stroke="${INK}" stroke-width="3"/>`, f:[100,108,.9], box:[30,40,170] },
 { k:'cactus', n:'Cactus', cat:'humeur', kw:['piquant','grognon','touche pas','désert','chaud'], body:`${O('M100 20 Q124 20 124 46 V150 H76 V46 Q76 20 100 20Z','#4ade80')}${O('M76 96 H58 Q46 96 46 84 V62 Q46 54 54 54 Q62 54 62 62 V80 H76','#4ade80')}${O('M124 110 H142 Q154 110 154 98 V76 Q154 68 146 68 Q138 68 138 76 V94 H124','#4ade80')}${O('M60 150 H140 L130 186 H70Z','#f97316')}`, f:[100,80,.75], box:[46,20,154] },
 { k:'fantome', n:'Fantôme', cat:'humeur', kw:['ghosté','fantôme','disparu','halloween','vu sans réponse'], body:O('M40 180 V92 A60 60 0 0 1 160 92 V180 L140 164 L120 180 L100 164 L80 180 L60 164Z','#f8fafc'), f:[100,96,1], box:[40,32,160] },
 { k:'bombe', n:'Bombe', cat:'humeur', kw:['bombe','explose','énervé','attention','dinguerie'], body:`${C(96,118,64,'#334155')}${R(84,40,28,18,4,'#64748b')}<path d="M110 40 q14 -24 34 -16" fill="none" stroke="#92400e" stroke-width="5" stroke-linecap="round"/><g class="x">${sparkle(148,22,12,'#f97316')}</g>`, f:[96,120,1], box:[32,40,160] },
];

/* ANIMALS: round heads with ears */
export const ANIMALS = [
 { k:'chat', n:'Chat', fill:'#fdba74', ears:`<path d="M42 70 L50 20 L88 50Z M158 70 L150 20 L112 50Z" fill="#fdba74" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/>`, extra:`<path d="M30 116 h-18 M30 126 h-16 M170 116 h18 M170 126 h16" stroke="${INK}" stroke-width="2.4" stroke-linecap="round"/>` },
 { k:'chien', n:'Chien', fill:'#e7c9a9', ears:`<path d="M46 56 Q14 64 22 120 Q40 120 54 92Z M154 56 Q186 64 178 120 Q160 120 146 92Z" fill="#92400e" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/>`, extra:'' },
 { k:'ours', n:'Ours', fill:'#b45309', ears:`${C(52,52,20,'#b45309')}${C(148,52,20,'#b45309')}`, extra:`<ellipse cx="100" cy="134" rx="30" ry="22" fill="#fde68a" opacity=".9"/>` },
 { k:'grenouille', n:'Grenouille', fill:'#86efac', ears:`${C(64,52,26,'#86efac')}${C(136,52,26,'#86efac')}`, extra:'' },
 { k:'lapin', n:'Lapin', fill:'#f5f5f4', ears:`<path d="M60 70 Q44 4 72 6 Q92 10 86 64Z M140 70 Q156 4 128 6 Q108 10 114 64Z" fill="#f5f5f4" stroke="${INK}" stroke-width="3"/><path d="M68 54 Q60 20 72 18 M132 54 Q140 20 128 18" stroke="#fda4af" stroke-width="7" stroke-linecap="round" fill="none"/>`, extra:'' },
 { k:'pingouin', n:'Pingouin', fill:'#1e293b', ears:'', extra:`<ellipse cx="100" cy="124" rx="52" ry="50" fill="#f8fafc"/><path d="M92 132 l8 8 l8 -8z" fill="#f59e0b"/>` },
 { k:'panda', n:'Panda', fill:'#ffffff', ears:`${C(50,50,20,'#1f2937')}${C(150,50,20,'#1f2937')}`, extra:`<ellipse cx="74" cy="106" rx="18" ry="22" fill="#1f2937" transform="rotate(-20 74 106)"/><ellipse cx="126" cy="106" rx="18" ry="22" fill="#1f2937" transform="rotate(20 126 106)"/>` },
 { k:'poulpe', n:'Poulpe', fill:'#c084fc', ears:'', extra:'', tentacles:true },
];

/* MOCHI: blob character, colored per mood */
const MOCHI_TINT = { joie:'#fde047', amour:'#f9a8d4', rage:'#f87171', tristesse:'#93c5fd', 'coeur-brise':'#fda4af', morose:'#cbd5e1', fatigue:'#c4b5fd', faim:'#fdba74', surprise:'#a5f3fc', peur:'#d9f99d', fete:'#f0abfc', cool:'#5eead4' };

/* TYPO stickers */
export const WORDS = [
 ['MDR','joie',['mdr','lol','haha','drôle','mort de rire']],['PTDR','joie',['ptdr','mdr','hilarant']],['HAHA','joie',['haha','rire','lol']],['OUI !','joie',['oui','ok','d’accord','yes']],['YES','fete',['yes','gagné','trop bien','enfin']],['ENFIN','fete',['enfin','fini','victoire','vendredi']],['BRAVO','fete',['bravo','félicitations','champion','réussi']],['TROP BIEN','joie',['génial','super','trop bien','top']],
 ['GRRR','rage',['grr','énervé','colère','rage','marre']],['NON.','rage',['non','jamais','refus','stop']],['STOP','rage',['stop','arrête','assez','basta']],['J’EN AI MARRE','rage',['marre','ras le bol','saoulé','fatigué de']],['PFFF','morose',['pff','bof','lassé','ennui']],['BOF','morose',['bof','mouais','moyen','pas terrible']],['LUNDI…','morose',['lundi','reprise','boulot','semaine']],['MOUAIS','morose',['mouais','pas convaincu','bof']],
 ['SNIF','tristesse',['snif','triste','pleure','larme','peine']],['ÇA VA PAS','tristesse',['ça va pas','mal','déprime','dur']],['TU ME MANQUES','tristesse',['manque','loin','pense à toi','reviens']],['CÂLIN ?','tristesse',['câlin','réconfort','besoin','console']],['C’EST FINI','coeur-brise',['rupture','fini','quitté','ex','plaqué']],['GHOSTÉ·E','coeur-brise',['ghost','vu','pas de réponse','silence']],['AÏE','coeur-brise',['aïe','ouille','mal','cœur brisé']],['NEXT','cool',['next','suivant','passer à autre chose','tant pis']],
 ['JE T’AIME','amour',['je t’aime','amour','love','chéri','mon cœur']],['BISOUS','amour',['bisous','bisou','kiss','smack']],['LOVE','amour',['love','amour','crush','adore']],['CRUSH','amour',['crush','béguin','date','rencard']],['MIAM','faim',['miam','délicieux','bon','manger']],['J’AI FAIM','faim',['faim','manger','dîner','déjeuner','on mange']],['À TABLE !','faim',['à table','dîner','repas','prêt']],['APÉRO ?','fete',['apéro','verre','soirée','bière','vendredi']],
 ['DODO','fatigue',['dodo','dormir','bonne nuit','lit','sieste']],['CREVÉ·E','fatigue',['crevé','épuisé','fatigué','KO']],['CAFÉ !!!','fatigue',['café','réveil','matin','besoin de café']],['OUPS','surprise',['oups','pardon','bêtise','erreur']],['QUOI ?!','surprise',['quoi','hein','sérieux','pardon ?']],['WOW','surprise',['wow','incroyable','dingue','waouh']],['OMG','surprise',['omg','oh mon dieu','choc']],['AU SECOURS','peur',['secours','help','sos','peur','panique']],
 ['J’ARRIVE','cool',['j’arrive','en route','bientôt','2 min']],['EN RETARD','peur',['retard','en retard','désolé','bouchons']],['MERCI !','joie',['merci','thanks','gentil','cool']],['DÉSOLÉ·E','tristesse',['désolé','pardon','excuse','sorry']],['COURAGE','cool',['courage','force','tu vas y arriver','examen']],['CHILL','cool',['chill','tranquille','zen','repos','détente']],['HÂTE !','fete',['hâte','impatient','bientôt','vivement']],['BONNE NUIT','fatigue',['bonne nuit','dors bien','à demain']],
];
const WORD_STYLE = { joie:['#fde047','#f59e0b'], fete:['#f0abfc','#c026d3'], rage:['#f87171','#b91c1c'], morose:['#cbd5e1','#475569'], tristesse:['#93c5fd','#1d4ed8'], 'coeur-brise':['#fda4af','#be123c'], cool:['#5eead4','#0f766e'], amour:['#f9a8d4','#be185d'], faim:['#fdba74','#c2410c'], fatigue:['#c4b5fd','#6d28d9'], surprise:['#a5f3fc','#0e7490'], peur:['#d9f99d','#4d7c0f'] };

/* BADGES: Instants (time / place / weather), dynamic text */
export const BADGES = [
 ['Il est 20h','temps',['heure','ce soir','20h','rendez-vous'],'clock'],['Dans 5 min','temps',['5 min','bientôt','j’arrive','attends'],'clock'],['Ce soir ?','temps',['ce soir','soirée','dispo','sortir'],'moon'],['Bon week-end','temps',['week-end','vendredi','repos'],'sun'],['Bonjour !','temps',['bonjour','matin','salut','hello'],'sun'],['Bonne nuit','temps',['bonne nuit','dodo','soir'],'moon'],['Vendredi !','temps',['vendredi','enfin','week-end'],'spark'],['Lundi matin','temps',['lundi','matin','reprise'],'cloud'],
 ['Je suis là','lieu',['ici','arrivé','je suis là','devant'],'pin'],['En route','lieu',['en route','j’arrive','trajet','voiture'],'car'],['À la maison','lieu',['maison','rentré','chez moi'],'home'],['Au bureau','lieu',['bureau','boulot','travail','réunion'],'brief'],['À la plage','lieu',['plage','mer','vacances','soleil'],'wave'],['Au resto','lieu',['resto','dîner','manger','restaurant'],'fork'],['À la salle','lieu',['sport','salle','muscu','courir'],'bolt'],['En vacances','lieu',['vacances','voyage','congés','avion'],'plane'],
 ['Il pleut','meteo',['pluie','il pleut','parapluie','gris'],'rain'],['Grand soleil','meteo',['soleil','beau','chaud','été'],'sun'],['Canicule','meteo',['canicule','chaud','étouffe','35°'],'fire'],['Il neige','meteo',['neige','froid','hiver','ski'],'snow'],['Orage','meteo',['orage','tonnerre','éclair'],'bolt'],['Brouillard','meteo',['brouillard','gris','on voit rien'],'cloud'],['Grand froid','meteo',['froid','gel','glacial','-5°'],'snow'],['Arc-en-ciel','meteo',['arc-en-ciel','après la pluie','espoir'],'rainbow'],
];

/* GLYPHS */
export const GLYPHS = [
 ['Cœur','amour',['cœur','amour','love'],`${heart(100,100,52)}`,'beat'],
 ['Cœur brisé','coeur-brise',['cœur brisé','rupture','triste'],`<g class="xl"><path d="M100 168 C10 108 30 30 80 36 L94 70 L80 96 L104 124 Z" fill="#e11d48"/></g><g class="xrr"><path d="M100 168 C190 108 170 30 120 36 L104 70 L118 96 L104 124 Z" fill="#e11d48"/></g>`,'none'],
 ['Feu','fete',['feu','chaud','incroyable','fire'],`<path d="M100 186 C40 186 36 120 70 80 C72 110 88 112 90 100 C84 70 100 40 124 20 C120 60 168 80 160 132 C156 168 130 186 100 186Z" fill="#f97316"/><path d="M100 180 C76 180 70 150 86 126 C92 142 104 140 104 128 C116 140 132 156 120 172 C116 178 108 180 100 180Z" fill="#fde047"/>`,'tremble'],
 ['100','fete',['100','parfait','exactement','validé'],`<text x="100" y="128" text-anchor="middle" font-size="86" font-weight="900" font-style="italic" fill="#ef4444" font-family="system-ui,sans-serif">100</text><path d="M30 146 q70 14 140 -4 M36 160 q64 10 124 -4" stroke="#ef4444" stroke-width="7" fill="none" stroke-linecap="round"/>`,'pop'],
 ['Validé','joie',['ok','validé','check','fait','d’accord'],`<circle cx="100" cy="100" r="72" fill="#22c55e"/><path d="M64 102 l26 26 l48 -54" fill="none" stroke="#fff" stroke-width="16" stroke-linecap="round" stroke-linejoin="round"/>`,'pop'],
 ['Non','rage',['non','refus','faux','stop'],`<circle cx="100" cy="100" r="72" fill="#ef4444"/><path d="M70 70 l60 60 M130 70 l-60 60" stroke="#fff" stroke-width="16" stroke-linecap="round"/>`,'shake'],
 ['Étincelles','joie',['génial','magique','waouh'],`<g class="x">${sparkle(70,70,28)}${sparkle(140,110,22,'#f0abfc')}${sparkle(80,150,16,'#a5f3fc')}</g>`,'none'],
 ['Éclair','surprise',['éclair','vite','flash','énergie'],`<path d="M120 14 L48 112 H96 L78 188 L156 82 H106 Z" fill="#facc15" stroke="${INK}" stroke-width="4" stroke-linejoin="round"/>`,'pop'],
 ['Musique','fete',['musique','son','chanson','danse','concert'],`<path d="M80 40 L160 24 V138" fill="none" stroke="${INK}" stroke-width="10" stroke-linejoin="round"/><path d="M80 40 V156" stroke="${INK}" stroke-width="10"/><ellipse cx="64" cy="158" rx="22" ry="17" fill="#8b5cf6"/><ellipse cx="144" cy="140" rx="22" ry="17" fill="#ec4899"/>`,'dance'],
 ['Point d’interrogation','surprise',['quoi','question','hein','?'],`<text x="100" y="160" text-anchor="middle" font-size="170" font-weight="900" fill="#8b5cf6" font-family="system-ui,sans-serif">?</text>`,'wobble'],
 ['Point d’exclamation','surprise',['!','attention','important','urgent'],`<text x="100" y="164" text-anchor="middle" font-size="170" font-weight="900" fill="#ef4444" font-family="system-ui,sans-serif">!</text>`,'shake'],
 ['Pluie de cœurs','amour',['bisous','amour','tendresse'],`<g class="xr">${heart(60,120,16)}${heart(140,100,20,'#fb7185')}${heart(100,150,12,'#f9a8d4')}</g>${heart(100,80,26)}`,'beat'],
 ['Nuage d’orage','rage',['orage','énervé','colère','grr'],`<path d="M40 120 a28 28 0 0 1 6 -54 a38 38 0 0 1 72 -16 a32 32 0 0 1 46 32 a26 26 0 0 1 -10 38Z" fill="#475569"/><g class="x"><path d="M104 118 L84 152 H100 L92 184 L124 140 H106 Z" fill="#facc15"/></g>`,'shake'],
 ['Zzz','fatigue',['dodo','zzz','sommeil','nuit'],`<text x="40" y="160" font-size="80" font-weight="900" fill="#6366f1" font-family="system-ui,sans-serif">Z</text><text x="100" y="110" font-size="56" font-weight="900" fill="#818cf8" font-family="system-ui,sans-serif">z</text><text x="144" y="70" font-size="40" font-weight="900" fill="#a5b4fc" font-family="system-ui,sans-serif">z</text>`,'droop'],
 ['Fête','fete',['fête','anniversaire','yeah','bravo'],`<path d="M40 180 L80 60 L140 120 Z" fill="#f59e0b" stroke="${INK}" stroke-width="4" stroke-linejoin="round"/><g class="x">${[[120,40,'#f43f5e'],[160,70,'#22d3ee'],[150,30,'#a78bfa'],[176,110,'#34d399'],[100,20,'#fbbf24']].map(([x,y,c],i)=>`<rect x="${x}" y="${y}" width="12" height="18" rx="3" fill="${c}" transform="rotate(${i*40} ${x} ${y})"/>`).join('')}</g>`,'wobble'],
 ['Bouche bée','surprise',['choqué','sans voix','bouche bée'],`${face({eyes:'wide',mouth:'o'},100,90,2.2,16)}`,'pop'],
];

const mkMoodItem = (prefix, name, cat, kw, moodKey, scene, anim) => ({ id:`${prefix}`, title:name, cat, mood:moodKey, kw, scene, anim });

export function buildAll(){
  const items=[];
  const MOOD_KEYS = Object.keys(MOODS);
  // objects × 7 moods (pick per object a varied subset)
  const objMoods = ['joie','amour','rage','tristesse','fatigue','surprise','faim','fete','morose','coeur-brise','peur','cool'];
  OBJECTS.forEach((o,oi)=>{
    const set = [0,1,2,3,4,5].map(i=>objMoods[(oi*5+i*2)%objMoods.length]);
    const uniq=[...new Set(set)];
    uniq.forEach(mk=>{
      const m=MOODS[mk]; const [fx_,fy,fs]=o.f;
      const scene = `${g('b', `${o.body}${face(m.face,fx_,fy,fs*1.25,12)}`)}${fx(m.fx,o.box)}`;
      items.push({ id:`${o.k}-${mk}`, title:`${o.n} · ${m.label}`, family:'objets', cat:o.cat, mood:mk, kw:[...o.kw], scene, anim:m.anim });
    });
  });
  // animals × 6 moods
  ANIMALS.forEach((a,ai)=>{
    const set=[0,1,2,3,4,5].map(i=>MOOD_KEYS[(ai*3+i*2)%MOOD_KEYS.length]);
    [...new Set(set)].forEach(mk=>{
      const m=MOODS[mk];
      const head = a.tentacles
        ? `${[40,70,100,130,160].map((x,i)=>`<path d="M${x} 140 q${i%2?10:-10} 26 ${i%2?-6:6} 46" fill="none" stroke="${INK}" stroke-width="16" stroke-linecap="round"/><path d="M${x} 140 q${i%2?10:-10} 26 ${i%2?-6:6} 46" fill="none" stroke="${a.fill}" stroke-width="10" stroke-linecap="round"/>`).join('')}${O('M30 130 Q30 30 100 30 Q170 30 170 130 Q100 160 30 130Z',a.fill)}`
        : `${a.ears}${E(100,112,72,66,a.fill)}`;
      const scene = `${g('b', `${head}${a.extra}${face(m.face,100,a.tentacles?90:106,1.5,16)}`)}${fx(m.fx,[30,40,170])}`;
      items.push({ id:`${a.k}-${mk}`, title:`${a.n} · ${m.label}`, family:'bestioles', cat:'humeur', mood:mk, kw:[a.n.toLowerCase(), m.label.toLowerCase()], scene, anim:m.anim });
    });
  });
  // mochi × 12 moods × 2 shapes
  MOOD_KEYS.forEach(mk=>{
    const m=MOODS[mk];
    [['rond','M30 160 Q24 60 100 56 Q176 60 170 160 Q100 178 30 160Z'],['goutte','M100 30 C128 70 172 110 168 150 Q164 182 100 182 Q36 182 32 150 C28 110 72 70 100 30Z']].forEach(([shape,d])=>{
      const scene = `${g('b', `${O(d,MOCHI_TINT[mk])}<ellipse cx="72" cy="96" rx="14" ry="8" fill="#fff" opacity=".55"/>${face(m.face,100,shape==='rond'?112:126,1.6,17)}`)}${fx(m.fx,[34,60,166])}`;
      items.push({ id:`mochi-${shape}-${mk}`, title:`Mochi · ${m.label}`, family:'mochi', cat:'humeur', mood:mk, kw:[m.label.toLowerCase()], scene, anim:m.anim });
    });
  });
  // words
  WORDS.forEach(([w,mk,kw],i)=>{
    const [fill,dark]=WORD_STYLE[mk]; const lines = w.length>9 && w.includes(' ') ? [w.slice(0,w.lastIndexOf(' ')), w.slice(w.lastIndexOf(' ')+1)] : [w];
    const fsz = Math.min(64, Math.floor(300/Math.max(...lines.map(l=>l.length))) );
    const txt = lines.map((l,li)=>{ const y = 100 + (li-(lines.length-1)/2)*fsz*0.95 + fsz*0.34; return `<text x="100" y="${y}" text-anchor="middle" font-size="${fsz}" font-weight="900" font-family="'Baloo 2','Arial Rounded MT Bold',system-ui,sans-serif" fill="${dark}" stroke="${dark}" stroke-width="10" stroke-linejoin="round" transform="translate(3 4)">${esc(l)}</text><text x="100" y="${y}" text-anchor="middle" font-size="${fsz}" font-weight="900" font-family="'Baloo 2','Arial Rounded MT Bold',system-ui,sans-serif" fill="${fill}" stroke="${INK}" stroke-width="3" stroke-linejoin="round" paint-order="stroke">${esc(l)}</text>`; }).join('');
    const scene = `${g('b', txt, `rotate(${i%2?-5:4} 100 100)`)}${fx(MOODS[mk].fx,[24,52,176])}`;
    items.push({ id:`mot-${i}`, title:w, family:'mots', cat:'mots', mood:mk, kw, scene, anim:MOODS[mk].anim });
  });
  // badges
  const ICON = { clock:`${C(0,0,18,'#fff')}<path d="M0 0 V-10 M0 0 H8" stroke="${INK}" stroke-width="3" stroke-linecap="round"/>`, moon:`<path d="M6 -18 A18 18 0 1 0 18 6 A14 14 0 1 1 6 -18Z" fill="#fde68a" stroke="${INK}" stroke-width="3"/>`, sun:`${C(0,0,13,'#fde047')}${[...Array(8)].map((_,i)=>`<path d="M${Math.cos(i*Math.PI/4)*17} ${Math.sin(i*Math.PI/4)*17} L${Math.cos(i*Math.PI/4)*24} ${Math.sin(i*Math.PI/4)*24}" stroke="#f59e0b" stroke-width="4" stroke-linecap="round"/>`).join('')}`, spark:sparkle(0,0,20,'#f0abfc'), cloud:O('M-22 10 a10 10 0 0 1 2 -18 a14 14 0 0 1 26 -6 a12 12 0 0 1 16 14 a8 8 0 0 1 -4 10Z','#e2e8f0'), pin:O('M0 22 C-12 6 -16 0 -16 -6 A16 16 0 0 1 16 -6 C16 0 12 6 0 22Z','#f43f5e'), car:`${R(-24,-8,48,18,6,'#38bdf8')}${O('M-14 -8 L-8 -20 H8 L14 -8Z','#bae6fd')}${C(-12,12,6,'#1e293b')}${C(12,12,6,'#1e293b')}`, home:`${O('M-20 0 L0 -20 L20 0Z','#ef4444')}${R(-15,-2,30,22,3,'#fde68a')}`, brief:`${R(-20,-12,40,30,6,'#a16207')}${O('M-8 -12 v-6 h16 v6','none')}`, wave:`<path d="M-24 6 q6 -10 12 0 q6 10 12 0 q6 -10 12 0 q6 10 12 0" fill="none" stroke="#0ea5e9" stroke-width="5" stroke-linecap="round"/>${C(8,-12,8,'#fde047')}`, fork:`<path d="M-8 -20 V20 M-12 -20 V-8 q4 4 8 0 V-20" fill="none" stroke="${INK}" stroke-width="3"/><path d="M10 20 V-20 q8 8 0 20" fill="#cbd5e1" stroke="${INK}" stroke-width="3"/>`, bolt:`<path d="M6 -22 L-12 4 H0 L-6 22 L14 -4 H2 Z" fill="#facc15" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/>`, plane:O('M-24 4 L24 -10 L20 -2 L4 4 L10 18 L4 18 L-4 6 L-20 10Z','#e0f2fe'), rain:`${O('M-22 4 a10 10 0 0 1 2 -18 a14 14 0 0 1 26 -6 a12 12 0 0 1 16 14 a8 8 0 0 1 -4 10Z','#94a3b8')}<g class="xf"><path d="M-10 10 l-3 8 M2 12 l-3 8 M14 10 l-3 8" stroke="#3b82f6" stroke-width="3" stroke-linecap="round"/></g>`, fire:`<path d="M0 22 C-16 22 -18 4 -8 -6 C-6 2 -2 2 -2 -2 C-4 -12 2 -20 8 -24 C8 -12 18 -4 16 8 C14 18 8 22 0 22Z" fill="#f97316"/>`, snow:`<g class="sp">${[0,60,120].map(r=>`<path d="M0 -20 V20" stroke="#38bdf8" stroke-width="4" stroke-linecap="round" transform="rotate(${r})"/>`).join('')}</g>`, rainbow:`${[['#ef4444',22],['#f59e0b',17],['#22c55e',12],['#3b82f6',7]].map(([c,r])=>`<path d="M${-r} 8 A${r} ${r} 0 0 1 ${r} 8" fill="none" stroke="${c}" stroke-width="5"/>`).join('')}` };
  const BCOL = { temps:['#ede9fe','#6d28d9'], lieu:['#dcfce7','#15803d'], meteo:['#e0f2fe','#0369a1'] };
  BADGES.forEach(([t,cat,kw,ic],i)=>{
    const [bg,ink]=BCOL[cat]; const fsz = t.length>11?22:26;
    const scene = `${g('b', `<rect x="18" y="96" width="164" height="62" rx="31" fill="${bg}" stroke="${INK}" stroke-width="3"/><text x="100" y="${127+fsz*0.36}" text-anchor="middle" font-size="${fsz}" font-weight="900" fill="${ink}" font-family="'Baloo 2',system-ui,sans-serif">${esc(t)}</text><g transform="translate(100 58) scale(1.9)"><g class="${['rain','snow'].includes(ic)?'':'x'}">${ICON[ic]}</g></g>`)}`;
    items.push({ id:`instant-${i}`, title:t, family:'instants', cat, mood:cat==='meteo'?'morose':'cool', kw, scene, anim:'hop', dynamic:true });
  });
  GLYPHS.forEach(([t,mk,kw,sc,anim],i)=>{
    items.push({ id:`glyphe-${i}`, title:t, family:'glyphes', cat:'glyphes', mood:mk, kw, scene: anim==='none'?sc:g('b',sc), anim: anim==='none'?'nod':anim });
  });
  return items;
}
export { svg };
