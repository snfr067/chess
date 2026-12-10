const APP_VERSION = "tactical-v1-20261210";

const ROWS = 4;
const COLS = 8;
const HUMAN = "human";
const AI = "ai";

const RANK = { K: 7, A: 6, E: 5, R: 4, N: 3, C: 2, P: 1 };
const VALUE = { K: 700, A: 720, E: 400, R: 260, N: 190, C: 500, P: 130 };
const RED_NAMES = { K: "帥", A: "仕", E: "相", R: "俥", N: "傌", C: "炮", P: "兵" };
const BLACK_NAMES = { K: "將", A: "士", E: "象", R: "車", N: "馬", C: "包", P: "卒" };
const PIECE_COUNTS = { K: 1, A: 2, E: 2, R: 2, N: 2, C: 2, P: 5 };

const DIFFICULTIES = {
  easy: {label:"入門", thinkMs:150, comboThinkMs:110, maxDepth:2, rootLimit:8, beam:5, maxNodes:16000, help:"較快決策，搜尋層數較少。"},
  normal: {label:"一般", thinkMs:420, comboThinkMs:260, maxDepth:4, rootLimit:12, beam:7, maxNodes:45000, help:"兼顧棋力與反應速度。"},
  hard: {label:"困難", thinkMs:750, comboThinkMs:450, maxDepth:5, rootLimit:16, beam:9, maxNodes:100000, help:"給 AI 更多時間分析反擊與連吃。"},
  master: {label:"強敵", thinkMs:1400, comboThinkMs:800, maxDepth:6, rootLimit:20, beam:11, maxNodes:220000, help:"搜尋較深，複雜局面會思考較久。"},
};

const SEARCH_VALUE = { K: 950, A: 650, E: 520, R: 420, N: 340, C: 480, P: 220 };
const SEARCH_FORBIDDEN = 50_000_000;
const MAX_COMBO_STEPS = 15;
const MAX_TURN_HISTORY = 96;
const REPETITION_LIMIT = 3;
const ACTION_DURATION_MIN_SECONDS = 0.5;
const ACTION_DURATION_MAX_SECONDS = 0.9;
const ACTION_DURATION_DEFAULT_SECONDS = 0.7;
const ACTION_DURATION_STORAGE_KEY = "darkChessActionDurationSecondsV5";

let state = null;
let aiRunId = 0;
let toastTimer = null;
let aiWorker = null;
let aiWorkerRequestId = 0;
const aiWorkerRequests = new Map();
const dom = {};

function makePiece(color, kind, id) { return { color, kind, faceUp: false, id }; }
function pieceName(piece) { return piece.color === "red" ? RED_NAMES[piece.kind] : BLACK_NAMES[piece.kind]; }
function colorLabel(color) { if (!color) return "未定"; return color === "red" ? "紅方" : "黑方"; }
function opponentColor(color) { return color === "red" ? "black" : "red"; }
function clamp(value, min, max) { if (!Number.isFinite(value)) return min; return Math.min(max, Math.max(min, value)); }
function sleep(ms) { return new Promise((resolve) => window.setTimeout(resolve, ms)); }
function samePos(a, b) { return Boolean(a && b && a.r === b.r && a.c === b.c); }
function posLabel(pos) { return pos ? `${pos.r + 1},${pos.c + 1}` : "—"; }

function loadDifficulty() { const saved = localStorage.getItem("darkChessDifficulty"); return DIFFICULTIES[saved] ? saved : "normal"; }
function saveDifficulty(value) { if (DIFFICULTIES[value]) localStorage.setItem("darkChessDifficulty", value); }
function loadComboRule() { const saved = localStorage.getItem("darkChessComboRule"); return saved === null ? true : saved === "true"; }
function saveComboRule(enabled) { localStorage.setItem("darkChessComboRule", enabled ? "true" : "false"); }
function loadActionDurationSeconds() {
  const saved = Number.parseFloat(localStorage.getItem(ACTION_DURATION_STORAGE_KEY));
  return Number.isFinite(saved)
    ? clamp(saved, ACTION_DURATION_MIN_SECONDS, ACTION_DURATION_MAX_SECONDS)
    : ACTION_DURATION_DEFAULT_SECONDS;
}
function saveActionDurationSeconds(value) {
  localStorage.setItem(
    ACTION_DURATION_STORAGE_KEY,
    clamp(Number.parseFloat(value), ACTION_DURATION_MIN_SECONDS, ACTION_DURATION_MAX_SECONDS).toFixed(1)
  );
}
function loadActionDurationMs() { return Math.round(loadActionDurationSeconds() * 1000); }
function formatSeconds(value) { return `${Number.parseFloat(value).toFixed(1)} 秒`; }
function isComboRuleEnabled() { return state && typeof state.comboRule === "boolean" ? state.comboRule : loadComboRule(); }
function actionMotionDuration() { return loadActionDurationMs(); }
function syncActionDurationCss() {
  document.documentElement.style.setProperty("--game-action-duration", `${loadActionDurationMs()}ms`);
}
function loadCorrectionMode() { const saved = localStorage.getItem("darkChessCorrectionMode"); return saved === null ? false : saved === "true"; }
function saveCorrectionMode(enabled) { localStorage.setItem("darkChessCorrectionMode", enabled ? "true" : "false"); }
function isCorrectionInputActive() { return Boolean(state && state.correction && ["change", "takeover"].includes(state.correction.inputMode)); }

function initDom() {
  for (const id of [
    "homeView", "settingsView", "gameView", "startGameBtn", "openSettingsBtn", "settingsBackBtn", "gameBackBtn", "newGameBtn", "endTurnBtn",
    "difficultySelect", "comboRuleCheckbox", "aiDelayRange", "aiDelayValue", "difficultyHelp", "board", "statusText", "detailText",
    "humanColorLabel", "aiColorLabel", "turnOrb", "redGrave", "blackGrave", "capturedCount", "leftGraveTitle", "rightGraveTitle", "leftGraveCount", "rightGraveCount", "toast", "modal", "modalTitle", "modalText", "modalHomeBtn", "modalRestartBtn",
    "correctionModeCheckbox", "correctionPanel", "correctionText", "approveAiStepBtn", "changeAiStepBtn", "takeOverAiTurnBtn",
  ]) dom[id] = document.getElementById(id);
}

function bindEvents() {
  dom.startGameBtn.addEventListener("click", () => { newGame(); showView("game"); });
  dom.openSettingsBtn.addEventListener("click", () => { syncSettingsUI(); showView("settings"); });
  dom.settingsBackBtn.addEventListener("click", () => showView("home"));
  dom.gameBackBtn.addEventListener("click", () => { interruptCurrentGame(); hideModal(); showView("home"); });
  dom.newGameBtn.addEventListener("click", () => newGame());
  dom.endTurnBtn.addEventListener("click", async () => {
    if (!state || !state.combo.active || state.locked) return;
    if (isCorrectionInputActive()) {
      await completeCorrectionInput(["stop"], { type: "stop", successCapture: false, captured: null, lastMove: null, invalid: false });
      return;
    }
    if (state.currentPlayer !== HUMAN || state.aiThinking) return;
    recordTurnAction(HUMAN, ["stop"], { type: "stop", successCapture: false, captured: null, lastMove: null, invalid: false }, {});
    state.combo = { active: false, r: null, c: null };
    state.selected = null;
    endTurn();
  });
  if (dom.difficultySelect) dom.difficultySelect.addEventListener("change", () => { saveDifficulty(dom.difficultySelect.value); syncSettingsUI(); });
  dom.comboRuleCheckbox.addEventListener("change", () => { saveComboRule(dom.comboRuleCheckbox.checked); syncSettingsUI(); });
  dom.correctionModeCheckbox.addEventListener("change", () => { saveCorrectionMode(dom.correctionModeCheckbox.checked); syncSettingsUI(); });
  dom.aiDelayRange.addEventListener("input", () => { saveActionDurationSeconds(dom.aiDelayRange.value); syncSettingsUI(); });
  dom.approveAiStepBtn.addEventListener("click", () => resolveAiCorrection("approve"));
  dom.changeAiStepBtn.addEventListener("click", () => resolveAiCorrection("change"));
  dom.takeOverAiTurnBtn.addEventListener("click", () => resolveAiCorrection("takeover"));
  dom.modalHomeBtn.addEventListener("click", () => { interruptCurrentGame(); hideModal(); showView("home"); });
  dom.modalRestartBtn.addEventListener("click", () => { hideModal(); newGame(); showView("game"); });
}

function showView(name) {
  dom.homeView.classList.toggle("active", name === "home");
  dom.settingsView.classList.toggle("active", name === "settings");
  dom.gameView.classList.toggle("active", name === "game");
  document.body.classList.toggle("is-game-view", name === "game");
}

function syncSettingsUI() {
  const difficulty = loadDifficulty();
  if (dom.difficultySelect) dom.difficultySelect.value = difficulty;
  if (dom.difficultyHelp) dom.difficultyHelp.textContent = DIFFICULTIES[difficulty].help;
  dom.comboRuleCheckbox.checked = loadComboRule();
  dom.correctionModeCheckbox.checked = loadCorrectionMode();
  const actionDuration = loadActionDurationSeconds();
  dom.aiDelayRange.value = actionDuration.toFixed(1);
  dom.aiDelayValue.textContent = formatSeconds(actionDuration);
  syncActionDurationCss();
}

function createBoardButtons() {
  dom.board.innerHTML = "";
  dom.boardButtons = [];
  for (let r = 0; r < ROWS; r += 1) {
    for (let c = 0; c < COLS; c += 1) {
      const cell = document.createElement("div");
      cell.className = "cell";
      const button = document.createElement("button");
      button.className = "piece-btn hidden-piece";
      button.type = "button";
      button.dataset.r = String(r);
      button.dataset.c = String(c);
      button.textContent = "暗";
      button.addEventListener("click", () => onCellClick(r, c));
      cell.appendChild(button);
      dom.board.appendChild(cell);
      dom.boardButtons[r * COLS + c] = button;
    }
  }
}

function newGame(startTurn = true) {
  cancelAiCorrection();
  if (aiWorkerRequests.size) recycleAiWorker();
  aiRunId += 1;
  const pieces = [];
  let id = 1;
  for (const color of ["red", "black"]) {
    for (const [kind, count] of Object.entries(PIECE_COUNTS)) {
      for (let i = 0; i < count; i += 1) pieces.push(makePiece(color, kind, `${color}-${kind}-${id++}`));
    }
  }
  shuffle(pieces);
  const board = Array.from({ length: ROWS }, () => Array(COLS).fill(null));
  let idx = 0;
  for (let r = 0; r < ROWS; r += 1) for (let c = 0; c < COLS; c += 1) board[r][c] = pieces[idx++];
  const firstPlayer = Math.random() < 0.5 ? HUMAN : AI;
  state = {
    board,
    selected: null,
    turnColor: null,
    playerColor: { [HUMAN]: null, [AI]: null },
    currentPlayer: firstPlayer,
    aiThinking: false,
    locked: false,
    captured: [],
    lastMove: null,
    lastCapturedId: null,
    pendingAction: null,
    animation: null,
    actionViz: null,
    comboRule: loadComboRule(),
    combo: { active: false, r: null, c: null },
    turnActions: [],
    turnHistory: [],
    positionHistory: [],
    positionCounts: Object.create(null),
    completedTurns: 0,
    atomicPly: 0,
    aiSearchInfo: null,
    correction: {
      inputMode: null,
      takeOver: false,
      proposedAction: null,
      proposalContext: null,
      inputContext: null,
      rejectedAction: null,
      resolveProposal: null,
      resolveInput: null,
    },
  };
  if (state.currentPlayer === AI && startTurn) {
    state.aiThinking = true;
    setStatus("AI 正在行動", "");
    render();
    scheduleAiMove();
  } else {
    setStatus("請先翻一顆棋。", "");
    render();
  }
}

function interruptCurrentGame() {
  cancelAiCorrection();
  if (aiWorkerRequests.size) recycleAiWorker();
  aiRunId += 1;
  if (!state) return;
  state.aiThinking = false;
  state.locked = true;
  state.pendingAction = null;
  state.animation = null;
}

function generateLegalActions(actor, comboPos = null) {
  if (!state) return [];
  const color = state.playerColor[actor];
  if (!color) return generateActions(state.board, "red", {
    includeFlips:true, includeMoves:false, includeCaptures:false, includeDarkCaptures:false,
  });
  const activeCombo = comboPos || (state.combo.active && state.currentPlayer === actor ? {r:state.combo.r,c:state.combo.c} : null);
  if (activeCombo) return [["stop"], ...generateCaptureActionsFrom(state.board,color,activeCombo,{includeDark:isComboRuleEnabled()})];
  return generateAllowedOpeningActions(state.board,actor,color);
}
function shuffle(array) {
  for (let i = array.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [array[i], array[j]] = [array[j], array[i]];
  }
}

function getButton(r, c) { return dom.boardButtons[r * COLS + c]; }

function render() {
  if (!state) return;
  const correctionInput = isCorrectionInputActive();
  const legalTargets = new Set();
  const selected = state.combo.active ? { r: state.combo.r, c: state.combo.c } : state.selected;
  if (selected && state.turnColor) {
    const actions = state.combo.active
      ? generateCaptureActionsFrom(state.board, state.turnColor, selected, { includeDark: isComboRuleEnabled() })
      : generateActions(state.board, state.turnColor, { includeFlips: false, includeMoves: true, includeCaptures: true, includeDarkCaptures: isComboRuleEnabled() })
          .filter((a) => a[1] === selected.r && a[2] === selected.c)
          .filter((a) => !evaluateHumanOpeningPolicy(state.board, a).forbidden);
    for (const action of actions) legalTargets.add(`${action[3]},${action[4]}`);
  }

  const pendingSource = actionSource(state.pendingAction);
  const pendingDest = actionDestination(state.pendingAction);
  const animAction = state.animation ? state.animation.action : null;
  const animResult = state.animation ? state.animation.result : null;
  const animSource = actionSource(animAction);
  const animDest = actionDestination(animAction);

  for (let r = 0; r < ROWS; r += 1) {
    for (let c = 0; c < COLS; c += 1) {
      const piece = state.board[r][c];
      const btn = getButton(r, c);
      const cell = btn.parentElement;
      const isLastMove = state.lastMove && state.lastMove.r === r && state.lastMove.c === c;
      const oldCapturedGhost = cell.querySelector(".capture-target-ghost");
      if (oldCapturedGhost) oldCapturedGhost.remove();
      cell.className = "cell";
      cell.style.removeProperty("--motion-duration");
      if (isLastMove) cell.classList.add("last-move-cell");
      if (samePos(pendingSource, { r, c })) cell.classList.add("preview-source");
      if (samePos(pendingDest, { r, c })) cell.classList.add("preview-target");
      if (samePos(animSource, { r, c })) cell.classList.add("anim-from-cell");
      if (samePos(animDest, { r, c })) {
        cell.classList.add("anim-to-cell");
        if (animAction && animAction[0] === "darkCapture" && animResult && !animResult.successCapture) cell.classList.add("anim-fail-cell");
      }
      if (state.combo.active && state.combo.r === r && state.combo.c === c) cell.classList.add("combo-anchor");

      btn.disabled = state.locked || (state.aiThinking && !correctionInput) || (state.currentPlayer === AI && !correctionInput);
      btn.className = "piece-btn";
      btn.style.removeProperty("--move-from-x");
      btn.style.removeProperty("--move-from-y");
      btn.style.removeProperty("--lunge-x");
      btn.style.removeProperty("--lunge-y");
      btn.style.removeProperty("--lunge-return-x");
      btn.style.removeProperty("--lunge-return-y");
      btn.style.removeProperty("--motion-duration");
      btn.textContent = "";
      if (!piece) {
        btn.classList.add("empty");
      } else if (!piece.faceUp) {
        btn.classList.add("hidden-piece");
        btn.textContent = "暗";
      } else {
        btn.classList.add(piece.color === "red" ? "red-piece" : "black-piece");
        btn.textContent = pieceName(piece);
      }
      if (selected && selected.r === r && selected.c === c) btn.classList.add("selected");
      if (legalTargets.has(`${r},${c}`)) btn.classList.add("hint-target");
      if (samePos(animDest, { r, c }) && animAction) {
        btn.style.setProperty("--motion-duration", `${state.animation.motionDurationMs}ms`);
        if (animAction[0] === "flip" || (animAction[0] === "darkCapture" && animResult && animResult.phase === "reveal")) btn.classList.add("flip-anim");
        else if (animAction[0] === "move") btn.classList.add("move-anim");
        else if (animAction[0] === "capture" || (animAction[0] === "darkCapture" && animResult && animResult.successCapture)) btn.classList.add("capture-anim");
        else if (animAction[0] === "darkCapture" && animResult && !animResult.successCapture) btn.classList.add("fail-anim");
      }
    }
  }

  applyBoardMotionStyles(animAction, animResult);

  dom.humanColorLabel.textContent = colorLabel(state.playerColor[HUMAN]);
  dom.aiColorLabel.textContent = colorLabel(state.playerColor[AI]);
  dom.turnOrb.textContent = correctionInput ? "示範" : state.aiThinking && !state.pendingAction && !state.locked ? "思考" : state.turnColor === null ? "先翻" : state.combo.active && state.currentPlayer === HUMAN ? "連吃" : state.currentPlayer === HUMAN ? "您" : "AI";
  dom.turnOrb.title=state.aiSearchInfo?`AI ${state.aiSearchInfo.elapsedMs} ms／深度 ${state.aiSearchInfo.depth}／${state.aiSearchInfo.nodes} 節點`:"";
  dom.endTurnBtn.classList.toggle("hidden", !(state.combo.active && !state.locked && (correctionInput || (state.currentPlayer === HUMAN && !state.aiThinking))));
  renderGraveyard();
}

function setMotionVector(element, sourceButton, destinationButton, durationMs) {
  if (!element || !sourceButton || !destinationButton) return;
  // offsetLeft/Top are local layout coordinates, unaffected by the rotated/scaled stage.
  const localCenter = button => ({
    x: button.parentElement.offsetLeft + button.offsetLeft + button.offsetWidth / 2,
    y: button.parentElement.offsetTop + button.offsetTop + button.offsetHeight / 2,
  });
  const source = localCenter(sourceButton), destination = localCenter(destinationButton);
  const fromX = source.x - destination.x, fromY = source.y - destination.y;
  element.style.setProperty("--move-from-x", `${fromX}px`);
  element.style.setProperty("--move-from-y", `${fromY}px`);
  element.style.setProperty("--lunge-x", `${-fromX * 0.42}px`);
  element.style.setProperty("--lunge-y", `${-fromY * 0.42}px`);
  element.style.setProperty("--motion-duration", `${durationMs}ms`);
}

function appendCapturedTargetGhost(destinationCell, captured, durationMs) {
  if (!destinationCell || !captured) return;
  const ghost = document.createElement("span");
  ghost.className = `piece-btn capture-target-ghost ${captured.color === "red" ? "red-piece" : "black-piece"}`;
  ghost.textContent = pieceName(captured);
  ghost.setAttribute("aria-hidden", "true");
  ghost.style.setProperty("--motion-duration", `${durationMs}ms`);
  destinationCell.appendChild(ghost);
}

function applyBoardMotionStyles(action, result) {
  if (!state || !state.animation || !action) return;
  const source = actionSource(action);
  const destination = actionDestination(action);
  if (!source || !destination) return;

  const sourceButton = getButton(source.r, source.c);
  const destinationButton = getButton(destination.r, destination.c);
  if (!sourceButton || !destinationButton) return;
  const durationMs = state.animation.motionDurationMs;
  const successfulTravel = action[0] === "move"
    || action[0] === "capture"
    || (action[0] === "darkCapture" && result && result.successCapture);

  if (successfulTravel) {
    const sourceCell = sourceButton.parentElement;
    const destinationCell = destinationButton.parentElement;
    destinationCell.classList.add("anim-motion-cell");
    sourceCell.style.setProperty("--motion-duration", `${durationMs}ms`);
    destinationCell.style.setProperty("--motion-duration", `${durationMs}ms`);
    setMotionVector(destinationButton, sourceButton, destinationButton, durationMs);
    if (result && result.captured) appendCapturedTargetGhost(destinationCell, result.captured, durationMs);
    return;
  }

  if (action[0] === "darkCapture" && result && result.phase !== "reveal" && !result.successCapture) {
    const sourceCell = sourceButton.parentElement;
    const destinationCell = destinationButton.parentElement;
    sourceCell.classList.add("anim-motion-cell");
    sourceCell.style.setProperty("--motion-duration", `${durationMs}ms`);
    destinationCell.style.setProperty("--motion-duration", `${durationMs}ms`);
    setMotionVector(sourceButton, sourceButton, destinationButton, durationMs);
    sourceButton.classList.add("fail-attacker-anim");
  }
}

function renderActionVisual() {
  const viz = state.actionViz;
  dom.actionVisual.classList.toggle("idle", !viz);
  dom.actionVisual.classList.toggle("pulse", Boolean(viz && viz.pulse));
  if (!viz) {
    dom.actionActor.textContent = "等待";
    dom.actionActor.className = "actor-pill";
    dom.actionKind.textContent = "上一步";
    dom.actionFrom.textContent = "起點";
    dom.actionFrom.className = "pos-chip muted";
    dom.actionTo.textContent = "目標";
    dom.actionTo.className = "pos-chip muted";
    dom.actionReveal.classList.add("hidden");
    dom.actionCaptured.classList.add("hidden");
    return;
  }
  dom.actionActor.textContent = viz.actor === AI ? "AI" : "您";
  dom.actionActor.className = `actor-pill ${viz.actor}`;
  dom.actionKind.textContent = viz.kindLabel || "動作";
  dom.actionFrom.textContent = posLabel(viz.from);
  dom.actionFrom.className = `pos-chip ${viz.from ? "active" : "muted"}`;
  dom.actionTo.textContent = posLabel(viz.to);
  dom.actionTo.className = `pos-chip ${viz.to ? "active" : "muted"}`;
  fillEventChip(dom.actionReveal, viz.revealed, viz.success === false ? "fail" : "reveal", viz.revealLabel || "翻");
  fillEventChip(dom.actionCaptured, viz.captured, "captured", "入墓");
}

function fillEventChip(el, piece, cls, label) {
  if (!piece) { el.className = "event-chip hidden"; el.innerHTML = ""; return; }
  el.className = `event-chip ${cls}`;
  el.innerHTML = `${label}<span class="event-piece ${piece.color === "red" ? "red-piece" : "black-piece"}">${pieceName(piece)}</span>`;
}

function renderGraveyard() {
  const captured = state.captured || [];
  const humanColor = state.playerColor[HUMAN];
  const aiColor = state.playerColor[AI];

  const leftPieces = humanColor
    ? captured.filter((piece) => piece.color === humanColor)
    : captured.filter((piece) => piece.color === "black");
  const rightPieces = aiColor
    ? captured.filter((piece) => piece.color === aiColor)
    : captured.filter((piece) => piece.color === "red");

  dom.capturedCount.textContent = String(captured.length);
  if (dom.leftGraveTitle) dom.leftGraveTitle.textContent = "您墳墓";
  if (dom.rightGraveTitle) dom.rightGraveTitle.textContent = "AI 墳墓";
  if (dom.leftGraveCount) dom.leftGraveCount.textContent = `${leftPieces.length}/16`;
  if (dom.rightGraveCount) dom.rightGraveCount.textContent = `${rightPieces.length}/16`;

  fillGraveList(dom.redGrave, leftPieces);
  fillGraveList(dom.blackGrave, rightPieces);
}

function fillGraveList(container, pieces) {
  const graveKey=JSON.stringify([pieces.map(p=>p.id),state.lastCapturedId]);
  if(container.dataset.graveRenderKey===graveKey)return;
  container.dataset.graveRenderKey=graveKey;
  container.innerHTML = "";
  container.classList.remove("empty-note");
  const ordered = [...pieces].reverse();

  for (let i = 0; i < 16; i += 1) {
    const piece = ordered[i] || null;
    const slot = document.createElement("span");
    slot.className = "grave-slot";

    if (!piece) {
      slot.classList.add("empty-slot");
      container.appendChild(slot);
      continue;
    }

    slot.classList.add("filled-slot");
    const chip = document.createElement("span");
    chip.className = `grave-piece ${piece.color === "red" ? "red-piece" : "black-piece"}`;
    if (state.lastCapturedId && piece.id === state.lastCapturedId) chip.classList.add("new-captured");
    chip.textContent = pieceName(piece);
    chip.title = `${colorLabel(piece.color)} ${pieceName(piece)}`;
    slot.appendChild(chip);
    container.appendChild(slot);
  }
}

function setStatus(main, detail = "") { dom.statusText.textContent = main; dom.detailText.textContent = detail; }
function showToast(message) {
  dom.toast.textContent = message;
  dom.toast.classList.remove("hidden");
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => dom.toast.classList.add("hidden"), 1500);
}

function showCorrectionPanel(message, inputActive = false) {
  dom.correctionText.textContent = message;
  dom.correctionPanel.classList.remove("hidden");
  dom.correctionPanel.classList.toggle("input-active", inputActive);
}

function hideCorrectionPanel() {
  if (!dom.correctionPanel) return;
  dom.correctionPanel.classList.add("hidden");
  dom.correctionPanel.classList.remove("input-active");
}

function requestAiCorrection(choice, comboPos) {
  if (!state || !state.correction) return Promise.resolve("approve");
  state.correction.proposedAction = [...choice.action];
  state.correction.proposalContext = choice.context;
  state.correction.inputMode = null;
  state.pendingAction = [...choice.action];
  state.actionViz = buildActionViz(AI, choice.action, null, "preview");
  showCorrectionPanel(comboPos ? "AI 的下一段連吃" : "AI 打算走這一步");
  render();
  return new Promise((resolve) => { state.correction.resolveProposal = resolve; });
}

function resolveAiCorrection(response) {
  if (!state || !state.correction || typeof state.correction.resolveProposal !== "function") return;
  const resolve = state.correction.resolveProposal;
  state.correction.resolveProposal = null;
  state.pendingAction = null;
  hideCorrectionPanel();
  resolve(response);
}

function beginCorrectionInput(mode, context, rejectedAction, comboPos) {
  state.correction.inputMode = mode;
  state.correction.inputContext = context;
  state.correction.rejectedAction = rejectedAction ? [...rejectedAction] : null;
  state.selected = null;
  state.combo = comboPos ? { active: true, r: comboPos.r, c: comboPos.c } : { active: false, r: null, c: null };
  showCorrectionPanel(mode === "change" ? "請示範這一個原子行動" : "本回合由您示範", true);
  render();
  return new Promise((resolve) => { state.correction.resolveInput = resolve; });
}

async function completeCorrectionInput(action, result) {
  if (!state || !state.correction || !state.correction.inputMode || result.invalid) return false;
  if (action[0] === "stop") recordTurnAction(AI, action, result, {});
  const resolve = state.correction.resolveInput;
  state.correction.resolveInput = null;
  state.correction.inputMode = null;
  state.correction.inputContext = null;
  state.correction.rejectedAction = null;
  state.selected = null;
  state.combo = {active:false,r:null,c:null};
  hideCorrectionPanel();
  render();
  if (typeof resolve === "function") resolve({action:[...action],result});
  return true;
}
function cancelAiCorrection() {
  if (!state || !state.correction) return;
  if (typeof state.correction.resolveProposal === "function") state.correction.resolveProposal("cancel");
  if (typeof state.correction.resolveInput === "function") state.correction.resolveInput({ cancelled: true });
  state.correction.resolveProposal = null;
  state.correction.resolveInput = null;
  state.correction.inputMode = null;
  state.correction.takeOver = false;
  state.pendingAction = null;
  hideCorrectionPanel();
}

function createWorkerStateSnapshot() {
  // Hidden identity, color, kind, and ID never cross the worker boundary.
  return {
    board:state.board.map(row=>row.map(p=>!p?null:p.faceUp?{faceUp:true,color:p.color,kind:p.kind}:{faceUp:false})),
    playerColor:{...state.playerColor}, comboRule:state.comboRule,
    captured:state.captured.map(p=>({color:p.color,kind:p.kind,faceUp:true})),
  };
}
function ensureAiWorker() {
  if (aiWorker || typeof Worker !== "function") return aiWorker;
  try {
    const worker = new Worker(`./ai-worker.js?v=${APP_VERSION}`);
    aiWorker = worker;
    worker.addEventListener("message", event=>{
      if (aiWorker !== worker) return;
      const m=event.data||{}, pending=aiWorkerRequests.get(m.id);
      if (!pending || !["result","error"].includes(m.type)) return;
      aiWorkerRequests.delete(m.id); window.clearTimeout(pending.timer);
      pending.resolve(m.type==="result"?m.choice:null);
    });
    worker.addEventListener("error",()=>{if(aiWorker===worker)recycleAiWorker();});
    worker.addEventListener("messageerror",()=>{if(aiWorker===worker)recycleAiWorker();});
  } catch(error) { console.warn("AI Worker unavailable",error);aiWorker=null; }
  return aiWorker;
}
function recycleAiWorker() {
  if(aiWorker)aiWorker.terminate();aiWorker=null;
  for(const p of aiWorkerRequests.values()){window.clearTimeout(p.timer);p.resolve(null);}
  aiWorkerRequests.clear();
}
function requestWorkerMessage(payload) {
  const worker=ensureAiWorker();if(!worker)return Promise.resolve(null);
  const id=++aiWorkerRequestId;
  return new Promise(resolve=>{
    const timer=window.setTimeout(()=>{if(aiWorker===worker)recycleAiWorker();},payload.options.ms+900);
    aiWorkerRequests.set(id,{resolve,timer});
    try{worker.postMessage({...payload,id});}catch(error){recycleAiWorker();}
  });
}
function tacticalOptions(comboPos) {
  const d=DIFFICULTIES[loadDifficulty()];
  return {ms:comboPos?d.comboThinkMs:d.thinkMs,depth:d.maxDepth,rootLimit:d.rootLimit,beam:d.beam,maxNodes:d.maxNodes};
}
async function chooseTacticalAiAction(comboPos=null, forceFallback=false) {
  if(!state)return null;
  const game=state,epoch=aiRunId,started=nowMs();
  const legal=generateLegalActions(AI,comboPos).map(action=>({action,penalty:action[0]==="move"?evaluateAiOpeningPolicy(state.board,action,state.playerColor[AI],state.playerColor[HUMAN]).penalty:0}));
  if(!legal.length)return null;
  const snapshot=createWorkerStateSnapshot(),options=tacticalOptions(comboPos);
  let choice=forceFallback?null:await requestWorkerMessage({type:"think",snapshot,legal,comboPos,options});
  if(state!==game||aiRunId!==epoch)return null;
  const valid=c=>c&&Array.isArray(c.action)&&legal.some(row=>sameAction(row.action,c.action));
  let fallback=false;
  if(!valid(choice)) {
    fallback=true;
    // Small, bounded search only if the Worker is unavailable or times out.
    choice=DarkChessAI.choose(snapshot,legal,comboPos,{ms:45,depth:2,rootLimit:8,beam:5,maxNodes:3000});
  }
  if(!valid(choice))return null;
  state.aiSearchInfo={engine:"tactical-expectimax",elapsedMs:Math.round(nowMs()-started),depth:choice.depth,nodes:choice.nodes,candidates:legal.length,fallback};
  return choice;
}
async function onCellClick(r, c) {
  const correctionInput = isCorrectionInputActive();
  if (!state || state.locked || (state.aiThinking && !correctionInput) || (state.currentPlayer === AI && !correctionInput)) return;
  const actor = correctionInput ? AI : HUMAN;
  const piece = state.board[r][c];

  if (state.combo.active) {
    const src = { r: state.combo.r, c: state.combo.c };
    if (r === src.r && c === src.c) { showToast("連吃中，只能點可食用目標，或結束回合。"); return; }
    if (!piece) { showToast("連吃中不能移動到空格。"); return; }
    state.selected = src;
    render();
    await tryMoveOrCapture(src, { r, c }, actor);
    return;
  }

  if (!piece) {
    if (state.selected) await tryMoveOrCapture(state.selected, { r, c }, actor);
    return;
  }

  if (!piece.faceUp) {
    if (state.selected) {
      await tryMoveOrCapture(state.selected, { r, c }, actor);
      return;
    }
    const action = ["flip", r, c];
    const result = await performVisibleAction(action, actor, { preview: false });
    if (!result.invalid) {
      if (correctionInput) await completeCorrectionInput(action, result);
      else endTurn();
    }
    return;
  }

  if (state.turnColor === null) { showToast("請先翻棋。"); return; }

  if (piece.color === state.turnColor) {
    if (state.selected && state.selected.r === r && state.selected.c === c) state.selected = null;
    else state.selected = { r, c };
    render();
    return;
  }

  if (state.selected) await tryMoveOrCapture(state.selected, { r, c }, actor);
  else showToast("請先選取自己的明棋。");
}

async function tryMoveOrCapture(src, dst, actor = HUMAN) {
  const moving = state.board[src.r][src.c];
  const target = state.board[dst.r][dst.c];
  const inCombo = state.combo.active;

  if (!moving || !moving.faceUp) { state.selected = null; state.combo = { active: false, r: null, c: null }; showToast("來源無效，請重新選棋。"); render(); return; }
  if (moving.color !== state.turnColor) { state.selected = null; showToast("只能操作目前輪到的顏色。"); render(); return; }
  if (inCombo && (src.r !== state.combo.r || src.c !== state.combo.c)) { state.selected = { r: state.combo.r, c: state.combo.c }; showToast("連吃中不能換棋。"); render(); return; }

  if (!target) {
    if (inCombo) { showToast("連吃給的是食用機會，不能移動到空格。"); return; }
    if (!canMoveToEmpty(state.board, src, dst)) { showToast("一般移動只能上下左右一格。"); return; }
    const action = ["move", src.r, src.c, dst.r, dst.c];
    const policy = actor === HUMAN
      ? evaluateHumanOpeningPolicy(state.board, action)
      : evaluateAiOpeningPolicy(state.board, action, state.playerColor[AI], state.playerColor[HUMAN]);
    if (policy.forbidden) {
      if (actor === HUMAN) rejectHumanPerpetualChase();
      else showToast("這一步會觸發重複局面限制");
      return;
    }
    const result = await performVisibleAction(action, actor);
    if (result.invalid) return;
    if (actor === AI && isCorrectionInputActive()) await completeCorrectionInput(action, result);
    else afterHumanAction(result);
    return;
  }

  if (!target.faceUp) {
    if (!isComboRuleEnabled()) { showToast("目前不能直接吃暗棋。"); return; }
    if (!canAttemptHiddenCapturePath(state.board, src, dst)) {
      showToast(moving.kind === "C" ? "炮／包食用必須跳吃。" : "一般棋只能食用相鄰暗棋。");
      return;
    }
    const action = ["darkCapture", src.r, src.c, dst.r, dst.c];
    const result = await performVisibleAction(action, actor);
    if (result.invalid) return;
    if (actor === AI && isCorrectionInputActive()) await completeCorrectionInput(action, result);
    else afterHumanAction(result);
    return;
  }

  if (target.color === moving.color) { showToast("不能吃自己的棋。"); return; }
  if (!canCapture(state.board, src, dst)) { showToast("這顆棋不能這樣吃。"); return; }
  const action = ["capture", src.r, src.c, dst.r, dst.c];
  const result = await performVisibleAction(action, actor);
  if (result.invalid) return;
  if (actor === AI && isCorrectionInputActive()) await completeCorrectionInput(action, result);
  else afterHumanAction(result);
}

function afterHumanAction(result) {
  const winner = checkWinner(state.board);
  if (winner !== null) { state.combo = { active: false, r: null, c: null }; state.selected = null; render(); showWinner(winner); return; }

  if (isComboRuleEnabled() && result.successCapture && result.lastMove) {
    const pos = { r: result.lastMove.r, c: result.lastMove.c };
    state.combo = { active: true, r: pos.r, c: pos.c };
    state.selected = pos;
    if (hasCaptureOpportunityFrom(state.board, state.turnColor, pos, { includeDark: true })) {
      setStatus("可連吃", "");
      render();
      return;
    }
  }
  state.combo = { active: false, r: null, c: null };
  state.selected = null;
  endTurn();
}

function endTurn() {
  hideCorrectionPanel();
  state.selected = null;
  state.combo = { active: false, r: null, c: null };
  if (state.turnColor === null) { render(); setStatus("請先翻棋", ""); return; }

  const finishedPlayer = state.currentPlayer;
  const nextPlayer = finishedPlayer === HUMAN ? AI : HUMAN;
  const nextColor = state.playerColor[nextPlayer];
  finalizeTurnHistory(finishedPlayer, nextColor);

  state.currentPlayer = nextPlayer;
  state.turnColor = nextColor;

  if (!hasAnyAllowedOpeningAction(state.board, state.currentPlayer, state.turnColor)) {
    const winnerPlayer = state.currentPlayer === HUMAN ? AI : HUMAN;
    state.locked = true;
    render();
    if (state.currentPlayer === HUMAN && hasAnyAction(state.board, state.turnColor)) {
      showToast("禁止長追");
      showModal("禁止長追", "您沒有其他可行動作，依規則判負。AI 獲勝。");
    } else {
      showModal("遊戲結束", winnerPlayer === HUMAN ? "您獲勝。" : "AI 獲勝。");
    }
    return;
  }

  if (state.currentPlayer === AI) {
    state.aiThinking = true;
    setStatus("AI 正在思考", "");
    render();
    scheduleAiMove();
  } else {
    state.aiThinking = false;
    setStatus("輪到您", "");
    render();
  }
}

function scheduleAiMove() {
  const game=state,epoch=aiRunId;
  window.setTimeout(()=>{
    if(state!==game||aiRunId!==epoch||!state.aiThinking||state.currentPlayer!==AI)return;
    void aiMove().catch(error=>{if(state===game&&state.aiThinking)void recoverAiMoveFailure(error);});
  },40);
}
async function recoverAiMoveFailure(error) {
  console.error("AI turn failed",error);
  if(!state||state.currentPlayer!==AI)return;
  const game=state,runId=++aiRunId;
  cancelAiCorrection();recycleAiWorker();
  state.locked=false;state.pendingAction=null;state.animation=null;state.aiThinking=true;
  try{
    if(!state.turnActions.some(event=>event&&event.actor===AI)){
      const choice=await chooseTacticalAiAction(null,true);
      if(!isAiRunActive(runId)||state!==game)return;
      if(!choice){state.aiThinking=false;showWinner(state.playerColor[HUMAN]);return;}
      const result=await performVisibleAction(choice.action,AI,{runId});
      if(!isAiRunActive(runId)||state!==game)return;
      if(result.invalid)throw new Error("AI recovery action invalid");
      const winner=checkWinner(state.board);if(winner!==null){state.aiThinking=false;showWinner(winner);return;}
    }
    if(state!==game||!isAiRunActive(runId))return;
    state.locked=false;state.pendingAction=null;state.aiThinking=false;endTurn();
  }catch(recoveryError){
    if(state!==game||aiRunId!==runId)return;
    console.error("AI recovery failed",recoveryError);
    state.locked=false;state.aiThinking=false;state.pendingAction=null;
    showToast("AI 行動發生錯誤，請重新開始");render();
  }
}
async function aiMove() {
  if(!state)return;
  const runId=++aiRunId;
  let comboPos=null,takeOver=false,guard=0;
  while(guard++<MAX_COMBO_STEPS+1){
    let action,result=null;
    if(takeOver){
      const demonstrated=await beginCorrectionInput("takeover",null,null,comboPos);
      if(!isAiRunActive(runId)||demonstrated.cancelled)return;
      action=demonstrated.action;result=demonstrated.result;
    }else{
      const choice=await chooseTacticalAiAction(comboPos);
      if(!isAiRunActive(runId))return;
      if(!choice)throw new Error("AI 沒有回傳合法行動");
      action=choice.action;
      const initialFlip=state.turnColor===null&&action[0]==="flip";
      if(loadCorrectionMode()&&!initialFlip){
        const response=await requestAiCorrection(choice,comboPos);
        if(!isAiRunActive(runId)||response==="cancel")return;
        if(response!=="approve"){
          takeOver=response==="takeover";
          const demonstrated=await beginCorrectionInput(takeOver?"takeover":"change",null,takeOver?null:action,comboPos);
          if(!isAiRunActive(runId)||demonstrated.cancelled)return;
          action=demonstrated.action;result=demonstrated.result;
        }
      }
      if(!result&&action[0]==="stop"){
        result={type:"stop",successCapture:false,captured:null,lastMove:null,invalid:false};
        recordTurnAction(AI,action,result,{});
      }else if(!result){result=await performVisibleAction(action,AI,{runId,combo:Boolean(comboPos)});}
    }
    if(!isAiRunActive(runId))return;
    if(!result||result.invalid)throw new Error("AI 行動無效");
    const winner=checkWinner(state.board);
    if(winner!==null){state.aiThinking=false;state.pendingAction=null;render();showWinner(winner);return;}
    if(action[0]==="stop"||!isComboRuleEnabled()||!result.successCapture||!result.lastMove)break;
    comboPos={r:result.lastMove.r,c:result.lastMove.c};
    if(!hasCaptureOpportunityFrom(state.board,state.playerColor[AI],comboPos,{includeDark:true}))break;
  }
  if(!isAiRunActive(runId))return;
  state.pendingAction=null;state.aiThinking=false;state.correction.takeOver=false;endTurn();
}
function isAiRunActive(runId) { return Boolean(state && state.aiThinking && state.currentPlayer === AI && runId === aiRunId); }

function cancelledAction(){return {type:"cancelled",invalid:true,successCapture:false,captured:null,lastMove:null};}
async function performVisibleAction(action,actor,options={}) {
  if(!state||!action)return cancelledAction();
  const game=state,epoch=aiRunId;
  const active=()=>state===game&&aiRunId===epoch&&(!options.runId||isAiRunActive(options.runId));
  if(!active())return cancelledAction();
  const historyMeta=captureActionHistoryMeta(state.board,action);
  state.locked=true;state.pendingAction=action;
  state.actionViz=buildActionViz(actor,action,null,"preview");state.actionViz.pulse=true;
  let result;
  if(action[0]==="darkCapture"){
    result=await performVisibleDarkCapture(action,actor,active);
    if(!active())return cancelledAction();
    recordTurnAction(actor,action,result,historyMeta);
  }else{
    result=applyAction(state.board,action);
    if(action[0]==="flip"&&state.turnColor===null){
      const [,r,c]=action,flipped=state.board[r][c];
      if(flipped){const other=actor===HUMAN?AI:HUMAN;state.playerColor[actor]=flipped.color;state.playerColor[other]=opponentColor(flipped.color);state.turnColor=flipped.color;}
    }
    if(result.captured){const captured={...result.captured,faceUp:true};state.captured.push(captured);state.lastCapturedId=captured.id||null;result.captured=captured;}
    state.lastMove=result.lastMove?{kind:action[0],...result.lastMove}:actionDestination(action);
    recordTurnAction(actor,action,result,historyMeta);
    state.actionViz=buildActionViz(actor,action,result,"done");
    await playAnimation(action,result);
    if(!active())return cancelledAction();
  }
  state.lastCapturedId=null;state.pendingAction=null;state.locked=false;render();return result;
}
async function performVisibleDarkCapture(action,actor,active) {
  const [,sr,sc,dr,dc]=action,src={r:sr,c:sc},dst={r:dr,c:dc};
  if(!canAttemptHiddenCapturePath(state.board,src,dst))return {type:"darkCapture",invalid:true,successCapture:false,captured:null,lastMove:null};
  const target=state.board[dr][dc];if(target)target.faceUp=true;
  const revealed=target?{...target,faceUp:true}:null;
  const reveal={type:"darkCapture",phase:"reveal",successCapture:false,captured:null,revealed,lastMove:dst,invalid:false};
  state.lastMove={kind:"darkReveal",...dst};state.actionViz=buildActionViz(actor,action,reveal,"reveal");
  await playAnimation(["flip",dr,dc],reveal);if(!active())return cancelledAction();
  if(canCapture(state.board,src,dst)){
    const captured={...state.board[dr][dc],faceUp:true};
    state.board[dr][dc]=state.board[sr][sc];state.board[sr][sc]=null;
    state.captured.push(captured);state.lastCapturedId=captured.id||null;
    const result={type:"darkCapture",successCapture:true,captured,revealed,lastMove:dst,invalid:false};
    state.lastMove={kind:"darkCapture",...dst};state.actionViz=buildActionViz(actor,action,result,"done");
    await playAnimation(action,result);return active()?result:cancelledAction();
  }
  const fail={type:"darkCapture",successCapture:false,captured:null,revealed,lastMove:dst,invalid:false};
  state.lastMove={kind:"darkCaptureFail",...dst};state.actionViz=buildActionViz(actor,action,fail,"fail");
  await playAnimation(action,fail);return active()?fail:cancelledAction();
}
async function playAnimation(action,result) {
  const game=state,epoch=aiRunId,duration=actionMotionDuration();
  const id=`${Date.now()}-${Math.random()}`;
  state.animation={id,action:[...action],motionDurationMs:duration,result:result?{...result,revealed:result.revealed?{...result.revealed}:null,captured:result.captured?{...result.captured}:null}:null};
  render();
  // Allow the first paint before starting the visible animation timer.
  await new Promise(resolve=>{
    const timer=window.setTimeout(resolve,50);
    if(typeof window.requestAnimationFrame==="function")window.requestAnimationFrame(()=>{window.clearTimeout(timer);resolve();});
  });
  await sleep(duration);
  if(state!==game||aiRunId!==epoch)return;
  if(state.animation&&state.animation.id===id)state.animation=null;
  if(state.actionViz)state.actionViz.pulse=false;
}
function buildActionViz(actor, action, result = null, phase = "preview") {
  const kind = action[0];
  const from = actionSource(action);
  const to = actionDestination(action);
  let kindLabel = "行動";
  if (kind === "flip") kindLabel = phase === "preview" ? "翻" : "翻開";
  if (kind === "move") kindLabel = phase === "preview" ? "移" : "移動";
  if (kind === "capture") kindLabel = phase === "preview" ? "吃" : "食用";
  if (kind === "darkCapture") kindLabel = phase === "reveal" ? "翻暗棋" : phase === "fail" ? "失敗" : phase === "preview" ? "探暗棋" : "食用";
  let revealed = result && result.revealed ? result.revealed : null;
  if (!revealed && kind === "flip" && to && state.board[to.r] && state.board[to.r][to.c]) {
    revealed = state.board[to.r][to.c];
  }
  if (!revealed && phase === "fail" && to && state.board[to.r] && state.board[to.r][to.c]) {
    revealed = state.board[to.r][to.c];
  }

  return {
    actor,
    kindLabel,
    from,
    to,
    revealed,
    revealLabel: "翻出",
    captured: result && result.captured ? result.captured : null,
    success: result ? result.successCapture : null,
    pulse: true,
  };
}

function actionSource(action) { if (!action) return null; if (["move", "capture", "darkCapture"].includes(action[0])) return { r: action[1], c: action[2] }; return null; }
function actionDestination(action) { if (!action) return null; if (action[0] === "flip") return { r: action[1], c: action[2] }; if (["move", "capture", "darkCapture"].includes(action[0])) return { r: action[3], c: action[4] }; return null; }

function generateActions(board, color, options = {}) {
  const includeFlips = options.includeFlips !== false;
  const includeMoves = options.includeMoves !== false;
  const includeCaptures = options.includeCaptures !== false;
  const includeDarkCaptures = Boolean(options.includeDarkCaptures);
  const actions = [];
  if (includeFlips) {
    for (let r = 0; r < ROWS; r += 1) for (let c = 0; c < COLS; c += 1) if (board[r][c] && !board[r][c].faceUp) actions.push(["flip", r, c]);
  }
  for (let r = 0; r < ROWS; r += 1) {
    for (let c = 0; c < COLS; c += 1) {
      const piece = board[r][c];
      if (!piece || !piece.faceUp || piece.color !== color) continue;
      if (includeMoves) for (const nb of neighbors(r, c)) if (board[nb.r][nb.c] === null) actions.push(["move", r, c, nb.r, nb.c]);
      if (includeCaptures || includeDarkCaptures) {
        for (const action of generateCaptureActionsFrom(board, color, { r, c }, { includeDark: includeDarkCaptures })) {
          if (action[0] === "capture" && !includeCaptures) continue;
          if (action[0] === "darkCapture" && !includeDarkCaptures) continue;
          if (!actions.some((a) => sameAction(a, action))) actions.push(action);
        }
      }
    }
  }
  return actions;
}

function generateCaptureActionsFrom(board, color, src, options = {}) {
  const includeDark = Boolean(options.includeDark);
  const actions = [];
  const attacker = board[src.r][src.c];
  if (!attacker || !attacker.faceUp || attacker.color !== color) return actions;
  for (let rr = 0; rr < ROWS; rr += 1) {
    for (let cc = 0; cc < COLS; cc += 1) {
      if (rr === src.r && cc === src.c) continue;
      const target = board[rr][cc];
      if (!target) continue;
      const dst = { r: rr, c: cc };
      if (!target.faceUp) {
        if (includeDark && canAttemptHiddenCapturePath(board, src, dst)) actions.push(["darkCapture", src.r, src.c, rr, cc]);
        continue;
      }
      if (target.color !== color && canCapture(board, src, dst)) actions.push(["capture", src.r, src.c, rr, cc]);
    }
  }
  return actions;
}

function hasCaptureOpportunityFrom(board, color, src, options = {}) { return generateCaptureActionsFrom(board, color, src, options).length > 0; }
function generateNonFlipActions(board, color) { return generateActions(board, color, { includeFlips: false, includeMoves: true, includeCaptures: true, includeDarkCaptures: false }); }

function visibleFriendlySupport(board, pos, color) {
  let count = 0;
  for (let r = 0; r < ROWS; r += 1) {
    for (let c = 0; c < COLS; c += 1) {
      if (r === pos.r && c === pos.c) continue;
      const piece = board[r][c];
      if (!piece || !piece.faceUp || piece.color !== color) continue;
      const hypothetical = { ...board[pos.r][pos.c], color: opponentColor(color), faceUp: true };
      if (canHypotheticalCapture(board, { r, c }, pos, hypothetical)) count += 1;
    }
  }
  return count;
}

function nowMs() {
  return typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : Date.now();
}

function visiblePositionKey(board, nextColor) {
  const cells = [];
  for (let r = 0; r < ROWS; r += 1) {
    for (let c = 0; c < COLS; c += 1) {
      const piece = board[r][c];
      if (!piece) cells.push(".");
      else if (!piece.faceUp) cells.push("D");
      else cells.push(`${piece.color === "red" ? "r" : "b"}${piece.kind}`);
    }
  }
  return `${nextColor || "none"}|${cells.join(",")}`;
}

function captureActionHistoryMeta(board, action) {
  const src = actionSource(action);
  const dst = actionDestination(action);
  const attacker = src && board[src.r] ? board[src.r][src.c] : null;
  const target = dst && board[dst.r] ? board[dst.r][dst.c] : null;
  return {
    source: src ? { ...src } : null,
    destination: dst ? { ...dst } : null,
    movedPieceId: attacker ? attacker.id : null,
    moverKind: attacker && attacker.faceUp ? attacker.kind : null,
    targetPieceId: target ? target.id : null,
  };
}

function recordTurnAction(actor, action, result, meta) {
  if (!state || !result || result.invalid) return;
  state.atomicPly = Number(state.atomicPly || 0) + 1;
  if (!Array.isArray(state.turnActions)) state.turnActions = [];
  state.turnActions.push({
    actor,
    kind: action[0],
    action: [...action],
    source: meta && meta.source ? { ...meta.source } : null,
    destination: meta && meta.destination ? { ...meta.destination } : actionDestination(action),
    movedPieceId: meta ? meta.movedPieceId : null,
    moverKind: meta ? meta.moverKind : null,
    targetPieceId: meta ? meta.targetPieceId : null,
    successCapture: Boolean(result.successCapture),
    capturedId: result.captured ? result.captured.id : null,
    revealedColor: result.revealed ? result.revealed.color : null,
    revealedKind: result.revealed ? result.revealed.kind : null,
  });
}

function finalizeTurnHistory(actor, nextColor) {
  if (!state) return;
  const actions = Array.isArray(state.turnActions) ? state.turnActions : [];
  const key = visiblePositionKey(state.board, nextColor);

  if (actions.length > 0) {
    const moveActions = actions.filter((item) => item.movedPieceId);
    const firstMove = moveActions[0] || null;
    const lastMove = moveActions.length > 0 ? moveActions[moveActions.length - 1] : null;
    const movedPieceId = lastMove ? lastMove.movedPieceId : null;
    const finalPos = movedPieceId ? findPiecePositionById(state.board, movedPieceId) : null;
    const chaseTargetIds = movedPieceId && finalPos ? threatenedEnemyIdsFrom(state.board, finalPos, state.playerColor[actor]) : [];
    const record = {
      actor,
      color: state.playerColor[actor],
      actions: actions.map((item) => ({ ...item, action: [...item.action] })),
      movedPieceId,
      moverKind: lastMove ? lastMove.moverKind : null,
      from: firstMove && firstMove.source ? { ...firstMove.source } : null,
      to: finalPos ? { ...finalPos } : lastMove && lastMove.destination ? { ...lastMove.destination } : null,
      hadCapture: actions.some((item) => item.successCapture),
      hadFlip: actions.some((item) => item.kind === "flip" || item.kind === "darkCapture"),
      chaseTargetIds,
      positionKey: key,
    };
    state.turnHistory.push(record);
    if (state.turnHistory.length > MAX_TURN_HISTORY) state.turnHistory.splice(0, state.turnHistory.length - MAX_TURN_HISTORY);
  }

  state.positionHistory.push(key);
  if (state.positionHistory.length > MAX_TURN_HISTORY) state.positionHistory.splice(0, state.positionHistory.length - MAX_TURN_HISTORY);
  state.positionCounts[key] = (state.positionCounts[key] || 0) + 1;
  state.turnActions = [];
  state.completedTurns = Number(state.completedTurns || 0) + 1;
}

function findPiecePositionById(board, id) {
  for (let r = 0; r < ROWS; r += 1) for (let c = 0; c < COLS; c += 1) {
    if (board[r][c] && board[r][c].id === id) return { r, c };
  }
  return null;
}

function threatenedEnemyIdsFrom(board, pos, color) {
  const ids = [];
  const attacker = board[pos.r][pos.c];
  if (!attacker || !attacker.faceUp || attacker.color !== color) return ids;
  for (let r = 0; r < ROWS; r += 1) for (let c = 0; c < COLS; c += 1) {
    const target = board[r][c];
    if (!target || !target.faceUp || target.color === color) continue;
    if (canCapture(board, pos, { r, c }) && target.id) ids.push(target.id);
  }
  return ids;
}

function evaluateOpeningPolicy(board, action, actor, actorColor, nextColor) {
  if (!state) return { forbidden: false, penalty: 0, reason: "" };
  if (action[0] !== "move") return { forbidden: false, penalty: 0, reason: "" };

  const [, sr, sc, dr, dc] = action;
  const attacker = board[sr] ? board[sr][sc] : null;
  if (!attacker || !attacker.faceUp || attacker.color !== actorColor) {
    return { forbidden: true, penalty: SEARCH_FORBIDDEN, reason: "invalid" };
  }

  const nextBoard = cloneBoard(board);
  const result = applyAction(nextBoard, action);
  if (result.invalid) return { forbidden: true, penalty: SEARCH_FORBIDDEN, reason: "invalid" };

  const nextKey = visiblePositionKey(nextBoard, nextColor);
  const count = state.positionCounts && state.positionCounts[nextKey] ? state.positionCounts[nextKey] : 0;
  if (count >= REPETITION_LIMIT - 1) {
    return { forbidden: true, penalty: SEARCH_FORBIDDEN, reason: "third-repetition" };
  }

  const history = Array.isArray(state.turnHistory)
    ? state.turnHistory.filter((item) => item.actor === actor)
    : [];
  const lastTurn = history.length ? history[history.length - 1] : null;
  const secondLastTurn = history.length > 1 ? history[history.length - 2] : null;
  const recentSameActorPosition = state.positionHistory && state.positionHistory.length >= 2
    ? state.positionHistory[state.positionHistory.length - 2]
    : null;

  if (recentSameActorPosition === nextKey) {
    return { forbidden: true, penalty: SEARCH_FORBIDDEN, reason: "two-position-loop" };
  }

  const reversesLastMove = Boolean(
    lastTurn
    && lastTurn.movedPieceId === attacker.id
    && lastTurn.from
    && lastTurn.to
    && lastTurn.from.r === dr
    && lastTurn.from.c === dc
    && lastTurn.to.r === sr
    && lastTurn.to.c === sc
  );
  const repeatsOscillation = Boolean(
    reversesLastMove
    && secondLastTurn
    && !lastTurn.hadCapture
    && !secondLastTurn.hadCapture
    && lastTurn.movedPieceId === attacker.id
    && secondLastTurn.movedPieceId === attacker.id
    && secondLastTurn.from
    && secondLastTurn.to
    && secondLastTurn.from.r === sr
    && secondLastTurn.from.c === sc
    && secondLastTurn.to.r === dr
    && secondLastTurn.to.c === dc
  );
  if (repeatsOscillation) {
    return { forbidden: true, penalty: SEARCH_FORBIDDEN, reason: "repeated-backtrack" };
  }

  const chaseIds = threatenedEnemyIdsFrom(nextBoard, { r: dr, c: dc }, actorColor);
  if (lastTurn && secondLastTurn && !lastTurn.hadCapture && !secondLastTurn.hadCapture
      && lastTurn.movedPieceId === attacker.id && secondLastTurn.movedPieceId === attacker.id) {
    const repeatedTarget = chaseIds.some((id) => lastTurn.chaseTargetIds.includes(id) && secondLastTurn.chaseTargetIds.includes(id));
    if (repeatedTarget) {
      return { forbidden: true, penalty: SEARCH_FORBIDDEN, reason: "perpetual-chase" };
    }
  }

  let penalty = count * 9000;
  if (reversesLastMove) penalty += 3200;
  if (lastTurn && lastTurn.to && lastTurn.to.r === dr && lastTurn.to.c === dc) penalty += 1200;
  if (chaseIds.length > 0 && lastTurn && chaseIds.some((id) => lastTurn.chaseTargetIds.includes(id))) penalty += 2800;
  return { forbidden: false, penalty, reason: "" };
}

function evaluateAiOpeningPolicy(board, action, aiColor, humanColor) {
  return evaluateOpeningPolicy(board, action, AI, aiColor, humanColor);
}

function evaluateHumanOpeningPolicy(board, action) {
  if (!state || !state.playerColor[HUMAN] || !state.playerColor[AI]) {
    return { forbidden: false, penalty: 0, reason: "" };
  }
  return evaluateOpeningPolicy(board, action, HUMAN, state.playerColor[HUMAN], state.playerColor[AI]);
}

function generateAllowedOpeningActions(board, actor, color) {
  if (!color) return [];
  const opponentActor = actor === HUMAN ? AI : HUMAN;
  const nextColor = state && state.playerColor[opponentActor]
    ? state.playerColor[opponentActor]
    : opponentColor(color);
  const actions = generateActions(board, color, {
    includeFlips: true,
    includeMoves: true,
    includeCaptures: true,
    includeDarkCaptures: isComboRuleEnabled(),
  });
  return actions.filter((action) => !evaluateOpeningPolicy(board, action, actor, color, nextColor).forbidden);
}

function hasAnyAllowedOpeningAction(board, actor, color) {
  return generateAllowedOpeningActions(board, actor, color).length > 0;
}

function rejectHumanPerpetualChase() {
  if (!state) return;
  state.selected = null;
  showToast("禁止長追");
  render();

  if (!hasAnyAllowedOpeningAction(state.board, HUMAN, state.playerColor[HUMAN])) {
    state.locked = true;
    render();
    showModal("禁止長追", "您沒有其他可行動作，依規則判負。AI 獲勝。");
  }
}
function getUnseenPool(board, captured = state ? state.captured : []) {
  const counts = { red: { K: 1, A: 2, E: 2, R: 2, N: 2, C: 2, P: 5 }, black: { K: 1, A: 2, E: 2, R: 2, N: 2, C: 2, P: 5 } };
  for (let r = 0; r < ROWS; r += 1) for (let c = 0; c < COLS; c += 1) {
    const piece = board[r][c];
    if (piece && piece.faceUp) counts[piece.color][piece.kind] = Math.max(0, counts[piece.color][piece.kind] - 1);
  }
  for (const piece of captured || []) counts[piece.color][piece.kind] = Math.max(0, counts[piece.color][piece.kind] - 1);
  let total = 0;
  for (const color of ["red", "black"]) for (const kind of Object.keys(PIECE_COUNTS)) total += counts[color][kind];
  return { counts, total };
}

function checkWinnerForSearch(board) { for (let r = 0; r < ROWS; r += 1) for (let c = 0; c < COLS; c += 1) if (board[r][c] && !board[r][c].faceUp) return null; return checkWinner(board); }

function canAttemptHiddenCapturePath(board, src, dst) {
  const attacker = board[src.r][src.c], target = board[dst.r][dst.c];
  if (!attacker || !attacker.faceUp || !target || target.faceUp) return false;
  if (attacker.kind === "C") return canCannonPath(board, src, dst);
  return Math.abs(src.r - dst.r) + Math.abs(src.c - dst.c) === 1;
}

function canHypotheticalCapture(board, src, dst, hypotheticalDefender) {
  const attacker = board[src.r][src.c];
  if (!attacker || !attacker.faceUp || attacker.color === hypotheticalDefender.color) return false;
  if (attacker.kind === "C") return canCannonPath(board, src, dst);
  if (Math.abs(src.r - dst.r) + Math.abs(src.c - dst.c) !== 1) return false;
  return canNormalPieceCapture(attacker, hypotheticalDefender);
}

function canCannonPath(board, src, dst) {
  if (src.r !== dst.r && src.c !== dst.c) return false;
  let countBetween = 0;
  if (src.r === dst.r) {
    const step = dst.c > src.c ? 1 : -1;
    for (let c = src.c + step; c !== dst.c; c += step) if (board[src.r][c] !== null) countBetween += 1;
  } else {
    const step = dst.r > src.r ? 1 : -1;
    for (let r = src.r + step; r !== dst.r; r += step) if (board[r][src.c] !== null) countBetween += 1;
  }
  return countBetween === 1;
}

function canMoveToEmpty(board, src, dst) { return Math.abs(src.r - dst.r) + Math.abs(src.c - dst.c) === 1; }
function canCapture(board, src, dst) {
  const attacker = board[src.r][src.c], defender = board[dst.r][dst.c];
  if (!attacker || !defender || !attacker.faceUp || !defender.faceUp || attacker.color === defender.color) return false;
  if (attacker.kind === "C") return canCannonCapture(board, src, dst);
  if (Math.abs(src.r - dst.r) + Math.abs(src.c - dst.c) !== 1) return false;
  return canNormalPieceCapture(attacker, defender);
}
function canCannonCapture(board, src, dst) { return canCannonPath(board, src, dst); }
function canNormalPieceCapture(attacker, defender) { if (attacker.kind === "K" && defender.kind === "P") return false; if (attacker.kind === "P" && defender.kind === "K") return true; return RANK[attacker.kind] >= RANK[defender.kind]; }

function applyAction(board, action) {
  const kind = action[0];
  if (kind === "flip") { const [, r, c] = action; if (board[r][c]) board[r][c].faceUp = true; return { type: "flip", successCapture: false, captured: null, lastMove: { r, c }, invalid: false }; }
  if (kind === "move") { const [, sr, sc, dr, dc] = action; board[dr][dc] = board[sr][sc]; board[sr][sc] = null; return { type: "move", successCapture: false, captured: null, lastMove: { r: dr, c: dc }, invalid: false }; }
  if (kind === "capture") { const [, sr, sc, dr, dc] = action; const captured = board[dr][dc] ? { ...board[dr][dc], faceUp: true } : null; board[dr][dc] = board[sr][sc]; board[sr][sc] = null; return { type: "capture", successCapture: true, captured, lastMove: { r: dr, c: dc }, invalid: false }; }
  if (kind === "darkCapture") {
    const [, sr, sc, dr, dc] = action;
    if (!canAttemptHiddenCapturePath(board, { r: sr, c: sc }, { r: dr, c: dc })) return { type: "darkCapture", successCapture: false, captured: null, lastMove: null, invalid: true };
    if (board[dr][dc]) board[dr][dc].faceUp = true;
    if (canCapture(board, { r: sr, c: sc }, { r: dr, c: dc })) {
      const captured = board[dr][dc] ? { ...board[dr][dc], faceUp: true } : null;
      board[dr][dc] = board[sr][sc]; board[sr][sc] = null;
      return { type: "darkCapture", successCapture: true, captured, lastMove: { r: dr, c: dc }, invalid: false };
    }
    return { type: "darkCapture", successCapture: false, captured: null, lastMove: { r: dr, c: dc }, invalid: false };
  }
  return { type: kind, successCapture: false, captured: null, lastMove: null, invalid: true };
}

function cloneBoard(board) { return board.map((row) => row.map((piece) => piece ? { ...piece } : null)); }
function neighbors(r, c) { const result = []; for (const [dr, dc] of [[-1,0],[1,0],[0,-1],[0,1]]) { const rr = r + dr, cc = c + dc; if (rr >= 0 && rr < ROWS && cc >= 0 && cc < COLS) result.push({ r: rr, c: cc }); } return result; }
function hasAnyAction(board, color) { for (let r = 0; r < ROWS; r += 1) for (let c = 0; c < COLS; c += 1) if (board[r][c] && !board[r][c].faceUp) return true; return generateNonFlipActions(board, color).length > 0; }
function checkWinner(board) { let redExists = false, blackExists = false; for (let r = 0; r < ROWS; r += 1) for (let c = 0; c < COLS; c += 1) { const piece = board[r][c]; if (!piece) continue; if (piece.color === "red") redExists = true; if (piece.color === "black") blackExists = true; } if (redExists && blackExists) return null; if (redExists) return "red"; if (blackExists) return "black"; return null; }
function showWinner(winnerColor) {
  state.locked = true;
  render();
  showModal("遊戲結束", state.playerColor[HUMAN] === winnerColor ? "您獲勝。" : "AI 獲勝。");
}
function showModal(title, text) { dom.modalTitle.textContent = title; dom.modalText.textContent = text; dom.modal.classList.remove("hidden"); }
function hideModal() { dom.modal.classList.add("hidden"); }
function sameAction(a, b) { return a.length === b.length && a.every((value, index) => value === b[index]); }

function applyFixedLandscapeStage() {
  const shell = document.querySelector(".app-shell");
  if (!shell) return;

  const STAGE_W = 932;
  const STAGE_H = 430;
  const vw = window.innerWidth || document.documentElement.clientWidth || STAGE_W;
  const vh = window.innerHeight || document.documentElement.clientHeight || STAGE_H;
  const initialPortrait = vw < vh;

  let scale;
  let left;
  let top;
  let transform;

  if (initialPortrait) {
    scale = Math.min(vw / STAGE_H, vh / STAGE_W);
    left = (vw + STAGE_H * scale) / 2;
    top = (vh - STAGE_W * scale) / 2;
    transform = `rotate(90deg) scale(${scale})`;
    document.body.classList.add("stage-initial-portrait");
  } else {
    scale = Math.min(vw / STAGE_W, vh / STAGE_H);
    left = (vw - STAGE_W * scale) / 2;
    top = (vh - STAGE_H * scale) / 2;
    transform = `scale(${scale})`;
    document.body.classList.add("stage-initial-landscape");
  }

  shell.style.setProperty("--stage-left", `${left}px`);
  shell.style.setProperty("--stage-top", `${top}px`);
  shell.style.setProperty("--stage-transform", transform);
  shell.style.setProperty("--stage-scale", String(scale));
}

function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  window.addEventListener("load", () => {
    navigator.serviceWorker.register(`./service-worker.js?v=${APP_VERSION}`).catch(() => {});
  });
}

if (typeof document !== "undefined") {
  document.addEventListener("DOMContentLoaded",()=>{
    applyFixedLandscapeStage();
    const badge=document.getElementById("versionBadge");if(badge)badge.textContent=`版本：${APP_VERSION}`;
    initDom();bindEvents();syncSettingsUI();createBoardButtons();showView("home");newGame(false);registerServiceWorker();ensureAiWorker();
  });
}
