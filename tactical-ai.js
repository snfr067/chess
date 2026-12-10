/* Taiwan dark chess: public-information tactical expectimax. No model dependencies. */
(function(root){
"use strict";
const H=8,V=[0,220,620,300,390,520,710,900],K={P:1,C:2,N:3,R:4,E:5,A:6,K:7};
const N=32,adj=[],rays=[],center=[];
for(let i=0;i<N;i++){
 const r=i>>3,c=i&7;adj[i]=[];rays[i]=[];
 for(const [dr,dc] of [[-1,0],[1,0],[0,-1],[0,1]]){
  const ray=[];for(let y=r+dr,x=c+dc;y>=0&&y<4&&x>=0&&x<8;y+=dr,x+=dc)ray.push(y*8+x);
  if(ray.length)adj[i].push(ray[0]);rays[i].push(ray);
 }
 center[i]=5-Math.abs(r-1.5)-Math.abs(c-3.5)*0.6;
}
const own=(p,s)=>p!==H&&p*s>0,idx=p=>p+7;
function capture(a,b){a=Math.abs(a);b=Math.abs(b);return a===2||(a===1&&b===7)||(a!==7||b!==1)&&a>=b;}
function init(snapshot){
 const pool=new Int8Array(15);for(const s of [1,-1])for(let k=1;k<=7;k++)pool[idx(s*k)]=k===1?5:k===7?1:2;
 const board=new Int8Array(N);
 for(let i=0;i<N;i++){const p=snapshot.board[i>>3][i&7];if(!p)continue;if(!p.faceUp){board[i]=H;continue;}const q=K[p.kind]*(p.color==="red"?1:-1);board[i]=q;pool[idx(q)]--;}
 for(const p of snapshot.captured||[])pool[idx(K[p.kind]*(p.color==="red"?1:-1))]--;
 for(let i=0;i<15;i++)pool[i]=Math.max(0,pool[i]);
 return {board,pool,combo:!!snapshot.comboRule};
}
function action(kind,i,j){return j===undefined?[kind,i>>3,i&7]:[kind,i>>3,i&7,j>>3,j&7];}
function targets(b,i,s,allowDark,allowMove,out){
 const p=b[i];
 for(const j of adj[i]){
  if(!b[j]&&allowMove)out.push(action("move",i,j));
  if(Math.abs(p)!==2){if(b[j]===H&&allowDark)out.push(action("darkCapture",i,j));else if(b[j]!==H&&b[j]*s<0&&capture(p,b[j]))out.push(action("capture",i,j));}
 }
 if(Math.abs(p)===2)for(const ray of rays[i]){
  let screen=false;for(const j of ray){if(!b[j])continue;if(!screen){screen=true;continue;}
   if(b[j]===H?allowDark:b[j]*s<0)out.push(action(b[j]===H?"darkCapture":"capture",i,j));break;}
 }
}
function legal(pos,s,anchor){
 const b=pos.board,out=[];
 if(anchor>=0){out.push(["stop"]);if(own(b[anchor],s))targets(b,anchor,s,pos.combo,false,out);return out;}
 for(let i=0;i<N;i++){if(b[i]===H)out.push(action("flip",i));else if(own(b[i],s))targets(b,i,s,pos.combo,true,out);}
 return out;
}
function key(a){return a.join(",");}
function branches(pos,s,a){
 const t=a[0],i=a[1]*8+a[2],j=a[3]*8+a[4],b=pos.board;
 if(t==="stop")return [{p:pos,s:-s,anchor:-1,w:1}];
 function next(q,pool,w){
  const bb=b.slice();let hit=false;
  if(t==="flip")bb[i]=q;
  else if(t==="move"||t==="capture"){bb[j]=bb[i];bb[i]=0;hit=t==="capture";}
  else {bb[j]=q;if(q*s<0&&capture(bb[i],q)){bb[j]=bb[i];bb[i]=0;hit=true;}}
  let continuation=false;
  if(hit&&pos.combo){const follow=[];targets(bb,j,s,true,false,follow);continuation=follow.length>0;}
  return {p:{board:bb,pool,combo:pos.combo},s:continuation?s:-s,anchor:continuation?j:-1,w};
 }
 if(t!=="flip"&&t!=="darkCapture")return [next(0,pos.pool,1)];
 let total=0;for(const count of pos.pool)total+=count;if(!total)return [];
 const out=[];for(let q=-7;q<=7;q++){if(!q||!pos.pool[idx(q)])continue;const pool=pos.pool.slice();pool[idx(q)]--;out.push(next(q,pool,pos.pool[idx(q)]/total));}return out;
}
function evaluate(pos,side,turn){
 const b=pos.board;let v=0,positive=0,negative=0;
 for(let q=-7;q<=7;q++){if(!q)continue;const n=pos.pool[idx(q)];v+=Math.sign(q)*n*V[Math.abs(q)];if(q>0)positive+=n;else negative+=n;}
 let threatP=0,threatN=0;
 for(let i=0;i<N;i++){
  const p=b[i];if(!p||p===H)continue;const s=Math.sign(p),k=Math.abs(p);if(s>0)positive++;else negative++;
  v+=s*(V[k]+center[i]*3+7);let best=0,mob=0;
  for(const j of adj[i]){const q=b[j];if(!q)mob++;else if(q!==H&&q*s<0&&k!==2&&capture(p,q))best=Math.max(best,V[Math.abs(q)]);}
  if(k===2)for(const ray of rays[i]){let screen=false;for(const j of ray){const q=b[j];if(!q)continue;if(!screen){screen=true;continue;}if(q!==H&&q*s<0)best=Math.max(best,V[Math.abs(q)]);break;}}
  v+=s*(mob*3+best*0.045);if(s>0)threatP=Math.max(threatP,best);else threatN=Math.max(threatN,best);
 }
 if(!positive)return -30000*side;if(!negative)return 30000*side;
 v+=turn===1?threatP*0.48-threatN*0.12:threatP*0.12-threatN*0.48;
 return v*side;
}
function rank(pos,s,a){
 const t=a[0],i=a[1]*8+a[2],j=a[3]*8+a[4],b=pos.board;
 if(t==="stop")return 15;if(t==="capture")return 1000+V[Math.abs(b[j])];if(t==="flip")return 35+center[i]*3;
 if(t==="darkCapture"){let gain=0,n=0;for(let q=-7;q<=7;q++){if(!q)continue;const c=pos.pool[idx(q)]||0;n+=c;if(q*s<0&&capture(b[i],q))gain+=c*V[Math.abs(q)];}return 55+(n?gain/n:0);}
 return 20+center[j]-center[i];
}
function choose(snapshot,legalRows,comboPos,options={}){
 const started=Date.now(),budget=options.ms||420,deadline=started+budget,limit=options.maxNodes||45000,beam=options.beam||7;
 const rows=legalRows.map(x=>Array.isArray(x)?{action:x,penalty:0}:x);if(!rows.length)return null;
 const pos=init(snapshot),color=snapshot.playerColor.ai;
 if(!color){const a=rows.slice().sort((a,b)=>center[b.action[1]*8+b.action[2]]-center[a.action[1]*8+a.action[2]])[0].action;return {action:a,elapsedMs:Date.now()-started,depth:0,nodes:0,candidates:rows.length};}
 const side=color==="red"?1:-1;
 let nodes=0,depth=0;const STOP={};
 function tick(){if(++nodes>limit||Date.now()>=deadline)throw STOP;}
 function search(p,s,at,d,alpha=-Infinity,beta=Infinity){
  tick();const staticValue=evaluate(p,side,s);if(d<=0||Math.abs(staticValue)>=29000)return staticValue;
  let actions=legal(p,s,at);if(at>=0&&actions.length===1)return search(p,-s,-1,d,alpha,beta);
  if(!actions.length)return s===side?-29000:29000;
  actions.sort((a,b)=>rank(p,s,b)-rank(p,s,a));
  if(actions.length>beam){const top=actions.slice(0,beam);if(at>=0&&!top.some(a=>a[0]==="stop"))top[top.length-1]=["stop"];actions=top;}
  let best=s===side?-Infinity:Infinity;
  for(const a of actions){const value=expected(p,s,a,d,alpha,beta);if(s===side){best=Math.max(best,value);alpha=Math.max(alpha,best);}else{best=Math.min(best,value);beta=Math.min(beta,best);}if(alpha>=beta)break;}
  return best;
 }
 function expected(p,s,a,d,alpha=-Infinity,beta=Infinity){
  const bs=branches(p,s,a);if(!bs.length)return evaluate(p,side,-s);
  if(bs.length===1){const b=bs[0];return search(b.p,b.s,b.anchor,d-1,alpha,beta);}
  let v=0;for(const b of bs)v+=b.w*search(b.p,b.s,b.anchor,d-1);return v;
 }
 function penalty(row){return Math.min(180,Math.max(0,Number(row.penalty)||0)/65);}
 let ordered=rows.map(row=>({row,score:rank(pos,side,row.action)-penalty(row)})).sort((a,b)=>b.score-a.score);
 let best=ordered[0],shallow=[];
 try{for(const x of ordered){const score=expected(pos,side,x.row.action,1)-penalty(x.row);shallow.push({row:x.row,score});}ordered=shallow.sort((a,b)=>b.score-a.score);best=ordered[0];depth=1;}
 catch(e){if(e!==STOP)throw e;if(shallow.length)best=shallow.sort((a,b)=>b.score-a.score)[0];return result();}
 ordered=ordered.slice(0,options.rootLimit||12);
 for(let d=2;d<=(options.depth||4);d++){
  try{const next=[];for(const x of ordered){const score=expected(pos,side,x.row.action,d)-penalty(x.row);next.push({row:x.row,score});}ordered=next.sort((a,b)=>b.score-a.score);best=ordered[0];depth=d;}
  catch(e){if(e!==STOP)throw e;break;}
 }
 return result();
 function result(){return {action:best.row.action.slice(),elapsedMs:Date.now()-started,depth,nodes,candidates:rows.length,score:best.score};}
}
root.DarkChessAI={choose,init,legal,branches,evaluate,key};
})(typeof globalThis!=="undefined"?globalThis:this);
