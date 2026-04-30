(function () {
  "use strict";

  /**
   * Names must be submitted from the name forms (GET). Direct visits without
   * required query params are sent back to mode or name entry.
   */
  function redirectIfNamesMissing() {
    const params = new URLSearchParams(window.location.search);
    const mode = (params.get("mode") || "").toLowerCase();
    if (mode !== "one" && mode !== "two") {
      window.location.replace("mode.html");
      return true;
    }
    const p1 = (params.get("p1") || "").trim();
    const p2 = (params.get("p2") || "").trim();
    if (mode === "one") {
      if (!p1) {
        window.location.replace("names-one.html");
        return true;
      }
    } else if (!p1 || !p2) {
      window.location.replace("names-two.html");
      return true;
    }
    return false;
  }

  if (redirectIfNamesMissing()) {
    return;
  }

  /** Pause while the computer “thinks” before placing O — one-player only. */
  const COMPUTER_TURN_DELAY_MS = 2600;
  /** After O moves, show the hand-off message before the normal “your turn” line. */
  const AFTER_COMPUTER_TO_HUMAN_MS = 1900;

  let humanTurnBannerTimerId = null;

  const LINES = [
    [0, 1, 2],
    [3, 4, 5],
    [6, 7, 8],
    [0, 3, 6],
    [1, 4, 7],
    [2, 5, 8],
    [0, 4, 8],
    [2, 4, 6],
  ];

  let audioCtx = null;

  function resumeAudio() {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return Promise.resolve();
      if (!audioCtx) audioCtx = new Ctx();
      if (audioCtx.state === "suspended") {
        return audioCtx.resume().catch(function () {});
      }
    } catch (e) {
      /* ignore */
    }
    return Promise.resolve();
  }

  /** Peak linear gain (near upper practical limit before obvious clipping). */
  const MOVE_SOUND_GAIN_X = 0.72;
  const MOVE_SOUND_GAIN_O = 0.66;

  /** Distinct tones: X = brighter rising sine; O = lower triangle sweep. */
  function playMoveSound(player) {
    try {
      if (!audioCtx) return;
      const t = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      if (player === "x") {
        osc.type = "sine";
        osc.frequency.setValueAtTime(720, t);
        osc.frequency.exponentialRampToValueAtTime(540, t + 0.07);
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.exponentialRampToValueAtTime(MOVE_SOUND_GAIN_X, t + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.11);
        osc.start(t);
        osc.stop(t + 0.12);
      } else {
        osc.type = "triangle";
        osc.frequency.setValueAtTime(340, t);
        osc.frequency.exponentialRampToValueAtTime(220, t + 0.09);
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.exponentialRampToValueAtTime(MOVE_SOUND_GAIN_O, t + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.13);
        osc.start(t);
        osc.stop(t + 0.14);
      }
    } catch (e) {
      /* ignore */
    }
  }

  /** Short celebratory arpeggio (C5 → E5 → G5 → C6); loud per-note peaks (staggered to limit overlap). */
  const WIN_SOUND_PEAK = 0.42;
  const WIN_SOUND_AFTER_MOVE_MS = 140;

  function playWinSound() {
    try {
      if (!audioCtx) return;
      const t = audioCtx.currentTime;
      const notes = [
        { f: 523.25, delay: 0 },
        { f: 659.25, delay: 0.1 },
        { f: 783.99, delay: 0.2 },
        { f: 1046.5, delay: 0.3 },
      ];
      notes.forEach(function (note) {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.type = "sine";
        const s = t + note.delay;
        osc.frequency.setValueAtTime(note.f, s);
        gain.gain.setValueAtTime(0.0001, s);
        gain.gain.exponentialRampToValueAtTime(WIN_SOUND_PEAK, s + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, s + 0.38);
        osc.start(s);
        osc.stop(s + 0.39);
      });
    } catch (e) {
      /* ignore */
    }
  }

  /** Neutral tie: two descending tones (G4 → E4), triangle; loud to match move/win levels. */
  const DRAW_SOUND_PEAK = 0.52;

  function playDrawSound() {
    try {
      if (!audioCtx) return;
      const t = audioCtx.currentTime;
      const notes = [
        { f: 392.0, delay: 0 },
        { f: 329.63, delay: 0.22 },
      ];
      notes.forEach(function (note) {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.type = "triangle";
        const s = t + note.delay;
        osc.frequency.setValueAtTime(note.f, s);
        gain.gain.setValueAtTime(0.0001, s);
        gain.gain.exponentialRampToValueAtTime(DRAW_SOUND_PEAK, s + 0.025);
        gain.gain.exponentialRampToValueAtTime(0.0001, s + 0.35);
        osc.start(s);
        osc.stop(s + 0.36);
      });
    } catch (e) {
      /* ignore */
    }
  }

  function winner(board) {
    for (let i = 0; i < LINES.length; i++) {
      const a = LINES[i][0];
      const b = LINES[i][1];
      const c = LINES[i][2];
      if (board[a] && board[a] === board[b] && board[a] === board[c]) {
        return board[a];
      }
    }
    return null;
  }

  function isDraw(board) {
    return board.every(function (c) {
      return c !== null;
    });
  }

  function minimax(board, depth, isMaximizing) {
    const w = winner(board);
    if (w === "o") return 10 - depth;
    if (w === "x") return depth - 10;
    if (isDraw(board)) return 0;

    if (isMaximizing) {
      let best = -Infinity;
      for (let i = 0; i < 9; i++) {
        if (board[i] !== null) continue;
        board[i] = "o";
        best = Math.max(best, minimax(board, depth + 1, false));
        board[i] = null;
      }
      return best;
    }
    let best = Infinity;
    for (let i = 0; i < 9; i++) {
      if (board[i] !== null) continue;
      board[i] = "x";
      best = Math.min(best, minimax(board, depth + 1, true));
      board[i] = null;
    }
    return best;
  }

  function bestMoveForO(board) {
    let bestScore = -Infinity;
    let move = -1;
    for (let i = 0; i < 9; i++) {
      if (board[i] !== null) continue;
      board[i] = "o";
      const score = minimax(board, 0, false);
      board[i] = null;
      if (score > bestScore) {
        bestScore = score;
        move = i;
      }
    }
    return move;
  }

  function parseConfig() {
    const params = new URLSearchParams(window.location.search);
    const mode = (params.get("mode") || "").toLowerCase() === "one" ? "one" : "two";
    const p1 = (params.get("p1") || "").trim();
    const p2 = (params.get("p2") || "").trim();
    if (mode === "one") {
      return { mode: "one", p1: p1, p2: "Computer" };
    }
    return { mode: "two", p1: p1, p2: p2 };
  }

  function nameFor(symbol) {
    return symbol === "x" ? state.names.p1 : state.names.p2;
  }

  /** Title-style name for win/lose messages (e.g. "mic" → "Mic"). */
  function displayNameForMessage(raw) {
    const s = (raw || "").trim();
    if (!s) return "Player";
    return s
      .split(/\s+/)
      .filter(function (w) {
        return w.length > 0;
      })
      .map(function (w) {
        return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
      })
      .join(" ");
  }

  /** Dummy character portraits (DiceBear); falls back to initials if offline / blocked. */
  function characterAvatarUrl(seed) {
    const raw = (seed || "Player").slice(0, 96);
    return (
      "https://api.dicebear.com/9.x/adventurer/png?seed=" +
      encodeURIComponent(raw) +
      "&size=128"
    );
  }

  function setupAvatarImage(img, fallbackSpan, seedForUrl) {
    img.onload = function () {
      fallbackSpan.hidden = true;
    };
    img.onerror = function () {
      img.style.display = "none";
      fallbackSpan.hidden = false;
    };
    img.style.display = "block";
    img.src = characterAvatarUrl(seedForUrl);
    if (img.complete && img.naturalWidth > 0) {
      fallbackSpan.hidden = true;
    }
  }

  function initialsFromName(name) {
    const t = (name || "").trim();
    if (!t) return "?";
    const parts = t.split(/\s+/).filter(function (w) {
      return w.length > 0;
    });
    if (parts.length >= 2) {
      const a = parts[0][0] || "";
      const b = parts[1][0] || "";
      return (a + b).toUpperCase().slice(0, 2);
    }
    if (t.length === 1) {
      return t.toUpperCase();
    }
    return t.slice(0, 2).toUpperCase();
  }

  const boardWrap = document.getElementById("board-wrap");
  const boardEl = document.getElementById("board");
  const cells = boardEl.querySelectorAll(".cell");
  const turnIndicator = document.getElementById("turn-indicator");
  const turnLineFull = document.getElementById("turn-line-full");
  const gameEndOverlay = document.getElementById("game-end-overlay");
  const endHeadline = document.getElementById("end-headline");
  const endDetail = document.getElementById("end-detail");
  const btnOverlayNewGame = document.getElementById("btn-overlay-new-game");
  const btnNewGame = document.getElementById("btn-new-game");
  const linkChangeMode = document.getElementById("link-change-mode");
  const MODE_HREF = linkChangeMode.getAttribute("href");
  const legendX = document.getElementById("legend-x-name");
  const legendO = document.getElementById("legend-o-name");
  const legendXWrap = document.getElementById("legend-x-wrap");
  const legendOWrap = document.getElementById("legend-o-wrap");
  const avatarWrapX = document.getElementById("avatar-wrap-x");
  const avatarWrapO = document.getElementById("avatar-wrap-o");
  const avatarImgX = document.getElementById("avatar-img-x");
  const avatarImgO = document.getElementById("avatar-img-o");
  const avatarInitialX = document.getElementById("avatar-initial-x");
  const avatarInitialO = document.getElementById("avatar-initial-o");
  const avatarNameX = document.getElementById("avatar-name-x");
  const avatarNameO = document.getElementById("avatar-name-o");
  const state = {
    mode: "two",
    names: { p1: "Player 1", p2: "Player 2" },
    board: Array(9).fill(null),
    current: "x",
    active: true,
    computerThinking: false,
    waitingForHumanBanner: false,
  };

  function boardHasMoves() {
    for (let i = 0; i < state.board.length; i++) {
      if (state.board[i] !== null) return true;
    }
    return false;
  }

  /** Lock New game + Change mode after play starts until win/draw. */
  function updateNavLocked() {
    const midGame = state.active && boardHasMoves();
    btnNewGame.disabled = midGame;
    btnNewGame.setAttribute(
      "title",
      midGame
        ? "Finish this game before starting a new one."
        : "Start a fresh board with the same players."
    );
    if (midGame) {
      linkChangeMode.removeAttribute("href");
      linkChangeMode.setAttribute("aria-disabled", "true");
      linkChangeMode.classList.add("btn-nav-disabled");
      linkChangeMode.setAttribute(
        "title",
        "Finish this game before changing mode."
      );
    } else {
      linkChangeMode.setAttribute("href", MODE_HREF);
      linkChangeMode.removeAttribute("aria-disabled");
      linkChangeMode.classList.remove("btn-nav-disabled");
      linkChangeMode.setAttribute("title", "Choose a different game mode.");
    }
  }

  function updateTurnHighlights() {
    const xOn =
      state.active && state.current === "x" && !state.computerThinking;
    const oOn =
      state.active &&
      (state.current === "o" || state.computerThinking);
    legendXWrap.classList.toggle("is-turn", xOn);
    legendOWrap.classList.toggle("is-turn", oOn);
    avatarWrapX.classList.toggle("is-active", xOn);
    avatarWrapO.classList.toggle("is-active", oOn);
  }

  function hideEndOverlay() {
    gameEndOverlay.hidden = true;
    gameEndOverlay.setAttribute("aria-hidden", "true");
    boardWrap.classList.remove("board-wrap--ended");
    legendXWrap.classList.remove("is-winner");
    legendOWrap.classList.remove("is-winner");
    avatarWrapX.classList.remove("is-winner");
    avatarWrapO.classList.remove("is-winner");
  }

  function showEndOverlay(result, winnerSym) {
    boardWrap.classList.add("board-wrap--ended");
    gameEndOverlay.hidden = false;
    gameEndOverlay.setAttribute("aria-hidden", "false");

    if (result === "draw") {
      endHeadline.textContent = "Game over";
      endDetail.textContent =
        "It's a draw — well played. Nobody wins this round.";
      legendXWrap.classList.remove("is-winner");
      legendOWrap.classList.remove("is-winner");
      avatarWrapX.classList.remove("is-winner");
      avatarWrapO.classList.remove("is-winner");
    } else {
      const name = nameFor(winnerSym);
      const displayName = displayNameForMessage(name);
      const sym = winnerSym.toUpperCase();
      const computerBeatHuman =
        state.mode === "one" && winnerSym === "o";
      if (computerBeatHuman) {
        endHeadline.textContent = "Game over";
        endDetail.textContent =
          displayName +
          " (" +
          sym +
          ") wins this round. Better luck next time!";
      } else {
        endHeadline.textContent = "Congratulations!";
        endDetail.textContent =
          displayName +
          " wins this round playing " +
          sym +
          " — champion of this round!";
      }
      legendXWrap.classList.toggle("is-winner", winnerSym === "x");
      legendOWrap.classList.toggle("is-winner", winnerSym === "o");
      avatarWrapX.classList.toggle("is-winner", winnerSym === "x");
      avatarWrapO.classList.toggle("is-winner", winnerSym === "o");
    }

    window.requestAnimationFrame(function () {
      btnOverlayNewGame.focus();
    });
  }

  function reset() {
    if (humanTurnBannerTimerId !== null) {
      window.clearTimeout(humanTurnBannerTimerId);
      humanTurnBannerTimerId = null;
    }
    state.board = Array(9).fill(null);
    state.current = "x";
    state.active = true;
    state.computerThinking = false;
    state.waitingForHumanBanner = false;
    boardEl.classList.remove("board--locked");
    hideEndOverlay();
    setupAvatarImage(avatarImgX, avatarInitialX, state.names.p1 + "-x");
    setupAvatarImage(avatarImgO, avatarInitialO, state.names.p2 + "-o");
    render();
  }

  function applyOutcome() {
    const w = winner(state.board);
    if (w) {
      state.active = false;
      boardEl.classList.add("board--locked");
      resumeAudio().then(function () {
        window.setTimeout(function () {
          playWinSound();
        }, WIN_SOUND_AFTER_MOVE_MS);
      });
      showEndOverlay("win", w);
      return true;
    }
    if (isDraw(state.board)) {
      state.active = false;
      boardEl.classList.add("board--locked");
      resumeAudio().then(function () {
        window.setTimeout(function () {
          playDrawSound();
        }, WIN_SOUND_AFTER_MOVE_MS);
      });
      showEndOverlay("draw", null);
      return true;
    }
    return false;
  }

  function render() {
    for (let i = 0; i < cells.length; i++) {
      const cell = cells[i];
      const v = state.board[i];
      cell.classList.remove("x", "o");
      cell.textContent = "";
      const onePlayerComputerTurn =
        state.mode === "one" && state.active && state.current === "o";
      cell.disabled =
        !state.active ||
        state.computerThinking ||
        v !== null ||
        onePlayerComputerTurn;
      if (v === "x") {
        cell.classList.add("x");
        cell.textContent = "X";
        cell.setAttribute("aria-label", "Cell " + (i + 1) + ", X");
      } else if (v === "o") {
        cell.classList.add("o");
        cell.textContent = "O";
        cell.setAttribute("aria-label", "Cell " + (i + 1) + ", O");
      } else {
        cell.setAttribute("aria-label", "Cell " + (i + 1) + ", empty");
      }
    }

    updateTurnHighlights();

    turnIndicator.classList.remove("turn-indicator--x", "turn-indicator--o");

    if (!state.active) {
      turnIndicator.hidden = true;
    } else {
      turnIndicator.hidden = false;
      if (state.computerThinking) {
        turnIndicator.classList.add("turn-indicator--o");
        turnLineFull.textContent =
          "It's " +
          nameFor("o") +
          "'s turn to play (O).\nPlease wait — choosing a square…";
      } else if (state.waitingForHumanBanner) {
        turnIndicator.classList.add("turn-indicator--x");
        turnLineFull.textContent =
          nameFor("o") +
          " (O) has moved.\nNow it's your turn — play X, " +
          nameFor("x") +
          ".";
      } else {
        if (state.current === "x") {
          turnIndicator.classList.add("turn-indicator--x");
        } else {
          turnIndicator.classList.add("turn-indicator--o");
        }
        turnLineFull.textContent =
          "It's " +
          nameFor(state.current) +
          "'s turn — play " +
          state.current.toUpperCase() +
          ".";
      }
    }

    updateNavLocked();
  }

  function onCellClick(index) {
    if (humanTurnBannerTimerId !== null) {
      window.clearTimeout(humanTurnBannerTimerId);
      humanTurnBannerTimerId = null;
    }
    state.waitingForHumanBanner = false;

    if (!state.active || state.board[index] !== null || state.computerThinking) return;
    if (state.mode === "one" && state.current !== "x") return;

    const who = state.current;
    state.board[index] = who;
    resumeAudio().then(function () {
      playMoveSound(who);
    });

    if (applyOutcome()) {
      render();
      return;
    }

    state.current = state.current === "x" ? "o" : "x";
    render();

    if (state.mode === "one" && state.active && state.current === "o") {
      state.computerThinking = true;
      boardEl.classList.add("board--locked");
      render();
      window.setTimeout(function () {
        const move = bestMoveForO(state.board);
        if (move >= 0 && state.board[move] === null) {
          state.board[move] = "o";
        }
        resumeAudio().then(function () {
          playMoveSound("o");
        });
        state.computerThinking = false;
        boardEl.classList.remove("board--locked");
        if (applyOutcome()) {
          render();
          return;
        }
        state.current = "x";
        state.waitingForHumanBanner = true;
        render();
        if (humanTurnBannerTimerId !== null) {
          window.clearTimeout(humanTurnBannerTimerId);
        }
        humanTurnBannerTimerId = window.setTimeout(function () {
          humanTurnBannerTimerId = null;
          state.waitingForHumanBanner = false;
          render();
        }, AFTER_COMPUTER_TO_HUMAN_MS);
      }, COMPUTER_TURN_DELAY_MS);
    }
  }

  cells.forEach(function (cell) {
    cell.addEventListener("click", function () {
      const idx = parseInt(cell.getAttribute("data-index"), 10);
      onCellClick(idx);
    });
  });

  function startNewGame() {
    resumeAudio();
    reset();
  }

  btnNewGame.addEventListener("click", startNewGame);
  btnOverlayNewGame.addEventListener("click", startNewGame);

  document.body.addEventListener(
    "pointerdown",
    function once() {
      resumeAudio();
    },
    { once: true }
  );

  const cfg = parseConfig();
  state.mode = cfg.mode;
  state.names.p1 = cfg.p1;
  state.names.p2 = cfg.p2;
  legendX.textContent = cfg.p1;
  const oLabel = cfg.mode === "one" ? "Computer" : cfg.p2;
  legendO.textContent = oLabel;

  avatarInitialX.textContent = initialsFromName(cfg.p1);
  avatarNameX.textContent = cfg.p1;
  avatarWrapX.setAttribute("aria-label", cfg.p1 + ", plays as X");
  setupAvatarImage(avatarImgX, avatarInitialX, cfg.p1 + "-x");

  avatarInitialO.textContent = initialsFromName(oLabel);
  avatarNameO.textContent = oLabel;
  avatarWrapO.setAttribute("aria-label", oLabel + ", plays as O");
  setupAvatarImage(avatarImgO, avatarInitialO, oLabel + "-o");

  boardEl.setAttribute(
    "aria-label",
    "Tic Tac Toe board: " + cfg.p1 + " versus " + oLabel
  );

  document.title = cfg.p1 + " · " + oLabel + " — Tic Tac Toe";

  reset();
})();
