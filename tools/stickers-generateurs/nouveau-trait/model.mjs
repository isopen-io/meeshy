import fs from 'fs'; import { bird, put } from './bird.mjs'; import { page } from './page.mjs';
const poses = [
 ['mee',{}],['meo',{}],['mee',{eyes:'happy',beak:'smile',wing:'blur'}],['meo',{eyes:'angry',beak:'shout',brows:'angry',crest:'fire'}],
 ['mee',{eyes:'teary',beak:'droop',crest:'flat',brows:'worried'}],['meo',{eyes:'bruise',eye2:'dot',beak:'kink',crest:'flat'}],
 ['mee',{eyes:'heart',beak:'kiss',blush:true,wing:'blur'}],['meo',{eyes:'half',bags:true,beak:'calm',crest:'flat',fat:.25}],
 ['mee',{eyes:'x',eye2:'spiral',beak:'zig',legs:'up'}],['meo',{eyes:'shades',beak:'smile',front:'flex'}],['mee',{eyes:'wide',beak:'open',front:'face'}],['meo',{eyes:'side',beak:'calm',front:'cross',legs:'stand'}],
];
const items = poses.map(([w,o],i)=>({scene:put(bird(w,o,i+1),{x:112,y:130,s:1.4})}));
fs.writeFileSync('model.html', page(items,{cols:6,bg:'transparent'}));
