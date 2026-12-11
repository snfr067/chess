/* Local board inspection: display only. Never change a piece or AI inputs. */
(function () {
  "use strict";
  document.addEventListener("DOMContentLoaded", () => {
    const control = document.getElementById("inspectionBtn");
    const board = document.getElementById("board");
    if (!control || !board) return;

    let revealing = false;
    let displayedGame = state;

    function updateControl() {
      control.setAttribute("aria-pressed", String(revealing));
      const label = revealing ? "隱藏暗棋" : "顯示暗棋";
      control.setAttribute("aria-label", label);
      control.title = label;
    }

    function syncGame() {
      // A fresh game always starts concealed, even if the previous game was inspected.
      if (state !== displayedGame) {
        displayedGame = state;
        revealing = false;
        updateControl();
      }
    }

    function refreshInspection() {
      syncGame();
      if (!displayedGame || !dom.boardButtons) return;
      for (let r = 0; r < ROWS; r += 1) {
        for (let c = 0; c < COLS; c += 1) {
          const piece = displayedGame.board[r][c];
          const button = getButton(r, c);
          if (!button) continue;
          // Main render owns normal pieces, highlights, legal actions and animations.
          if (!piece || piece.faceUp) {
            button.classList.remove("inspection-red", "inspection-black");
            continue;
          }
          button.classList.toggle("inspection-red", revealing && piece.color === "red");
          button.classList.toggle("inspection-black", revealing && piece.color === "black");
          const label = revealing ? pieceName(piece) : "暗";
          if (button.textContent !== label) button.textContent = label;
        }
      }
    }

    control.addEventListener("click", () => {
      syncGame();
      revealing = !revealing;
      updateControl();
      // No full render: an in-flight move/flip animation is left alone.
      refreshInspection();
    });

    // The existing renderer rebuilds button labels on each game action.
    // Reapply visual inspection before paint, without changing the renderer.
    // Attributes are not observed. A label write can queue one additional pass,
    // which is a no-op because labels are compared before writing.
    const observer = new MutationObserver(refreshInspection);
    observer.observe(board, { childList: true, subtree: true });
    updateControl();
    refreshInspection();
  });
})();
