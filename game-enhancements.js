/* Game rules and opening toss. Loaded after app.js, before inspection.js. */
(function () {
  'use strict';
  const allowed = () => ({ forbidden:false, penalty:0, reason:'' });
  const forbidden = () => ({ forbidden:true, penalty:SEARCH_FORBIDDEN, reason:'perpetual-chase' });
  const CHASE_LIMIT=3;
  const plain = m => m && m.movedPieceId && m.from && m.to && !m.hadCapture && !m.hadFlip &&
    m.actions && m.actions.length===1 && m.actions[0].kind==='move' &&
    Math.abs(m.from.r-m.to.r)+Math.abs(m.from.c-m.to.c)===1;

  // Count pursuit responses, not directions or repeated board positions.
  // Pursuit may turn corners or switch attacking pieces. A different
  // evader only continues the chain if the previous pursuer threatened it.
  // Each response must establish or maintain a real capture threat after the target moves.
  // Replay only consecutive quiet moves, never read a hidden piece's identity.
  evaluateOpeningPolicy = function(board, action, actor, actorColor, nextColor) {
    if (!state || action[0] !== 'move') return allowed();
    const [,sr,sc,dr,dc]=action;
    const attacker=board[sr]?.[sc];
    if (!attacker || !attacker.faceUp || attacker.color!==actorColor || board[dr]?.[dc]!==null ||
        Math.abs(sr-dr)+Math.abs(sc-dc)!==1) return allowed();
    const history=state.turnHistory || [];
    const required=2*(CHASE_LIMIT+1)-1;
    if (history.length<required) return allowed();
    const candidate={actor,movedPieceId:attacker.id,from:{r:sr,c:sc},to:{r:dr,c:dc},
      hadCapture:false,hadFlip:false,actions:[{kind:'move'}]};
    const steps=[...history.slice(-required),candidate];
    const opponent=actor===HUMAN?AI:HUMAN;
    if (!steps.every((m,i)=>plain(m)&&m.actor===(i%2?actor:opponent))) return allowed();
    const replay=cloneBoard(board);
    replay[dr][dc]=replay[sr][sc];replay[sr][sc]=null;
    for(let i=steps.length-1;i>=1;i-=2) {
      const chase=steps[i], escape=steps[i-1];
      const p=replay[chase.to.r][chase.to.c], q=replay[escape.to.r][escape.to.c];
      if (!p || !p.faceUp || p.id!==chase.movedPieceId || p.color!==actorColor ||
          !q || !q.faceUp || q.id!==escape.movedPieceId || q.color===actorColor ||
          !canCapture(replay,chase.to,escape.to) || replay[chase.from.r][chase.from.c]!==null) return allowed();
      // Undo the pursuer move. A maintained threat also counts: a player
      // who could already capture but keeps following cannot evade the rule.
      const reciprocalAfter=canCapture(replay,escape.to,chase.to);
      replay[chase.from.r][chase.from.c]=p;replay[chase.to.r][chase.to.c]=null;
      // An actual escape from this target's attack is not a chase, even
      // when the escaping move happens to threaten that target in return.
      if (!reciprocalAfter && canCapture(replay,escape.to,chase.from)) return allowed();
      if (replay[escape.from.r][escape.from.c]!==null) return allowed();
      replay[escape.from.r][escape.from.c]=q;replay[escape.to.r][escape.to.c]=null;
      // A switch to another target is part of the same pursuit only if
      // that piece was also threatened by the preceding pursuing move.
      if(i>=3){
        const previous=steps[i-2];
        const prior=replay[previous.to.r][previous.to.c];
        if(!prior || !prior.faceUp || prior.id!==previous.movedPieceId ||
           !canCapture(replay,previous.to,escape.from)) return allowed();
      }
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
    if(!sides.red.length||!sides.black.length) return {winner:sides.red.length?'red':sides.black.length?'black':null,immune:{red:[],black:[]},sides,total};
    const immune={red:[],black:[]};
    for(const color of ['red','black']) {
      const enemy=sides[opponentColor(color)];
      immune[color]=[...new Set(sides[color].filter(kind=>!enemy.some(a=>a==='C'?total>=3:canNormalPieceCapture({kind:a},{kind}))))];
    }
    const r=immune.red.length>0,b=immune.black.length>0;
    return {winner:r===b?null:r?'red':'black',draw:r&&b,immune,sides,total};
  }
  function adjudicationAvailable(){return !!state && !state.locked && !state.animation && !state.pendingAction && !isCorrectionInputActive() && !!state.playerColor[HUMAN];}
  function adjudicationReason(result){
    const lines=[];
    for(const color of ['red','black']){
      const enemy=opponentColor(color);
      const names=(result.immune[color]||[]).map(kind=>pieceName({color,kind}));
      if(names.length){
        lines.push(`${colorLabel(enemy)}已無法食用${colorLabel(color)}的${names.join('、')}。`);
        if(result.total<=2 && result.sides[enemy].includes('C'))
          lines.push(`${colorLabel(enemy)}的${pieceName({color:enemy,kind:'C'})}已無炮架，無法食用對方棋子。`);
      }
    }
    if(result.winner && !result.sides[opponentColor(result.winner)].length)
      lines.push(`${colorLabel(opponentColor(result.winner))}的棋子已全部被食用。`);
    if(result.draw) lines.push('雙方均有對手無法食用的棋子，和局。');
    else if(result.winner) lines.push(`${colorLabel(result.winner)}獲勝（${state.playerColor[HUMAN]===result.winner?'您獲勝':'AI 獲勝'}）。`);
    else lines.push('雙方的每種剩餘棋子皆有可能被對方食用，尚無法依此規則判定勝負。');
    return lines.join('');
  }
  // Confirmation belongs to the app's rotated/scaled stage, not the browser UI.
  let pendingConfirmation=null;
  function closeConfirmation(restoreFocus=true){
    const pending=pendingConfirmation;
    if(!pending)return;
    pendingConfirmation=null;
    el('gameConfirmOverlay').classList.add('hidden');
    pending.main.inert=pending.wasInert;
    if(restoreFocus && pending.focus && pending.focus.isConnected && !pending.focus.disabled)
      pending.focus.focus({preventScroll:true});
  }
  function openConfirmation(kind){
    if(pendingConfirmation || !state)return;
    const main=document.querySelector('.app-shell > main');
    pendingConfirmation={kind,game:state,focus:document.activeElement,main,wasInert:main.inert};
    el('gameConfirmTitle').textContent=kind==='restart'?'確認重開':'確認終局';
    el('gameConfirmText').textContent=kind==='restart'?'確定重開？目前對局的進度將會清除。':'已符合終局條件，確定結束本局？';
    el('gameConfirmAccept').textContent=kind==='restart'?'確認重開':'確認結束';
    el('gameConfirmAccept').disabled=false;
    main.inert=true;
    el('gameConfirmOverlay').classList.remove('hidden');
    el('gameConfirmCancel').focus({preventScroll:true});
  }
  function judgeEndgame(){
    if(!adjudicationAvailable() || pendingConfirmation)return;
    const result=adjudicate(state.captured);
    if(!result.winner&&!result.draw){showToast('目前無法判定終局');return;}
    openConfirmation('endgame');
  }
  function acceptConfirmation(){
    const pending=pendingConfirmation;
    if(!pending)return;
    if(state!==pending.game){closeConfirmation(false);return;}
    if(pending.kind==='restart'){
      closeConfirmation(false);
      newGame();
      return;
    }
    // AI may have moved while the dialog was visible. Never use a stale verdict
    // or interrupt an in-flight animation. Recheck the actual current inventory.
    if(!adjudicationAvailable()){el('gameConfirmAccept').disabled=true;return;}
    const result=adjudicate(state.captured);
    if(!result.winner&&!result.draw){closeConfirmation();showToast('目前無法判定終局');return;}
    const reason=adjudicationReason(result);
    closeConfirmation(false);
    interruptCurrentGame();
    render();
    showModal('遊戲結束',reason);
  }
  const baseRender=render,baseShowModal=showModal;
  render=function(){
    baseRender();
    const button=document.getElementById('endgameJudgeBtn');
    if(button) button.disabled=!adjudicationAvailable();
    if(pendingConfirmation && pendingConfirmation.kind==='endgame')
      el('gameConfirmAccept').disabled=!adjudicationAvailable();
  };
  showModal=function(title,text){closeConfirmation(false);return baseShowModal(title,text);};
  const baseNewGame=newGame, baseInterrupt=interruptCurrentGame;
  let tossEpoch=0,tossTimer=null;
  const el=id=>document.getElementById(id);
  function cancelToss(){
    tossEpoch++;
    if(tossTimer!==null){clearTimeout(tossTimer);tossTimer=null;}
    const overlay=el('coinTossOverlay'); if(overlay)overlay.classList.add('hidden');
    const coin=el('tossCoin');if(coin){coin.classList.remove('coin-spinning');coin.style.removeProperty('--coin-final');}
  }
  interruptCurrentGame=function(){closeConfirmation(false);cancelToss();return baseInterrupt();};
  newGame=function(startTurn=true){
    closeConfirmation(false);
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
    el('newGameBtn').addEventListener('click',event=>{
      // Stop the original immediate-restart listener; only acceptance starts a game.
      event.preventDefault();
      event.stopImmediatePropagation();
      openConfirmation('restart');
    },true);
    el('gameConfirmCancel').addEventListener('click',()=>closeConfirmation());
    el('gameConfirmAccept').addEventListener('click',acceptConfirmation);
    document.addEventListener('keydown',event=>{
      if(!pendingConfirmation)return;
      if(event.key==='Escape'){event.preventDefault();closeConfirmation();}
      if(event.key==='Tab'){
        event.preventDefault();
        const cancel=el('gameConfirmCancel'),accept=el('gameConfirmAccept');
        (document.activeElement===cancel && !accept.disabled ? accept : cancel).focus({preventScroll:true});
      }
    });
    el('endgameJudgeBtn').addEventListener('click',judgeEndgame);
  });
})();
