/* Game rules and opening toss. Loaded after app.js, before inspection.js. */
(function () {
  'use strict';
  const allowed = () => ({ forbidden:false, penalty:0, reason:'' });
  const forbidden = () => ({ forbidden:true, penalty:SEARCH_FORBIDDEN, reason:'perpetual-chase' });
  const delta = m => [m.to.r-m.from.r, m.to.c-m.from.c];
  const sameDelta = (a,b) => { const x=delta(a), y=delta(b); return x[0]===y[0] && x[1]===y[1]; };
  const plain = m => m && m.movedPieceId && m.from && m.to && !m.hadCapture && !m.hadFlip &&
    m.actions && m.actions.length===1 && m.actions[0].kind==='move' &&
    Math.abs(m.from.r-m.to.r)+Math.abs(m.from.c-m.to.c)===1;

  // Four successive pursuit responses, with both pieces alternating between
  // their own two squares. All other movement is unrestricted by this rule.
  evaluateOpeningPolicy = function(board, action, actor, actorColor, nextColor) {
    if (!state || action[0] !== 'move') return allowed();
    const [,sr,sc,dr,dc]=action;
    const attacker=board[sr]?.[sc];
    if (!attacker || !attacker.faceUp || attacker.color!==actorColor || board[dr]?.[dc]!==null ||
        Math.abs(sr-dr)+Math.abs(sc-dc)!==1) return allowed();
    const history=state.turnHistory || [];
    if (history.length<7) return allowed();
    const recent=history.slice(-7);
    const candidate={actor,movedPieceId:attacker.id,from:{r:sr,c:sc},to:{r:dr,c:dc},
      hadCapture:false,hadFlip:false,actions:[{kind:'move'}]};
    const steps=[...recent,candidate];
    const opponent=actor===HUMAN?AI:HUMAN;
    if (!steps.every((m,i)=>plain(m)&&m.actor===(i%2?actor:opponent))) return allowed();
    const evader=steps[0].movedPieceId;
    if (!steps.every((m,i)=>m.movedPieceId===(i%2?attacker.id:evader))) return allowed();
    // First response counts as one; subsequent three must follow the same
    // alternating positions, in parallel, without any intervening action.
    for (let i=2;i<8;i++) {
      if (!samePos(steps[i].from,steps[i-2].to)) return allowed();
      if (i>=4 && !samePos(steps[i].to,steps[i-4].to)) return allowed();
      if (i>=3 && i%2 && !sameDelta(steps[i-1],steps[i])) return allowed();
    }
    // Reconstruct the last four pairs on a private board. Every pursuing
    // move must restore an actual capture threat that the evader just escaped.
    const replay=cloneBoard(board);
    replay[dr][dc]=replay[sr][sc];replay[sr][sc]=null;
    for(let i=7;i>=1;i-=2) {
      const chase=steps[i], escape=steps[i-1];
      const p=replay[chase.to.r][chase.to.c], q=replay[escape.to.r][escape.to.c];
      if (!p || p.id!==attacker.id || !q || q.id!==evader || !q.faceUp ||
          !canCapture(replay,chase.to,escape.to) || replay[chase.from.r][chase.from.c]!==null) return allowed();
      replay[chase.from.r][chase.from.c]=p;replay[chase.to.r][chase.to.c]=null;
      if (canCapture(replay,chase.from,escape.to)) return allowed();
      if (replay[escape.from.r][escape.from.c]!==null) return allowed();
      replay[escape.from.r][escape.from.c]=q;replay[escape.to.r][escape.to.c]=null;
    }
    return forbidden();
  };
  // The existing renderer calls the human policy for hints even when the
  // player is demonstrating an AI move. Use the actual acting side there.
  const humanPolicy=evaluateHumanOpeningPolicy;
  evaluateHumanOpeningPolicy=function(board,action){
    return isCorrectionInputActive() ? evaluateAiOpeningPolicy(board,action,state.playerColor[AI],state.playerColor[HUMAN]) : humanPolicy(board,action);
  };

  // Remaining types are public: the initial inventory minus captured pieces.
  // A cannon can threaten any type only if a third remaining piece can be a screen.
  function adjudicate(captured) {
    const pool={red:{...PIECE_COUNTS},black:{...PIECE_COUNTS}};
    for(const p of captured||[]) if(pool[p.color] && pool[p.color][p.kind]>0) pool[p.color][p.kind]--;
    const sides={red:[],black:[]};
    for(const color of ['red','black']) for(const [kind,n] of Object.entries(pool[color]))
      for(let i=0;i<n;i++) sides[color].push(kind);
    const total=sides.red.length+sides.black.length;
    if(!sides.red.length||!sides.black.length) return {winner:sides.red.length?'red':sides.black.length?'black':null,immune:{red:[],black:[]}};
    const immune={red:[],black:[]};
    for(const color of ['red','black']) {
      const enemy=sides[opponentColor(color)];
      immune[color]=[...new Set(sides[color].filter(kind=>!enemy.some(a=>a==='C'?total>=3:canNormalPieceCapture({kind:a},{kind}))))];
    }
    const r=immune.red.length>0,b=immune.black.length>0;
    return {winner:r===b?null:r?'red':'black',draw:r&&b,immune};
  }
  function adjudicationAvailable(){return !!state && !state.locked && !state.animation && !state.pendingAction && !isCorrectionInputActive() && !!state.playerColor[HUMAN];}
  function judgeEndgame(){
    if(!adjudicationAvailable()) return;
    const result=adjudicate(state.captured);
    if(!result.winner&&!result.draw){showToast('目前無法判定終局');return;}
    interruptCurrentGame();
    if(result.draw){render();showModal('遊戲結束','雙方均有對手無法食用的棋子，和局。');}
    else showWinner(result.winner);
  }

  const baseRender=render;
  render=function(){
    baseRender();
    const button=document.getElementById('endgameJudgeBtn');
    if(button) button.disabled=!adjudicationAvailable();
  };
  const baseNewGame=newGame, baseInterrupt=interruptCurrentGame;
  let tossEpoch=0,tossTimer=null;
  const el=id=>document.getElementById(id);
  function cancelToss(){
    tossEpoch++;
    if(tossTimer!==null){clearTimeout(tossTimer);tossTimer=null;}
    const overlay=el('coinTossOverlay'); if(overlay)overlay.classList.add('hidden');
    const coin=el('tossCoin');if(coin){coin.classList.remove('coin-spinning');coin.style.removeProperty('--coin-final');}
  }
  interruptCurrentGame=function(){cancelToss();return baseInterrupt();};
  newGame=function(startTurn=true){
    cancelToss();
    baseNewGame(false);
    if(!startTurn)return;
    state.currentPlayer=null;state.aiThinking=false;state.locked=true;
    setStatus('請猜硬幣正反面','');render();
    const overlay=el('coinTossOverlay');
    el('coinTossMessage').textContent='猜中者先手';
    el('tossCoin').style.setProperty('--coin-final','0deg');
    for(const id of ['guessHeadsBtn','guessTailsBtn'])el(id).disabled=false;
    overlay.classList.remove('hidden');
    el('guessHeadsBtn').focus({preventScroll:true});
  };
  function toss(guess){
    if(el('coinTossOverlay').classList.contains('hidden') || el('guessHeadsBtn').disabled || !state || !state.locked)return;
    const game=state,epoch=tossEpoch;
    const random=new Uint32Array(1);
    const outcome=(typeof crypto!=='undefined'&&crypto.getRandomValues) ? (crypto.getRandomValues(random)[0]&1?'tails':'heads') : (Math.random()<.5?'heads':'tails');
    const winner=guess===outcome?HUMAN:AI;
    for(const id of ['guessHeadsBtn','guessTailsBtn'])el(id).disabled=true;
    const coin=el('tossCoin');coin.style.setProperty('--coin-final',outcome==='heads'?'1800deg':'1980deg');
    el('coinTossMessage').textContent='擲硬幣中…';
    coin.classList.add('coin-spinning');
    tossTimer=setTimeout(()=>{
      if(epoch!==tossEpoch||state!==game)return;
      coin.classList.remove('coin-spinning');coin.style.setProperty('--coin-final',outcome==='heads'?'0deg':'180deg');
      el('coinTossMessage').textContent=`${outcome==='heads'?'正面':'反面'}・${winner===HUMAN?'您先手':'AI 先手'}`;
      tossTimer=setTimeout(()=>{
        if(epoch!==tossEpoch||state!==game)return;
        cancelToss();state.currentPlayer=winner;state.locked=false;state.aiThinking=winner===AI;
        setStatus(winner===AI?'AI 正在行動':'請先翻一顆棋。','');render();
        if(winner===AI)scheduleAiMove();
      },850);
    },1500);
  }
  document.addEventListener('DOMContentLoaded',()=>{
    el('guessHeadsBtn').addEventListener('click',()=>toss('heads'));
    el('guessTailsBtn').addEventListener('click',()=>toss('tails'));
    el('endgameJudgeBtn').addEventListener('click',judgeEndgame);
  });
})();
