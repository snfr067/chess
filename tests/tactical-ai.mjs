import assert from 'node:assert/strict';
import '../tactical-ai.js';
const ai=globalThis.DarkChessAI;
const counts={P:5,C:2,N:2,R:2,E:2,A:2,K:1}, kinds=Object.keys(counts), rank=Object.fromEntries(kinds.map((k,i)=>[k,i+1]));
const blank=()=>Array.from({length:4},()=>Array(8).fill(null));
const p=(color,kind,faceUp=true)=>({color,kind,faceUp});
function snapshot(board,comboRule=true,aiColor='red',complete=true){
 const captured=[];
 if(complete)for(const color of ['red','black'])for(const [kind,count] of Object.entries(counts)){
  const used=board.flat().filter(x=>x&&x.color===color&&x.kind===kind).length;
  for(let i=used;i<count;i++)captured.push(p(color,kind));
 }
 return {board,captured,playerColor:{ai:aiColor},comboRule};
}
const choose=(s,combo=null,options={ms:420,depth:4,maxNodes:45000})=>ai.choose(s,ai.legal(ai.init(s),s.playerColor.ai==='red'?1:-1,combo?combo.r*8+combo.c:-1),combo,options);
let b=blank();b[1][1]=p('red','P');b[1][2]=p('black','K');b[3][7]=p('black','P');let s=snapshot(b,false);
assert.deepEqual(choose(s).action,['capture',1,1,1,2]);
b=blank();b[0][0]=p('red','C');b[0][2]=p('red','P');b[0][5]=p('black','K');s=snapshot(b,false);
assert.deepEqual(choose(s).action,['capture',0,0,0,5]);
b=blank();b[0][0]=p('red','K');b[0][1]=p('black','P');b[2][5]=p('red','A');b[2][6]=p('black','N');s=snapshot(b,false);
assert.ok(!ai.legal(ai.init(s),1,-1).some(a=>ai.key(a)==='capture,0,0,0,1'));
b=blank();b[0][0]=p('red','A');b[0][1]=p('black','N');b[0][2]=p('black','R');s=snapshot(b,true);
let pos=ai.init(s),branch=ai.branches(pos,1,['capture',0,0,0,1])[0];assert.equal(branch.s,1);assert.equal(branch.anchor,1);
assert.deepEqual(choose(s).action,['capture',0,0,0,1]);
branch=ai.branches(branch.p,1,['capture',0,1,0,2])[0];assert.equal(branch.s,-1);assert.equal(branch.anchor,-1);
// Probability, failed dark capture (reveals without moving), success and stop.
b=blank();b[0][0]=p('red','P');b[0][1]=p('black','K',false);b[0][2]=p('red','A',false);s=snapshot(b,true);pos=ai.init(s);
const bs=ai.branches(pos,1,['darkCapture',0,0,0,1]);assert.equal(bs.length,2);assert.ok(Math.abs(bs.reduce((n,x)=>n+x.w,0)-1)<1e-10);
const fail=bs.find(x=>x.p.board[1]===6);assert.equal(fail.p.board[0],1);assert.equal(fail.s,-1);
const hit=bs.find(x=>x.p.board[1]===1);assert.equal(hit.p.board[0],0);assert.ok(hit);
// Refuse a cheap capture which exposes the adviser to a general, and stop a bad combo.
b=blank();b[1][1]=p('red','A');b[1][2]=p('black','P');b[1][3]=p('black','K');b[3][7]=p('red','P');b[0][7]=p('black','P');
s=snapshot(b,false);assert.notDeepEqual(choose(s).action,['capture',1,1,1,2]);
s=snapshot(b,true);assert.deepEqual(choose(s,{r:1,c:1}).action,['stop']);
// Independent reference move generator for random valid public boards.
function reference(board,color,comboRule,anchor=null){
 const out=[];
 const add=(k,r,c,rr,cc)=>out.push(rr===undefined?[k,r,c]:[k,r,c,rr,cc]);
 if(anchor)out.push(['stop']);
 for(let r=0;r<4;r++)for(let c=0;c<8;c++){
  const x=board[r][c];if(!x)continue;
  if(!x.faceUp){if(!anchor)add('flip',r,c);continue;}
  if(x.color!==color||(anchor&&(anchor.r!==r||anchor.c!==c)))continue;
  for(let rr=0;rr<4;rr++)for(let cc=0;cc<8;cc++){
   const d=Math.abs(rr-r)+Math.abs(cc-c);if(!d)continue;const y=board[rr][cc];
   if(!y){if(!anchor&&d===1)add('move',r,c,rr,cc);continue;}
   let path=d===1;
   if(x.kind==='C'){
    path=false;if(rr===r||cc===c){let n=0;const dr=Math.sign(rr-r),dc=Math.sign(cc-c);for(let i=r+dr,j=c+dc;i!==rr||j!==cc;i+=dr,j+=dc)if(board[i][j])n++;path=n===1;}
   }
   if(!path)continue;if(!y.faceUp){if(comboRule)add('darkCapture',r,c,rr,cc);continue;}
   if(x.color===y.color)continue;
   const legal=x.kind==='C'||(x.kind==='P'&&y.kind==='K')||(!(x.kind==='K'&&y.kind==='P')&&rank[x.kind]>=rank[y.kind]);
   if(legal)add('capture',r,c,rr,cc);
  }
 }
 return out.map(ai.key).sort();
}
let seed=246813579;const rand=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
let legalTests=0,choiceTests=0;const perf=[];
for(let n=0;n<250;n++){
 const pieces=[];for(const color of ['red','black'])for(const [kind,num] of Object.entries(counts))for(let i=0;i<num;i++)pieces.push(p(color,kind));
 for(let i=31;i>0;i--){const j=Math.floor(rand()*(i+1));[pieces[i],pieces[j]]=[pieces[j],pieces[i]];}
 b=blank();const captured=[];
 for(let i=0;i<32;i++){const x=pieces[i],v=rand();if(v<.22){captured.push(x);continue;}x.faceUp=v>.52;b[i>>3][i&7]=x;}
 const comboRule=n%2===0;
 for(const color of ['red','black']){
  s={board:b,captured,playerColor:{ai:color},comboRule};pos=ai.init(s);
  const side=color==='red'?1:-1,actual=ai.legal(pos,side,-1).map(ai.key).sort();
  assert.deepEqual(actual,reference(b,color,comboRule));legalTests++;
  if(comboRule){for(let i=0;i<32;i++){const x=b[i>>3][i&7];if(x&&x.faceUp&&x.color===color){assert.deepEqual(ai.legal(pos,side,i).map(ai.key).sort(),reference(b,color,true,{r:i>>3,c:i&7}));legalTests++;break;}}}
  if(n<12&&actual.length){const choice=choose(s,null,{ms:420,depth:4,maxNodes:45000});assert.ok(actual.includes(ai.key(choice.action)));choiceTests++;perf.push(choice);}
 }
 // Hidden identities, including IDs, cannot affect search.
 if(n===0){const modified=structuredClone(s);for(const x of modified.board.flat())if(x&&!x.faceUp){x.kind='K';x.color='black';x.id='secret';}assert.deepEqual(ai.init(s),ai.init(modified));}
}
const elapsed=perf.map(x=>x.elapsedMs).sort((a,b)=>a-b);
console.log(JSON.stringify({ruleComparisons:legalTests,legalChoices:choiceTests,medianMs:elapsed[Math.floor(elapsed.length/2)],maxMs:Math.max(...elapsed),completedDepths:perf.map(x=>x.depth),specialCases:'pawn/king, cannon, combo, dark probability and no hidden information: OK'}));
