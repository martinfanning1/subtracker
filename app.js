const config = window.TOUCHLINE_SUPABASE ?? {};
const configured = Boolean(config.url && config.anonKey && window.supabase?.createClient);
let client = null;

if (configured) {
  try {
    client = window.supabase.createClient(config.url, config.anonKey);
  } catch (error) {
    console.error("Could not initialize Supabase. Check the project URL and public key.", error);
    document.querySelector("#setup-screen .setup-card p").textContent = "Supabase could not be initialized. Check the project URL and public anon key in supabase-config.js.";
  }
}

if (!client) {
  document.querySelector("#setup-screen").hidden = false;
} else {
  const state = {
    session: null,
    club: null,
    games: [],
    roster: [],
    game: null,
    matchPlayers: [],
    events: [],
    eventCount: 0,
    eventPage: 1,
    eventPageSize: 12,
    eventFilter: "all",
    view: "games",
    selectedPlayerId: "",
    selectedSlotKey: "",
    draggedPlayerId: "",
    statsSort: { key: "played", direction: "asc" },
    gameChannel: null,
    clubChannel: null,
    gameReloadTimer: 0,
    toastTimer: 0,
  };

  const byId = (id) => document.getElementById(id);
  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);

  function showScreen(id) {
    document.querySelectorAll(".screen").forEach((screen) => { screen.hidden = screen.id !== id; });
    byId("app-screen").hidden = id !== "app-screen";
  }

  showScreen("auth-screen");

  function toast(message, isError = false) {
    const element = byId("toast");
    element.textContent = message;
    element.classList.toggle("error", isError);
    element.classList.add("visible");
    clearTimeout(state.toastTimer);
    state.toastTimer = window.setTimeout(() => element.classList.remove("visible"), 3600);
  }

  async function action(callback) {
    try {
      await callback();
    } catch (error) {
      console.error(error);
      toast(error.message || "That change could not be saved. Please try again.", true);
    }
  }

  async function query(promise) {
    const { data, error } = await promise;
    if (error) throw error;
    return data;
  }

  function setView(view) {
    state.view = view;
    byId("app-screen").classList.toggle("match-open", view === "game");
    window.scrollTo(0, 0);
    byId("games-view").hidden = view !== "games";
    byId("squad-view").hidden = view !== "squad";
    byId("help-view").hidden = view !== "help";
    byId("game-view").hidden = view !== "game";
    document.querySelectorAll(".nav-item").forEach((button) => {
      button.classList.toggle("active", button.dataset.view === (view === "game" ? "games" : view));
    });
    byId("breadcrumb-view").textContent = view === "squad" ? "Club squad" : view === "game" ? "Match day" : view === "help" ? "How to use" : "Games";
    if (view === "games") loadGames().catch(showError);
    if (view === "squad") loadRoster().catch(showError);
    if (view === "game" && state.game) renderGame();
  }

  function showError(error) {
    console.error(error);
    toast(error.message || "Something went wrong. Please try again.", true);
  }

  function displayClub(club) {
    state.club = club;
    byId("team-name").textContent = club.name;
    byId("team-initial").textContent = club.name.trim().charAt(0).toUpperCase() || "T";
    byId("breadcrumb-team").textContent = club.name;
    byId("club-code").textContent = club.join_code;
    byId("mobile-club-code").textContent = club.join_code;
    const email = state.session.user.email || "Coach";
    byId("profile-email").textContent = email;
    byId("profile-avatar").textContent = email.charAt(0).toUpperCase();
    showScreen("app-screen");
    setView("games");
    subscribeToClub();
  }

  async function loadWorkspace() {
    if (!state.session) {
      state.club = null;
      state.game = null;
      showScreen("auth-screen");
      return;
    }
    const membership = await query(
      client.from("club_members")
        .select("club_id, clubs(id,name,join_code)")
        .eq("user_id", state.session.user.id)
        .maybeSingle(),
    );
    if (!membership?.clubs) {
      showScreen("onboarding-screen");
      return;
    }
    displayClub(membership.clubs);
  }

  function subscribeToClub() {
    if (state.clubChannel) client.removeChannel(state.clubChannel);
    state.clubChannel = client.channel(`club-${state.club.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "games", filter: `club_id=eq.${state.club.id}` }, () => {
        loadGames().catch(showError);
        if (state.game) scheduleGameReload();
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "players", filter: `club_id=eq.${state.club.id}` }, () => {
        loadRoster().catch(showError);
      })
      .subscribe((status) => {
        byId("sync-status").classList.toggle("sync-offline", status !== "SUBSCRIBED");
        byId("sync-status").lastChild.textContent = status === "SUBSCRIBED" ? " Live sync on" : " Reconnecting…";
      });
  }

  async function loadGames() {
    if (!state.club) return;
    state.games = await query(
      client.from("games").select("*").eq("club_id", state.club.id).order("created_at", { ascending: false }),
    );
    renderGames();
  }

  function gameStatusLabel(game) {
    if (game.status === "live") return "Live";
    if (game.status === "ended") return "Ended";
    return "Not live";
  }

  function renderGames() {
    const search = byId("game-search").value.trim().toLowerCase();
    const games = state.games.filter((game) => game.name.toLowerCase().includes(search));
    byId("game-count").textContent = state.games.length;
    byId("game-list").innerHTML = games.length ? games.map((game) => `
      <article class="game-card" data-game-id="${esc(game.id)}">
        <div class="game-card-mark"><span>⚽</span></div>
        <div class="game-card-main">
          <div class="game-card-title" title="${esc(game.name)}">${esc(game.name)}</div>
          <div class="game-card-meta">
            <span>${esc(game.half_minutes)} min per half</span>
            <span>${esc(game.halves)} ${game.halves === 1 ? "half" : "halves"}</span>
            <span>${new Date(game.created_at).toLocaleDateString()}</span>
          </div>
        </div>
        <div class="game-card-result">
          <span class="game-status game-status-${esc(game.status)}"><span></span>${gameStatusLabel(game)}</span>
          ${game.status === "setup" ? "" : `<span class="game-card-score" aria-label="Score ${game.club_score ?? 0} to ${game.opponent_score ?? 0}">${game.club_score ?? 0} <span>–</span> ${game.opponent_score ?? 0}</span>`}
        </div>
        <div class="game-card-actions">
          <button class="button button-secondary open-game" type="button" data-open-game="${esc(game.id)}">Open game <span>→</span></button>
          <button class="button button-quiet delete-game-card" type="button" data-delete-game="${esc(game.id)}" aria-label="Delete ${esc(game.name)}" title="Delete game">Delete</button>
        </div>
      </article>`).join("") : `
      <div class="empty-state"><span class="empty-ball">⚽</span><h3>${search ? "No games match that search" : "Your first game starts here"}</h3><p>${search ? "Try another name." : "Create a game, choose your players, and keep every coach up to date."}</p>${search ? "" : '<button class="button button-primary" type="button" data-create-game>+ Create a game</button>'}</div>`;
  }

  async function openGame(gameId) {
    if (state.gameChannel) client.removeChannel(state.gameChannel);
    state.gameChannel = null;
    state.game = null;
    state.matchPlayers = [];
    state.events = [];
    state.eventCount = 0;
    state.eventPage = 1;
    state.eventFilter = "all";
    state.selectedPlayerId = "";
    state.selectedSlotKey = "";
    await loadGame(gameId);
    state.gameChannel = client.channel(`game-${gameId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "games", filter: `id=eq.${gameId}` }, () => scheduleGameReload())
      .on("postgres_changes", { event: "*", schema: "public", table: "game_players", filter: `game_id=eq.${gameId}` }, () => scheduleGameReload())
      .on("postgres_changes", { event: "*", schema: "public", table: "game_events", filter: `game_id=eq.${gameId}` }, () => scheduleGameReload())
      .subscribe();
    setView("game");
  }

  function scheduleGameReload() {
    clearTimeout(state.gameReloadTimer);
    state.gameReloadTimer = window.setTimeout(() => {
      if (state.game) loadGame(state.game.id).catch(showError);
    }, 140);
  }

  async function loadGame(gameId) {
    const game = await query(client.from("games").select("*").eq("id", gameId).single());
    const [players, eventPage] = await Promise.all([
      query(client.from("game_players").select("*, player:players(id,name,jersey_number,archived_at)").eq("game_id", gameId).order("created_at")),
      fetchEventPage(gameId),
    ]);
    if (state.game && state.game.id !== gameId) return;
    state.game = game;
    state.matchPlayers = players;
    state.events = eventPage.events;
    state.eventCount = eventPage.count;
    renderGame();
  }

  async function fetchEventPage(gameId) {
    let request = client.from("game_events")
      .select("*", { count: "exact" })
      .eq("game_id", gameId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false });
    if (state.eventFilter === "goal" || state.eventFilter === "substitution" || state.eventFilter === "position" || state.eventFilter === "formation") {
      request = request.eq("kind", state.eventFilter);
    } else if (state.eventFilter === "match") {
      request = request.in("kind", ["kickoff", "half_time", "full_time"]);
    }
    const start = (state.eventPage - 1) * state.eventPageSize;
    const { data, error, count } = await request.range(start, start + state.eventPageSize - 1);
    if (error) throw error;
    const total = count ?? 0;
    const lastPage = Math.max(1, Math.ceil(total / state.eventPageSize));
    if (state.eventPage > lastPage) {
      state.eventPage = lastPage;
      return fetchEventPage(gameId);
    }
    return { events: data, count: total };
  }

  async function loadEventPage() {
    if (!state.game) return;
    const gameId = state.game.id;
    const page = await fetchEventPage(gameId);
    if (state.game?.id !== gameId) return;
    state.events = page.events;
    state.eventCount = page.count;
    renderEvents();
  }

  function currentElapsed(game = state.game) {
    if (!game) return 0;
    const runningSeconds = game.clock_started_at
      ? Math.max(0, Math.floor((Date.now() - new Date(game.clock_started_at).getTime()) / 1000))
      : 0;
    return game.elapsed_seconds + runningSeconds;
  }

  function halfSeconds(game = state.game) {
    return game.half_minutes * 60;
  }

  function formatClock(seconds) {
    const safeSeconds = Math.max(0, Math.floor(seconds));
    return `${Math.floor(safeSeconds / 60)}:${String(safeSeconds % 60).padStart(2, "0")}`;
  }

  function gameSlots(formation = state.game?.formation || "4-3-3") {
    const rows = formation.split("-").map(Number);
    if (![3, 4].includes(rows.length) || rows.some((count) => !Number.isInteger(count) || count < 1 || count > 10)) return [];
    const slots = [];
    const bands = rows.length === 4
      ? [
        { count: rows[3], row: "forwards", prefix: "f", position: "FW" },
        { count: rows[2], row: "attacking", prefix: "a", position: "AM" },
        { count: rows[1], row: "midfield", prefix: "m", position: "MF" },
        { count: rows[0], row: "defence", prefix: "d", position: "DF" },
      ]
      : [
        { count: rows[2], row: "forwards", prefix: "f", position: "FW" },
        { count: rows[1], row: "midfield", prefix: "m", position: "MF" },
        { count: rows[0], row: "defence", prefix: "d", position: "DF" },
      ];
    bands.forEach((band) => {
      for (let index = 1; index <= band.count; index += 1) {
        slots.push({ key: `${band.prefix}${index}`, row: band.row, position: band.position });
      }
    });
    slots.push({ key: "gk", row: "goalkeeper", position: "GK" });
    return slots;
  }

  function elapsedByPosition(entry, elapsed) {
    const totals = { ...(entry.position_seconds || {}) };
    if (entry.status === "on" && entry.position && entry.segment_since !== null) {
      totals[entry.position] = (totals[entry.position] || 0) + Math.max(0, elapsed - entry.segment_since);
    }
    return totals;
  }

  function playedSeconds(entry, elapsed) {
    return entry.played_seconds + (entry.status === "on" && entry.segment_since !== null ? Math.max(0, elapsed - entry.segment_since) : 0);
  }

  function benchSeconds(entry, elapsed) {
    return entry.bench_seconds + (entry.status === "bench" && entry.bench_since !== null ? Math.max(0, elapsed - entry.bench_since) : 0);
  }

  function renderGame() {
    const game = state.game;
    if (!game) return;
    const elapsed = currentElapsed(game);
    const running = game.status === "live" && Boolean(game.clock_started_at);
    const scheduledDuration = game.half_minutes * game.halves * 60;
    const displayedHalf = Math.min(game.halves, Math.floor(elapsed / halfSeconds(game)) + 1);
    const extraTime = elapsed > scheduledDuration;

    byId("game-title").textContent = game.name;
    byId("game-subtitle").textContent = `${game.half_minutes} minute halves · ${game.halves} ${game.halves === 1 ? "half" : "halves"} · ${state.club.name}`;
    byId("game-eyebrow").textContent = game.status === "ended" ? "FINAL WHISTLE" : game.status === "live" ? "MATCH IN PROGRESS" : "MATCH SETUP";
    byId("game-status-pill").textContent = game.status === "live" ? "LIVE" : game.status === "ended" ? "ENDED" : "NOT LIVE";
    byId("game-status-pill").className = `game-status-pill status-${game.status}`;
    byId("half-label").textContent = game.status === "ended"
      ? "Full time"
      : game.status === "setup"
        ? `${state.matchPlayers.filter((entry) => entry.is_starter).length} of ${gameSlots(game.formation).length} starters (${gameSlots(game.formation).length - 1} outfield + GK)`
        : `Half ${displayedHalf} of ${game.halves}${extraTime ? " · Extra time" : ""}`;
    byId("clock-kicker").textContent = game.status === "ended" ? "FINAL TIME" : "TIME ELAPSED";
    byId("clock-elapsed").textContent = formatClock(elapsed);
    byId("scheduled-duration").textContent = formatClock(scheduledDuration);
    byId("scheduled-halves").textContent = `${game.halves} ${game.halves === 1 ? "half" : "halves"}`;
    byId("club-score").textContent = game.club_score ?? 0;
    byId("opponent-score").textContent = game.opponent_score ?? 0;
    byId("club-score-label").textContent = state.club.name;
    byId("club-score-add").disabled = game.status !== "live";
    byId("opponent-score-add").disabled = game.status !== "live";
    byId("undo-goal").hidden = (game.club_score ?? 0) + (game.opponent_score ?? 0) === 0;
    if (document.activeElement !== byId("half-minutes")) byId("half-minutes").value = game.half_minutes;
    if (document.activeElement !== byId("half-count")) byId("half-count").value = game.halves;
    byId("half-config").hidden = game.status !== "setup";
    byId("end-game").hidden = game.status !== "live";
    byId("game-clock-action").hidden = game.status === "ended";
    byId("game-clock-action").disabled = game.status === "setup" && !canKickOff();
    byId("game-clock-action").innerHTML = game.status === "setup"
      ? `Start game <span>→</span>`
      : running ? `Pause clock <span>Ⅱ</span>` : `Resume clock <span>→</span>`;
    byId("mobile-clock-state").textContent = game.status === "setup"
      ? "▶ Start"
      : game.status === "ended" ? "Full time" : running ? "Ⅱ Pause" : "▶ Resume";
    byId("mobile-clock-time").textContent = formatClock(elapsed);
    byId("mobile-clock").disabled = game.status === "ended" || (game.status === "setup" && !canKickOff());
    byId("mobile-clock").hidden = game.status === "ended";
    byId("mobile-takeoff").disabled = game.status !== "live" || !state.matchPlayers.some((entry) => entry.player_id === state.selectedPlayerId && entry.status === "on");
    byId("mobile-takeoff").hidden = game.status !== "live";
    if (document.activeElement !== byId("formation-select")) {
      const presetFormations = [...byId("formation-select").options].map((option) => option.value).filter(Boolean);
      if (presetFormations.includes(game.formation)) {
        byId("formation-select").value = game.formation;
        if (document.activeElement !== byId("custom-formation")) byId("custom-formation").value = "";
      } else {
        byId("formation-select").value = "";
        if (document.activeElement !== byId("custom-formation")) byId("custom-formation").value = game.formation;
      }
    }
    byId("formation-label").textContent = game.formation.replaceAll("-", " — ");
    byId("formation-summary-value").textContent = game.formation;
    byId("formation-panel").hidden = game.status === "ended";
    byId("formation-select").disabled = game.status === "ended";
    byId("custom-formation").disabled = game.status === "ended";
    byId("apply-formation").disabled = game.status === "ended";
    byId("manage-players-open").disabled = game.status === "ended";
    byId("players-inline-open").disabled = game.status === "ended";
    byId("game-roster-count").textContent = state.matchPlayers.length;
    byId("match-player-count").textContent = state.matchPlayers.length;
    byId("pitch-player-count").textContent = state.matchPlayers.filter((entry) => entry.status === "on" || (game.status === "setup" && entry.is_starter)).length;
    byId("selection-hint").textContent = game.status === "setup"
      ? state.selectedSlotKey
        ? "Position selected. Tap a match-squad player below to place them here."
        : state.selectedPlayerId
          ? "Player selected. Tap a pitch position to place or swap them."
          : "Tap + to choose a starting position, then tap a match player. Use Players to add the match squad."
      : state.selectedSlotKey
        ? "Position selected. Tap a bench player below to send them on."
        : state.selectedPlayerId
          ? "Player selected. Tap a position to move or swap them."
          : "Tap a pitch position, then tap a bench player to make a sub.";
    byId("takeoff-hint").textContent = state.selectedPlayerId && state.matchPlayers.some((entry) => entry.player_id === state.selectedPlayerId && entry.status === "on")
      ? "Selected player is on the pitch. Use Take off or move them to a new position."
      : "Select a player on the pitch to take them off.";
    renderPitch();
    renderMatchBench(elapsed);
    renderStats(elapsed);
    renderEvents();
  }

  function canKickOff() {
    const starters = state.matchPlayers.filter((entry) => entry.is_starter);
    return starters.length === gameSlots(state.game.formation).length;
  }

  function renderPitch() {
    const game = state.game;
    const setup = game.status === "setup";
    const slots = gameSlots(game.formation);
    const rows = {
      forwards: byId("row-forwards"),
      attacking: byId("row-attacking"),
      midfield: byId("row-midfield"),
      defence: byId("row-defence"),
      goalkeeper: byId("row-goalkeeper"),
    };
    Object.values(rows).forEach((row) => {
      row.innerHTML = "";
      row.hidden = true;
    });
    const starters = state.matchPlayers.filter((entry) => entry.is_starter).sort(byCreatedAt);
    const setupLineup = setup ? setupLineupBySlot(starters, slots) : null;
    const active = state.matchPlayers.filter((entry) => entry.status === "on").sort((a, b) => slotIndex(a.slot_key, slots) - slotIndex(b.slot_key, slots));
    const shownPlayers = setup ? starters : active;

    slots.forEach((slot) => {
      const entry = setup ? setupLineup.get(slot.key) : active.find((player) => player.slot_key === slot.key);
      const position = document.createElement("div");
      position.className = `position-slot${state.selectedSlotKey === slot.key ? " slot-selected" : ""}${entry?.player_id === state.selectedPlayerId ? " player-selected" : ""}`;
      position.dataset.slotKey = slot.key;
      const button = document.createElement("button");
      button.type = "button";
      button.className = `slot-button${entry ? " occupied" : ""}`;
      button.draggable = Boolean(entry) && game.status !== "ended";
      button.setAttribute("aria-label", entry ? `${entry.player?.name || "Player"} at ${slot.position}` : `Empty ${slot.position} position`);
      button.innerHTML = entry
        ? `<span class="shirt-number">${esc(entry.player?.jersey_number || "–")}</span><span class="slot-player-name">${esc(entry.player?.name || "Player")}</span><span class="slot-position-label">${esc(slot.position)}</span>`
        : `<span class="empty-position">+</span><span class="slot-position-label">${esc(slot.position)}</span>`;
      button.addEventListener("click", () => {
        if (game.status === "ended") return;
        if (setup) {
          if (state.selectedPlayerId) {
            assignSetupPlayerToSlot(state.selectedPlayerId, slot.key).catch(showError);
          } else if (entry) {
            state.selectedPlayerId = entry.player_id;
            state.selectedSlotKey = "";
            renderGame();
          } else {
            state.selectedPlayerId = "";
            state.selectedSlotKey = slot.key;
            renderGame();
            if (!state.matchPlayers.length) openPlayersDialog().catch(showError);
          }
          return;
        }
        state.selectedSlotKey = slot.key;
        if (state.selectedPlayerId) {
          placePlayerInSlot(state.selectedPlayerId, slot.key).catch(showError);
        } else if (entry) {
          state.selectedPlayerId = entry.player_id;
          renderGame();
        } else {
          renderGame();
        }
      });
      button.addEventListener("dragstart", (event) => {
        if (!entry || game.status === "ended") return;
        state.draggedPlayerId = entry.player_id;
        event.dataTransfer?.setData("text/plain", entry.player_id);
      });
      button.addEventListener("dragend", () => { state.draggedPlayerId = ""; });
      position.addEventListener("dragover", (event) => { if (game.status !== "ended") event.preventDefault(); });
      position.addEventListener("drop", (event) => {
        event.preventDefault();
        const playerId = event.dataTransfer?.getData("text/plain") || state.draggedPlayerId;
        if (!playerId) return;
        const move = setup ? assignSetupPlayerToSlot(playerId, slot.key) : placePlayerInSlot(playerId, slot.key);
        move.catch(showError);
      });
      position.append(button);
      rows[slot.row].hidden = false;
      rows[slot.row].append(position);
    });
    const onField = setup ? shownPlayers : active.filter((player) => player.slot_key);
    byId("pitch-empty").hidden = onField.length > 0;
  }

  function setupLineupBySlot(starters, slots) {
    const lineup = new Map();
    const assignedPlayers = new Set();
    starters.forEach((entry) => {
      if (slots.some((slot) => slot.key === entry.slot_key) && !lineup.has(entry.slot_key)) {
        lineup.set(entry.slot_key, entry);
        assignedPlayers.add(entry.player_id);
      }
    });
    const unassigned = starters.filter((entry) => !assignedPlayers.has(entry.player_id));
    const openSlots = slots.filter((slot) => !lineup.has(slot.key));
    unassigned.forEach((entry, index) => {
      if (openSlots[index]) lineup.set(openSlots[index].key, entry);
    });
    return lineup;
  }

  async function assignSetupPlayerToSlot(playerId, slotKey) {
    const game = state.game;
    if (game?.status !== "setup") return;
    const player = state.matchPlayers.find((entry) => entry.player_id === playerId);
    const slots = gameSlots(game.formation);
    const slot = slots.find((item) => item.key === slotKey);
    if (!player || !slot) return;

    const starters = state.matchPlayers.filter((entry) => entry.is_starter).sort(byCreatedAt);
    const lineup = setupLineupBySlot(starters, slots);
    const previousSlot = [...lineup.entries()].find(([, entry]) => entry.player_id === playerId)?.[0];
    const occupant = lineup.get(slotKey);
    if (occupant?.player_id === playerId) {
      state.selectedPlayerId = "";
      state.selectedSlotKey = "";
      renderGame();
      return;
    }

    if (occupant) {
      if (previousSlot) {
        const source = slots.find((item) => item.key === previousSlot);
        await query(client.from("game_players").update({
          slot_key: source.key,
          position: source.position,
        }).eq("id", occupant.id));
      } else {
        await query(client.from("game_players").update({
          is_starter: false,
          slot_key: null,
          position: null,
        }).eq("id", occupant.id));
      }
    }
    await query(client.from("game_players").update({
      is_starter: true,
      slot_key: slot.key,
      position: slot.position,
    }).eq("id", player.id));
    state.selectedPlayerId = "";
    state.selectedSlotKey = "";
    await loadGame(game.id);
  }

  function byCreatedAt(a, b) {
    return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
  }

  function slotIndex(key, slots) {
    const index = slots.findIndex((slot) => slot.key === key);
    return index < 0 ? Number.MAX_SAFE_INTEGER : index;
  }

  function renderMatchBench(elapsed) {
    const bench = state.matchPlayers.filter((entry) => entry.status === "bench" && !(state.game.status === "setup" && entry.is_starter));
    const list = byId("game-bench-list");
    list.innerHTML = bench.length ? bench.map((entry) => {
      const played = playedSeconds(entry, elapsed);
      return `<button class="match-player-card${entry.player_id === state.selectedPlayerId ? " selected" : ""}" type="button" data-match-player="${esc(entry.player_id)}" draggable="${state.game.status !== "ended"}">
        <span class="bench-number">${esc(entry.player?.jersey_number || "–")}</span>
        <span class="match-player-info"><strong>${esc(entry.player?.name || "Player")}</strong><span>${entry.has_played ? "Subbed off" : entry.is_starter ? "Starting" : "Bench"} · ${formatClock(played)} played</span></span>
        <span class="player-status-mini">${entry.has_played ? "Played" : "Bench"}</span>
      </button>`;
    }).join("") : `<div class="bench-empty">${state.game.status === "setup" ? "Add your substitutes using Players." : "No substitutes on the bench."}</div>`;

    list.querySelectorAll("[data-match-player]").forEach((button) => {
      button.addEventListener("click", () => {
        const id = button.dataset.matchPlayer;
        if (state.game.status === "setup" && state.selectedSlotKey) {
          assignSetupPlayerToSlot(id, state.selectedSlotKey).catch(showError);
          return;
        }
        if (state.selectedSlotKey && state.game.status === "live") {
          placePlayerInSlot(id, state.selectedSlotKey).catch(showError);
          return;
        }
        state.selectedPlayerId = state.selectedPlayerId === id ? "" : id;
        if (state.game.status !== "setup") state.selectedSlotKey = "";
        renderGame();
      });
      button.addEventListener("dragstart", (event) => {
        state.draggedPlayerId = button.dataset.matchPlayer;
        event.dataTransfer?.setData("text/plain", button.dataset.matchPlayer);
      });
    });
  }

  function renderStats(elapsed) {
    const statusLabel = (entry) => entry.status === "on" ? "On pitch" : entry.has_played ? "Subbed off" : "Unused";
    const sorted = [...state.matchPlayers].sort((a, b) => {
      const direction = state.statsSort.direction === "asc" ? 1 : -1;
      const comparison = state.statsSort.key === "status"
        ? statusLabel(a).localeCompare(statusLabel(b))
        : playedSeconds(a, elapsed) - playedSeconds(b, elapsed);
      return comparison * direction || (a.player?.name || "").localeCompare(b.player?.name || "");
    });
    const maxPlayed = Math.max(0, ...sorted.map((entry) => playedSeconds(entry, elapsed)));
    byId("sort-status-header").setAttribute("aria-sort", state.statsSort.key === "status" ? (state.statsSort.direction === "asc" ? "ascending" : "descending") : "none");
    byId("sort-played-header").setAttribute("aria-sort", state.statsSort.key === "played" ? (state.statsSort.direction === "asc" ? "ascending" : "descending") : "none");
    byId("sort-status-button").setAttribute("aria-label", `Sort by status ${state.statsSort.key === "status" && state.statsSort.direction === "asc" ? "descending" : "ascending"}`);
    byId("sort-played-button").setAttribute("aria-label", `Sort by time played ${state.statsSort.key === "played" && state.statsSort.direction === "asc" ? "descending" : "ascending"}`);
    byId("sort-status-indicator").textContent = state.statsSort.key === "status" ? (state.statsSort.direction === "asc" ? "↑" : "↓") : "↕";
    byId("sort-played-indicator").textContent = state.statsSort.key === "played" ? (state.statsSort.direction === "asc" ? "↑" : "↓") : "↕";
    byId("stats-table").innerHTML = sorted.length ? sorted.map((entry) => {
      const seconds = playedSeconds(entry, elapsed);
      const positions = elapsedByPosition(entry, elapsed);
      const positionText = Object.entries(positions).filter(([, value]) => value > 0).sort((a, b) => b[1] - a[1])
        .map(([position, value]) => `${esc(position)} ${formatClock(value)}`).join(" · ") || "—";
      const status = statusLabel(entry);
      return `<tr class="${entry.has_played && seconds < maxPlayed ? "low-minutes" : ""}">
        <td><span class="table-player"><span class="table-jersey">${esc(entry.player?.jersey_number || "–")}</span>${esc(entry.player?.name || "Player")}</span></td>
        <td><span class="status-text status-${entry.status}">${status}</span></td>
        <td>${formatClock(seconds)}${entry.has_played && seconds < maxPlayed ? '<span class="low-flag">LOW</span>' : ""}</td>
        <td>${formatClock(benchSeconds(entry, elapsed))}</td><td class="position-stats">${positionText}</td>
      </tr>`;
    }).join("") : '<tr><td class="table-empty" colspan="5">Choose players from the club squad to get started.</td></tr>';
  }

  function sortStats(key) {
    if (state.statsSort.key === key) {
      state.statsSort.direction = state.statsSort.direction === "asc" ? "desc" : "asc";
    } else {
      state.statsSort = { key, direction: "asc" };
    }
    if (state.game) renderStats(currentElapsed());
  }

  function renderEvents() {
    const pageCount = Math.max(1, Math.ceil(state.eventCount / state.eventPageSize));
    byId("event-count").textContent = state.eventCount;
    byId("event-filter").value = state.eventFilter;
    byId("event-page-status").textContent = `${state.eventPage} / ${pageCount}`;
    byId("event-page-prev").disabled = state.eventPage <= 1;
    byId("event-page-next").disabled = state.eventPage >= pageCount;
    byId("event-pagination").hidden = state.eventCount <= state.eventPageSize;
    byId("event-list").innerHTML = state.events.length ? state.events.map((event) => {
      const details = event.details || {};
      return `<div class="event-row"><span class="event-time">${formatClock(event.elapsed_seconds)}</span><div class="event-copy"><strong>${esc(eventLabel(event.kind, details))}</strong><span>${esc(eventDescription(event.kind, details))}</span></div></div>`;
    }).join("") : `<p class="event-empty">${state.eventFilter === "all" ? "Substitutions, lineup changes and goals will appear here." : "No events match this filter."}</p>`;
  }

  async function loadMatchReportData() {
    const game = state.game;
    if (!game) throw new Error("Open a match before exporting its report.");

    const events = [];
    const pageSize = 500;
    for (let start = 0; ; start += pageSize) {
      const page = await query(
        client.from("game_events")
          .select("*")
          .eq("game_id", game.id)
          .order("created_at", { ascending: true })
          .order("id", { ascending: true })
          .range(start, start + pageSize - 1),
      );
      events.push(...page);
      if (page.length < pageSize) break;
    }

    return { game, players: [...state.matchPlayers], events, elapsed: currentElapsed(game) };
  }

  async function exportMatchReport() {
    const printWindow = window.open("", "_blank");
    if (!printWindow) throw new Error("Allow pop-ups for Touchline to open the PDF report.");
    printWindow.document.write("<!doctype html><title>Preparing match report</title><p>Preparing match report…</p>");

    try {
      const { game, players, events, elapsed } = await loadMatchReportData();
      printWindow.addEventListener("load", () => printWindow.print(), { once: true });
      printWindow.document.open();
      printWindow.document.write(buildMatchReportHtml(game, players, events, elapsed));
      printWindow.document.close();
      printWindow.document.querySelector(".print-button").addEventListener("click", () => printWindow.print());
      toast("Choose Save as PDF in the print dialog to download the report.");
    } catch (error) {
      printWindow.close();
      throw error;
    }
  }

  async function exportMatchCsv() {
    const { game, players, events, elapsed } = await loadMatchReportData();
    const clubName = state.club.name;
    const kickoff = events.find((event) => event.kind === "kickoff");
    const matchDate = kickoff?.created_at ? new Date(kickoff.created_at).toLocaleString() : "Not recorded";
    const status = game.status === "ended" ? "Ended" : game.status === "live" ? "Live" : "Setup";
    const scheduledSeconds = game.half_minutes * game.halves * 60;
    const metadata = {
      Match: game.name,
      Club: clubName,
      Opposition: "Opposition",
      Status: status,
      "Kick-off": matchDate,
      Score: `${game.club_score ?? 0}–${game.opponent_score ?? 0}`,
      "Match time (seconds)": Math.floor(elapsed),
      "Scheduled time (seconds)": scheduledSeconds,
      Formation: game.formation,
    };
    const headers = [
      "Record type", "Match", "Club", "Opposition", "Status", "Kick-off", "Score",
      "Match time (seconds)", "Scheduled time (seconds)", "Formation", "Player number",
      "Player", "Player status", "Played seconds", "Bench seconds", "Position",
      "Position seconds", "Event time (seconds)", "Event", "Details",
    ];
    const rows = [];
    const addRow = (type, fields = {}) => rows.push({ "Record type": type, ...metadata, ...fields });
    addRow("Match");

    players.forEach((entry) => {
      const playerStatus = game.status === "setup"
        ? entry.is_starter ? "Starter" : "Substitute"
        : game.status === "ended" && entry.status === "on"
          ? "On pitch at full time"
          : entry.status === "on" ? "On pitch" : entry.has_played ? "Subbed off" : "Unused";
      addRow("Player", {
        "Player number": entry.player?.jersey_number || "",
        Player: entry.player?.name || "Player",
        "Player status": playerStatus,
        "Played seconds": Math.floor(playedSeconds(entry, elapsed)),
        "Bench seconds": Math.floor(benchSeconds(entry, elapsed)),
      });
      Object.entries(elapsedByPosition(entry, elapsed))
        .filter(([, seconds]) => seconds > 0)
        .forEach(([position, seconds]) => addRow("Position time", {
          "Player number": entry.player?.jersey_number || "",
          Player: entry.player?.name || "Player",
          Position: position,
          "Position seconds": Math.floor(seconds),
        }));
    });

    events.forEach((event) => {
      const details = event.details || {};
      addRow(event.kind === "goal" ? "Goal" : "Event", {
        "Event time (seconds)": event.elapsed_seconds,
        Event: eventLabel(event.kind, details),
        Details: eventDescription(event.kind, details),
      });
    });

    const csvCell = (value) => {
      let text = String(value ?? "");
      if (/^[\u0000-\u0020]*[=+\-@]/.test(text)) text = `'${text}`;
      return `"${text.replaceAll('"', '""')}"`;
    };
    const csv = `\uFEFF${[headers, ...rows.map((row) => headers.map((header) => row[header] ?? ""))]
      .map((row) => row.map(csvCell).join(","))
      .join("\r\n")}`;
    const file = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(file);
    const link = document.createElement("a");
    const slug = game.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "match";
    link.href = url;
    link.download = `touchline-${slug}-report-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast("CSV match report downloaded.");
  }

  function buildMatchReportHtml(game, players, events, elapsed) {
    const clubName = state.club.name;
    const goals = events.filter((event) => event.kind === "goal");
    const kickoff = events.find((event) => event.kind === "kickoff");
    const matchDate = kickoff?.created_at
      ? new Date(kickoff.created_at).toLocaleString()
      : "Not recorded";
    const playerRows = [...players]
      .sort((a, b) => playedSeconds(b, elapsed) - playedSeconds(a, elapsed) || (a.player?.name || "").localeCompare(b.player?.name || ""))
      .map((entry) => {
        const status = game.status === "setup"
          ? entry.is_starter ? "Starter" : "Substitute"
          : game.status === "ended" && entry.status === "on"
            ? "On pitch at full time"
            : entry.status === "on" ? "On pitch" : entry.has_played ? "Subbed off" : "Unused";
        const positions = Object.entries(elapsedByPosition(entry, elapsed))
          .filter(([, seconds]) => seconds > 0)
          .sort((a, b) => b[1] - a[1])
          .map(([position, seconds]) => `${esc(position)} ${formatClock(seconds)}`)
          .join(" · ") || "—";
        return `<tr><td>${esc(entry.player?.jersey_number || "–")}</td><th scope="row">${esc(entry.player?.name || "Player")}</th><td>${esc(status)}</td><td>${formatClock(playedSeconds(entry, elapsed))}</td><td>${formatClock(benchSeconds(entry, elapsed))}</td><td>${positions}</td></tr>`;
      }).join("");
    const goalRows = goals.map((event) => {
      const details = event.details || {};
      const team = details.team === "club" ? clubName : "Opposition";
      const scorer = details.team === "club"
        ? `${details.player_name || "Player"}${details.position ? ` · ${details.position}` : ""}`
        : "—";
      return `<tr><td>${formatClock(event.elapsed_seconds)}</td><th scope="row">${esc(team)}</th><td>${esc(scorer)}</td></tr>`;
    }).join("");
    const eventRows = events.map((event) => {
      const details = event.details || {};
      return `<tr><td>${formatClock(event.elapsed_seconds)}</td><th scope="row">${esc(eventLabel(event.kind, details))}</th><td>${esc(eventDescription(event.kind, details)) || "—"}</td></tr>`;
    }).join("");
    const status = game.status === "ended" ? "Ended" : game.status === "live" ? "Live" : "Setup";
    const generatedAt = new Date().toLocaleString();
    const clubScore = game.club_score ?? 0;
    const opponentScore = game.opponent_score ?? 0;
    const totalScheduled = game.half_minutes * game.halves * 60;

    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(game.name)} — Match report</title>
  <style>
    :root { color-scheme: light; font-family: Arial, Helvetica, sans-serif; color: #23332a; background: #f3f5f2; }
    * { box-sizing: border-box; }
    body { margin: 0; padding: 32px 16px; }
    main { max-width: 1000px; margin: 0 auto; padding: 34px; background: #fff; }
    header { display: flex; align-items: flex-start; justify-content: space-between; gap: 20px; padding-bottom: 22px; border-bottom: 2px solid #e6ece4; }
    .brand { margin: 0 0 8px; color: #4a7950; font-size: 12px; font-weight: 700; letter-spacing: 2px; text-transform: uppercase; }
    h1 { margin: 0; font-size: clamp(26px, 5vw, 38px); line-height: 1.1; }
    .subtitle { margin: 8px 0 0; color: #738078; }
    .print-button { flex: 0 0 auto; padding: 11px 15px; border: 0; border-radius: 6px; background: #315d3b; color: #fff; font: inherit; font-weight: 700; cursor: pointer; }
    .score { display: flex; align-items: center; justify-content: center; gap: 16px; margin: 24px 0; padding: 21px; border-radius: 8px; background: #f2f7ef; }
    .score span { color: #66746a; font-size: 15px; font-weight: 700; }
    .score strong { color: #315d3b; font-size: 38px; font-variant-numeric: tabular-nums; }
    .score b { color: #89938b; font-size: 24px; font-weight: 400; }
    .facts { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin: 20px 0 30px; }
    .fact { padding: 12px; border: 1px solid #e7ece5; border-radius: 6px; }
    .fact span { display: block; margin-bottom: 5px; color: #829087; font-size: 10px; font-weight: 700; letter-spacing: .7px; text-transform: uppercase; }
    .fact strong { font-size: 14px; }
    section { margin-top: 30px; }
    h2 { margin: 0 0 12px; font-size: 19px; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th, td { padding: 9px 8px; border-bottom: 1px solid #e9ede8; text-align: left; vertical-align: top; }
    thead th { color: #718077; background: #f6f8f5; font-size: 10px; letter-spacing: .4px; text-transform: uppercase; }
    tbody th { font-weight: 700; }
    .empty { color: #758078; }
    footer { margin-top: 32px; padding-top: 14px; border-top: 1px solid #e5eae3; color: #829087; font-size: 10px; }
    @media (max-width: 650px) {
      body { padding: 0; }
      main { padding: 22px 14px; }
      header { flex-direction: column; }
      .facts { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      section { overflow-x: auto; }
      table { min-width: 620px; }
    }
    @page { size: A4; margin: 14mm; }
    @media print {
      :root { background: #fff; }
      body { padding: 0; }
      main { max-width: none; padding: 0; }
      .print-button { display: none; }
      .facts, .score, table, tr { break-inside: avoid; }
      thead { display: table-header-group; }
    }
  </style>
</head>
<body>
  <main>
    <header>
      <div><p class="brand">${esc(clubName)} · Match report</p><h1>${esc(game.name)}</h1><p class="subtitle">${esc(status)} · Generated ${esc(generatedAt)}</p></div>
      <button class="print-button" type="button" onclick="window.print()">Print / save as PDF</button>
    </header>
    <div class="score" aria-label="Final score"><span>${esc(clubName)}</span><strong>${clubScore}</strong><b>–</b><strong>${opponentScore}</strong><span>Opposition</span></div>
    <div class="facts">
      <div class="fact"><span>Kick-off</span><strong>${esc(matchDate)}</strong></div>
      <div class="fact"><span>Match time</span><strong>${formatClock(elapsed)}</strong></div>
      <div class="fact"><span>Scheduled</span><strong>${formatClock(totalScheduled)} · ${game.half_minutes} min × ${game.halves} ${game.halves === 1 ? "half" : "halves"}</strong></div>
      <div class="fact"><span>Formation</span><strong>${esc(game.formation.replaceAll("-", " — "))}</strong></div>
    </div>
    <section><h2>Player minutes</h2><table><thead><tr><th>No.</th><th>Player</th><th>Status</th><th>Played</th><th>Bench</th><th>Time by position</th></tr></thead><tbody>${playerRows || '<tr><td class="empty" colspan="6">No players were added to this match.</td></tr>'}</tbody></table></section>
    <section><h2>Goals</h2><table><thead><tr><th>Time</th><th>Team</th><th>Scorer · position</th></tr></thead><tbody>${goalRows || '<tr><td class="empty" colspan="3">No goals recorded.</td></tr>'}</tbody></table></section>
    <section><h2>Match timeline</h2><table><thead><tr><th>Time</th><th>Event</th><th>Details</th></tr></thead><tbody>${eventRows || '<tr><td class="empty" colspan="3">No match events recorded.</td></tr>'}</tbody></table></section>
    <footer>Generated by Touchline · Times are shown as minutes:seconds.</footer>
  </main>
</body>
</html>`;
  }

  function eventLabel(kind, details) {
    if (kind === "substitution") return "Substitution";
    if (kind === "goal") return details.team === "club" ? `${state.club.name} Goal` : "Opposition goal";
    if (kind === "position") return "Position change";
    if (kind === "formation") return "Formation change";
    if (kind === "kickoff") return "Kick-off";
    if (kind === "half_time") return "Half-time";
    if (kind === "full_time") return "Full time";
    return details.label || "Match update";
  }

  function eventDescription(kind, details) {
    if (kind === "substitution") return `${details.offName ? `${details.offName} off` : "Position filled"}${details.onName ? ` · ${details.onName} on` : ""}`;
    if (kind === "goal") return details.team === "club"
      ? `${details.player_name || "Player"} · ${details.position || "Position unknown"}`
      : "Opposition scored";
    if (kind === "position") return `${details.playerName || "Player"} · ${details.from || "—"} → ${details.to || "—"}`;
    if (kind === "formation") return `${details.from || "—"} → ${details.to || "—"}`;
    return details.label || "";
  }

  async function loadRoster() {
    if (!state.club) return;
    state.roster = await query(client.from("players").select("*").eq("club_id", state.club.id).is("archived_at", null).order("name"));
    byId("squad-count").textContent = state.roster.length;
    byId("roster-count").textContent = state.roster.length;
    renderRoster();
  }

  function renderRoster() {
    byId("roster-list").innerHTML = state.roster.length ? state.roster.map((player) => `
      <div class="roster-row"><span class="table-jersey">${esc(player.jersey_number || "–")}</span><strong>${esc(player.name)}</strong><span class="roster-tag">Club player</span><button class="remove-player" type="button" data-archive-player="${esc(player.id)}" aria-label="Remove ${esc(player.name)}">Remove</button></div>
    `).join("") : '<div class="roster-empty">No players added yet. Add the club squad above, one player per line.</div>';
  }

  function parseRosterLines(text) {
    return text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => {
      const numbered = line.match(/^#?(\d{1,2})\s*[-,:]?\s+(.+)$/);
      if (numbered) return { jersey_number: Number(numbered[1]), name: numbered[2].trim(), club_id: state.club.id };
      return { jersey_number: null, name: line, club_id: state.club.id };
    });
  }

  async function archivePlayer(playerId) {
    const related = state.games.length ? await query(client.from("game_players").select("game_id").eq("player_id", playerId)) : [];
    const gameIds = [...new Set(related.map((row) => row.game_id))];
    if (gameIds.length) {
      const games = await query(client.from("games").select("id,status").in("id", gameIds));
      if (games.some((game) => game.status !== "ended")) throw new Error("This player is selected for a game in progress or setup. Remove them from that match before removing them from the club squad.");
    }
    await query(client.from("players").update({ archived_at: new Date().toISOString() }).eq("id", playerId));
    await loadRoster();
    toast("Player removed from the club squad.");
  }

  async function openPlayersDialog() {
    const [roster, busyGames] = await Promise.all([
      query(client.from("players").select("*").eq("club_id", state.club.id).is("archived_at", null).order("name")),
      query(client.from("games").select("id").eq("club_id", state.club.id).eq("status", "live").neq("id", state.game.id)),
    ]);
    const busyIds = new Set();
    if (busyGames.length) {
      const busyRows = await query(client.from("game_players").select("player_id").in("game_id", busyGames.map((game) => game.id)));
      busyRows.forEach((row) => busyIds.add(row.player_id));
    }
    const existing = new Map(state.matchPlayers.map((entry) => [entry.player_id, entry]));
    const slotCount = gameSlots(state.game.formation).length;
    byId("selection-summary").textContent = `${state.matchPlayers.filter((entry) => entry.is_starter).length} starting · ${state.matchPlayers.length} selected · ${slotCount} positions`;
    byId("player-picker-list").innerHTML = roster.length ? roster.map((player) => {
      const current = existing.get(player.id);
      const locked = Boolean(current?.has_played);
      const busy = busyIds.has(player.id) && !current;
      const selected = Boolean(current);
      const role = current?.is_starter ? "starter" : "bench";
      const roleControl = state.game.status === "setup"
        ? `<select class="player-role" aria-label="${esc(player.name)} match role" ${locked || busy ? "disabled" : ""}><option value="bench" ${role === "bench" ? "selected" : ""}>Bench</option><option value="starter" ${role === "starter" ? "selected" : ""}>Starting</option></select>`
        : `<span class="picker-role">${current?.is_starter ? "Starter" : current ? "Bench" : ""}</span>`;
      return `<label class="picker-row${busy ? " picker-busy" : ""}${locked ? " picker-locked" : ""}">
        <input type="checkbox" class="player-choice" value="${esc(player.id)}" ${selected ? "checked" : ""} ${busy || locked ? "disabled" : ""} />
        <span class="picker-number">${esc(player.jersey_number || "–")}</span><span class="picker-name"><strong>${esc(player.name)}</strong><small>${busy ? "Already in another live game" : locked ? "Played — can't be removed" : "Club squad"}</small></span>${roleControl}
      </label>`;
    }).join("") : '<p class="picker-empty">Add players to the club squad before creating a match lineup.</p>';
    byId("players-dialog").showModal();
  }

  async function saveGamePlayers(event) {
    event.preventDefault();
    const game = state.game;
    const selected = [...byId("player-picker-list").querySelectorAll(".picker-row")].map((row) => {
      const checkbox = row.querySelector(".player-choice");
      return checkbox.checked ? {
        player_id: checkbox.value,
        is_starter: game.status === "setup" && row.querySelector(".player-role")?.value === "starter",
      } : null;
    }).filter(Boolean);
    const currentByPlayer = new Map(state.matchPlayers.map((entry) => [entry.player_id, entry]));
    const selectedIds = new Set(selected.map((item) => item.player_id));
    for (const entry of state.matchPlayers) {
      if (entry.has_played && !selectedIds.has(entry.player_id)) throw new Error("Players who have played cannot be removed from this match.");
    }
    const starterCount = selected.filter((item) => item.is_starter).length;
    const requiredSlots = gameSlots(game.formation).length;
    if (game.status === "setup" && starterCount > requiredSlots) throw new Error(`Choose no more than ${requiredSlots} starters for this formation.`);

    for (const entry of state.matchPlayers) {
      if (!selectedIds.has(entry.player_id)) {
        await query(client.from("game_players").delete().eq("id", entry.id));
        continue;
      }
      const chosen = selected.find((item) => item.player_id === entry.player_id);
      if (game.status === "setup" && !entry.has_played && entry.is_starter !== chosen.is_starter) {
        const update = chosen.is_starter
          ? { is_starter: true }
          : { is_starter: false, slot_key: null, position: null };
        await query(client.from("game_players").update(update).eq("id", entry.id));
      }
    }

    const additions = selected.filter((item) => !currentByPlayer.has(item.player_id)).map((item) => ({
      game_id: game.id,
      player_id: item.player_id,
      status: "bench",
      is_starter: item.is_starter,
      has_played: false,
      position_seconds: {},
      bench_since: game.status === "live" ? currentElapsed(game) : null,
    }));
    if (additions.length) await query(client.from("game_players").insert(additions));
    byId("players-dialog").close();
    state.selectedPlayerId = "";
    await loadGame(game.id);
    toast("Match squad saved.");
  }

  function closeActiveSegment(entry, elapsed) {
    const positionSeconds = { ...(entry.position_seconds || {}) };
    const seconds = entry.segment_since === null ? 0 : Math.max(0, elapsed - entry.segment_since);
    if (entry.position && seconds > 0) positionSeconds[entry.position] = (positionSeconds[entry.position] || 0) + seconds;
    return {
      played_seconds: entry.played_seconds + seconds,
      position_seconds: positionSeconds,
      segment_since: null,
    };
  }

  function closeBenchSegment(entry, elapsed) {
    const seconds = entry.bench_since === null ? 0 : Math.max(0, elapsed - entry.bench_since);
    return { bench_seconds: entry.bench_seconds + seconds, bench_since: null };
  }

  async function writeEvent(kind, elapsed, details, gameId) {
    await query(client.from("game_events").insert({
      game_id: gameId,
      kind,
      elapsed_seconds: elapsed,
      details,
      created_by: state.session.user.id,
    }));
  }

  async function startGame() {
    const game = state.game;
    const starters = state.matchPlayers.filter((entry) => entry.is_starter).sort(byCreatedAt);
    const slots = gameSlots(game.formation);
    if (starters.length !== slots.length) throw new Error(`Choose exactly ${slots.length} starters for this formation before kick-off.`);
    const lineup = setupLineupBySlot(starters, slots);
    const assignments = slots.map((slot) => {
      const entry = lineup.get(slot.key);
      if (!entry) throw new Error("Assign every starting player to a position before kick-off.");
      return { player_id: entry.player_id, slot_key: slot.key, position: slot.position };
    });
    await query(client.rpc("start_game", {
      target_game_id: game.id,
      starting_assignments: assignments,
    }));
    await loadGame(game.id);
  }

  async function toggleClock() {
    const game = state.game;
    if (game.status === "setup") {
      await startGame();
      return;
    }
    if (game.status !== "live") return;
    const elapsed = currentElapsed(game);
    if (game.clock_started_at) {
      await query(client.from("games").update({ elapsed_seconds: elapsed, clock_started_at: null }).eq("id", game.id).eq("status", "live"));
      await loadGame(game.id);
      return;
    }
    const patch = { elapsed_seconds: elapsed, clock_started_at: new Date().toISOString() };
    await query(client.from("games").update(patch).eq("id", game.id).eq("status", "live"));
    await loadGame(game.id);
  }

  async function endGame() {
    if (!window.confirm("End this game? The clock will stop and substitutions will be locked.")) return;
    const game = state.game;
    const elapsed = currentElapsed(game);
    const ended = await query(client.rpc("finish_game", {
      target_game_id: game.id,
      final_elapsed_seconds: elapsed,
      event_label: "Game ended by coach",
    }));
    await loadGame(game.id);
    toast(ended ? "Game ended. Match changes are now locked." : "This game had already ended.");
  }

  function openGoalScorerDialog() {
    if (state.game?.status !== "live") {
      toast("Start the game before recording goals.", true);
      return;
    }
    const rowOrder = { goalkeeper: 0, defence: 1, midfield: 2, attacking: 3, forwards: 4 };
    const slotOrder = new Map(
      gameSlots().sort((a, b) => rowOrder[a.row] - rowOrder[b.row] || a.key.localeCompare(b.key, undefined, { numeric: true }))
        .map((slot, index) => [slot.key, index]),
    );
    const playersOnPitch = state.matchPlayers
      .filter((entry) => entry.status === "on")
      .sort((a, b) => (slotOrder.get(a.slot_key) ?? Number.MAX_SAFE_INTEGER)
        - (slotOrder.get(b.slot_key) ?? Number.MAX_SAFE_INTEGER));
    byId("goal-scorer-list").innerHTML = playersOnPitch.length
      ? playersOnPitch.map((entry) => `
        <button class="goal-scorer-option" type="button" data-goal-scorer="${esc(entry.player_id)}">
          <span class="bench-number">${esc(entry.player?.jersey_number || "–")}</span>
          <span><strong>${esc(entry.player?.name || "Player")}</strong><small>${esc(entry.position || "Position unknown")}</small></span>
        </button>
      `).join("")
      : '<p class="picker-empty">There are no players on the pitch to select as scorer.</p>';
    if (!byId("goal-scorer-dialog").open) byId("goal-scorer-dialog").showModal();
  }

  async function recordGoal(team, scorerId = null) {
    const game = state.game;
    if (game?.status !== "live") throw new Error("Goals can only be recorded while the game is live.");
    await query(client.rpc("record_goal", {
      target_game_id: game.id,
      scoring_team: team,
      scorer_player_id: scorerId,
      goal_elapsed_seconds: currentElapsed(game),
    }));
    byId("goal-scorer-dialog").close();
    await loadGame(game.id);
  }

  async function undoLatestGoal() {
    const game = state.game;
    if (!game) return;
    const undone = await query(client.rpc("undo_latest_goal", { target_game_id: game.id }));
    if (!undone) throw new Error("There are no recorded goals to undo.");
    await loadGame(game.id);
    toast("Latest goal removed and score corrected.");
  }

  async function deleteGame(gameId) {
    const game = state.games.find((item) => item.id === gameId) || state.game;
    const gameName = game?.id === gameId ? game.name : "this game";
    if (!window.confirm(`Delete "${gameName}" and its match history for all coaches? This cannot be undone.`)) return;
    const deleted = await query(client.rpc("delete_game", { target_game_id: gameId }));
    if (!deleted) {
      await loadGames();
      throw new Error("This game has already been deleted.");
    }
    if (state.game?.id === gameId) {
      if (state.gameChannel) client.removeChannel(state.gameChannel);
      state.gameChannel = null;
      state.game = null;
      state.matchPlayers = [];
      state.events = [];
      state.eventCount = 0;
      state.eventPage = 1;
      state.eventFilter = "all";
      setView("games");
    } else {
      await loadGames();
    }
    toast("Game deleted.");
  }

  async function placePlayerInSlot(playerId, slotKey) {
    const game = state.game;
    if (!game || game.status !== "live") return;
    const player = state.matchPlayers.find((entry) => entry.player_id === playerId);
    const slot = gameSlots(game.formation).find((item) => item.key === slotKey);
    if (!player || !slot) return;
    const elapsed = currentElapsed(game);
    const occupant = state.matchPlayers.find((entry) => entry.status === "on" && entry.slot_key === slotKey);
    if (player.status === "on") {
      if (player.player_id === occupant?.player_id) {
        state.selectedSlotKey = slotKey;
        state.selectedPlayerId = playerId;
        renderGame();
        return;
      }
      if (occupant) {
        const playerPatch = closeActiveSegment(player, elapsed);
        const occupantPatch = closeActiveSegment(occupant, elapsed);
        await query(client.from("game_players").update({ ...playerPatch, slot_key: slotKey, position: occupant.position, segment_since: elapsed }).eq("id", player.id));
        await query(client.from("game_players").update({ ...occupantPatch, slot_key: player.slot_key, position: player.position, segment_since: elapsed }).eq("id", occupant.id));
        await writeEvent("position", elapsed, { playerName: player.player?.name, from: player.position, to: occupant.position }, game.id);
      } else {
        const patch = closeActiveSegment(player, elapsed);
        await query(client.from("game_players").update({ ...patch, slot_key: slotKey, position: slot.position, segment_since: elapsed }).eq("id", player.id));
        await writeEvent("position", elapsed, { playerName: player.player?.name, from: player.position, to: slot.position }, game.id);
      }
    } else {
      const incomingPatch = closeBenchSegment(player, elapsed);
      if (occupant) {
        const outgoingPatch = closeActiveSegment(occupant, elapsed);
        await query(client.from("game_players").update({
          ...outgoingPatch, status: "bench", slot_key: null, bench_since: elapsed,
        }).eq("id", occupant.id));
      }
      await query(client.from("game_players").update({
        ...incomingPatch,
        status: "on",
        has_played: true,
        slot_key: slotKey,
        position: slot.position,
        segment_since: elapsed,
        bench_since: null,
      }).eq("id", player.id));
      await writeEvent("substitution", elapsed, {
        ...(occupant ? { offName: occupant.player?.name } : {}),
        onName: player.player?.name,
        position: slot.position,
      }, game.id);
    }
    state.selectedPlayerId = "";
    state.selectedSlotKey = "";
    await loadGame(game.id);
  }

  async function moveSetupPlayerToBench(playerId) {
    const game = state.game;
    const player = state.matchPlayers.find((entry) => entry.player_id === playerId);
    if (game?.status !== "setup" || !player?.is_starter) return;
    await query(client.from("game_players").update({
      is_starter: false,
      slot_key: null,
      position: null,
    }).eq("id", player.id));
    state.selectedPlayerId = "";
    state.selectedSlotKey = "";
    await loadGame(game.id);
  }

  async function takePlayerOff(playerId) {
    const game = state.game;
    const player = state.matchPlayers.find((entry) => entry.player_id === playerId);
    if (!player || player.status !== "on" || game?.status !== "live") return;
    const elapsed = currentElapsed(game);
    const patch = closeActiveSegment(player, elapsed);
    await query(client.from("game_players").update({
      ...patch,
      status: "bench",
      slot_key: null,
      bench_since: elapsed,
    }).eq("id", player.id));
    await writeEvent("substitution", elapsed, { offName: player.player?.name, onName: "", position: player.position }, game.id);
    state.selectedPlayerId = "";
    await loadGame(game.id);
  }

  async function applyFormation() {
    const game = state.game;
    const formation = byId("custom-formation").value.trim() || byId("formation-select").value;
    const slots = gameSlots(formation);
    if (!slots.length) throw new Error("Enter an outfield formation such as 2-3-1.");
    if (game.status === "setup") {
      const starters = state.matchPlayers.filter((entry) => entry.is_starter).length;
      if (starters > slots.length) throw new Error(`This formation has ${slots.length} positions. Change your starting players before applying it.`);
      await query(client.from("games").update({ formation }).eq("id", game.id));
    } else if (game.status === "live") {
      const elapsed = currentElapsed(game);
      const active = state.matchPlayers.filter((entry) => entry.status === "on").sort((a, b) => slotIndex(a.slot_key, gameSlots(game.formation)) - slotIndex(b.slot_key, gameSlots(game.formation)));
      const remaining = active.slice(0, slots.length);
      for (let index = slots.length; index < active.length; index += 1) {
        const player = active[index];
        await query(client.from("game_players").update({
          ...closeActiveSegment(player, elapsed), status: "bench", slot_key: null, bench_since: elapsed,
        }).eq("id", player.id));
      }
      for (let index = 0; index < remaining.length; index += 1) {
        const player = remaining[index];
        const slot = slots[index];
        const patch = closeActiveSegment(player, elapsed);
        await query(client.from("game_players").update({
          ...patch, slot_key: slot.key, position: slot.position, segment_since: elapsed,
        }).eq("id", player.id));
      }
      await query(client.from("games").update({ formation }).eq("id", game.id));
    }
    await writeEvent("formation", currentElapsed(game), { from: game.formation, to: formation }, game.id);
    byId("custom-formation").value = "";
    byId("formation-panel").open = false;
    await loadGame(game.id);
    toast(`Formation changed to ${formation}.`);
  }

  async function updateMatchLength() {
    const minutes = Number(byId("half-minutes").value);
    const halves = Number(byId("half-count").value);
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 120 || !Number.isInteger(halves) || halves < 1 || halves > 4) {
      throw new Error("Choose 1–120 minutes per half and between 1 and 4 halves.");
    }
    await query(client.from("games").update({ half_minutes: minutes, halves }).eq("id", state.game.id).eq("status", "setup"));
    await loadGame(state.game.id);
  }

  async function handleRosterAdd(event) {
    event.preventDefault();
    const players = parseRosterLines(byId("roster-lines").value);
    if (!players.length) throw new Error("Enter at least one player name.");
    await query(client.from("players").insert(players));
    byId("roster-lines").value = "";
    await loadRoster();
    toast(`${players.length} player${players.length === 1 ? "" : "s"} added to the club squad.`);
  }

  async function handleCreateGame(event) {
    event.preventDefault();
    const name = byId("new-game-name").value.trim();
    if (!name) throw new Error("Enter a name for this game.");
    const game = await query(client.from("games").insert({
      club_id: state.club.id,
      name,
      created_by: state.session.user.id,
    }).select("*").single());
    byId("create-game-dialog").close();
    byId("create-game-form").reset();
    await loadGames();
    await openGame(game.id);
  }

  async function handleCreateClub(event) {
    event.preventDefault();
    const name = byId("club-name").value.trim();
    const club = await query(client.rpc("create_club", { club_name: name }));
    displayClub(club);
  }

  async function handleJoinClub(event) {
    event.preventDefault();
    const code = byId("join-code").value.trim();
    const club = await query(client.rpc("join_club_by_code", { invite_code: code }));
    displayClub(club);
  }

  function authRedirectUrl() {
    return config.authRedirectUrl?.trim()
      || `${window.location.origin}${window.location.pathname}${window.location.search}`;
  }

  function setAuthPanel(panelId) {
    ["login-panel", "forgot-panel"].forEach((id) => {
      byId(id).hidden = id !== panelId;
    });
    byId("sign-in-password").value = "";
    byId("auth-message").textContent = "";
    if (panelId === "forgot-panel") byId("reset-email").value = byId("sign-in-email").value;
  }

  async function requestSignIn(event) {
    event.preventDefault();
    const email = byId("sign-in-email").value.trim();
    const password = byId("sign-in-password").value;
    const message = byId("auth-message");
    message.textContent = "";
    const { error } = await client.auth.signInWithPassword({ email, password });
    if (error) throw error;
  }

  async function requestPasswordReset(event) {
    event.preventDefault();
    const email = byId("reset-email").value.trim();
    const { error } = await client.auth.resetPasswordForEmail(email, { redirectTo: authRedirectUrl() });
    if (error) throw error;
    byId("auth-message").textContent = "If an account exists for that address, a password reset link is on its way.";
  }

  async function updatePassword(event) {
    event.preventDefault();
    const password = byId("new-password").value;
    const confirmation = byId("new-password-confirm").value;
    if (password.length < 8) throw new Error("Choose a password with at least 8 characters.");
    if (password !== confirmation) throw new Error("The passwords don’t match.");
    const { error } = await client.auth.updateUser({ password });
    if (error) throw error;
    byId("password-update-message").textContent = "Password saved.";
    await loadWorkspace();
    toast("Your password has been updated.");
  }

  async function handleAuthChange(event, session) {
    state.session = session;
    if (event === "PASSWORD_RECOVERY" && session) {
      showScreen("password-reset-screen");
      return;
    }
    if (!session) {
      if (state.clubChannel) client.removeChannel(state.clubChannel);
      if (state.gameChannel) client.removeChannel(state.gameChannel);
      state.clubChannel = null;
      state.gameChannel = null;
      state.club = null;
      state.game = null;
      showScreen("auth-screen");
      return;
    }
    try {
      await loadWorkspace();
    } catch (error) {
      showError(error);
    }
  }

  document.querySelectorAll(".nav-item").forEach((button) => {
    button.addEventListener("click", () => setView(button.dataset.view));
  });
  document.querySelectorAll("[data-auth-panel]").forEach((button) => {
    button.addEventListener("click", () => setAuthPanel(button.dataset.authPanel));
  });
  byId("help-view").addEventListener("click", (event) => {
    const button = event.target.closest("[data-guide-view]");
    if (button) setView(button.dataset.guideView);
  });
  byId("game-search").addEventListener("input", renderGames);
  byId("create-game-open").addEventListener("click", () => byId("create-game-dialog").showModal());
  document.querySelectorAll("[data-close-dialog]").forEach((button) => {
    button.addEventListener("click", () => byId(button.dataset.closeDialog).close());
  });
  byId("create-game-form").addEventListener("submit", (event) => { event.preventDefault(); action(() => handleCreateGame(event)); });
  byId("sign-in-form").addEventListener("submit", (event) => { event.preventDefault(); action(() => requestSignIn(event)); });
  byId("password-reset-request-form").addEventListener("submit", (event) => { event.preventDefault(); action(() => requestPasswordReset(event)); });
  byId("password-update-form").addEventListener("submit", (event) => { event.preventDefault(); action(() => updatePassword(event)); });
  byId("create-club-form").addEventListener("submit", (event) => { event.preventDefault(); action(() => handleCreateClub(event)); });
  byId("join-club-form").addEventListener("submit", (event) => { event.preventDefault(); action(() => handleJoinClub(event)); });
  byId("add-roster-form").addEventListener("submit", (event) => { event.preventDefault(); action(() => handleRosterAdd(event)); });
  byId("manage-players-open").addEventListener("click", () => action(openPlayersDialog));
  byId("players-inline-open").addEventListener("click", () => action(openPlayersDialog));
  byId("mobile-back").addEventListener("click", () => setView("games"));
  byId("mobile-players").addEventListener("click", () => action(openPlayersDialog));
  byId("mobile-takeoff").addEventListener("click", () => action(() => takePlayerOff(state.selectedPlayerId)));
  byId("manage-players-form").addEventListener("submit", (event) => { event.preventDefault(); action(() => saveGamePlayers(event)); });
  byId("game-clock-action").addEventListener("click", () => {
    action(async () => {
      const starting = state.game.status === "setup";
      if (starting) {
        await updateMatchLength();
        if (state.game.status !== "setup") {
          toast("Another coach has already started this game.");
          return;
        }
      }
      await toggleClock();
    });
  });
  byId("mobile-clock").addEventListener("click", () => {
    action(async () => {
      if (state.game.status === "setup") {
        await updateMatchLength();
        if (state.game.status !== "setup") {
          toast("Another coach has already started this game.");
          return;
        }
      }
      await toggleClock();
    });
  });
  byId("end-game").addEventListener("click", () => action(endGame));
  byId("export-match-report").addEventListener("click", () => action(exportMatchReport));
  byId("export-match-csv").addEventListener("click", () => action(exportMatchCsv));
  byId("club-score-add").addEventListener("click", openGoalScorerDialog);
  byId("opponent-score-add").addEventListener("click", () => action(() => recordGoal("opponent")));
  byId("undo-goal").addEventListener("click", () => action(undoLatestGoal));
  byId("goal-scorer-list").addEventListener("click", (event) => {
    const button = event.target.closest("[data-goal-scorer]");
    if (button) action(() => recordGoal("club", button.dataset.goalScorer));
  });
  byId("back-to-games").addEventListener("click", () => setView("games"));
  byId("event-filter").addEventListener("change", () => {
    state.eventFilter = byId("event-filter").value;
    state.eventPage = 1;
    action(loadEventPage);
  });
  byId("event-page-prev").addEventListener("click", () => {
    if (state.eventPage <= 1) return;
    state.eventPage -= 1;
    action(loadEventPage);
  });
  byId("event-page-next").addEventListener("click", () => {
    const pageCount = Math.ceil(state.eventCount / state.eventPageSize);
    if (state.eventPage >= pageCount) return;
    state.eventPage += 1;
    action(loadEventPage);
  });
  byId("apply-formation").addEventListener("click", () => action(applyFormation));
  byId("stats-table").closest("table").querySelector("thead").addEventListener("click", (event) => {
    const button = event.target.closest("[data-sort-stats]");
    if (button) sortStats(button.dataset.sortStats);
  });
  byId("half-minutes").addEventListener("change", () => action(updateMatchLength));
  byId("half-count").addEventListener("change", () => action(updateMatchLength));
  byId("roster-list").addEventListener("click", (event) => {
    const button = event.target.closest("[data-archive-player]");
    if (button && window.confirm("Remove this player from the club squad? Their match history will be kept.")) {
      action(() => archivePlayer(button.dataset.archivePlayer));
    }
  });
  byId("game-list").addEventListener("click", (event) => {
    const open = event.target.closest("[data-open-game]");
    const remove = event.target.closest("[data-delete-game]");
    if (open) action(() => openGame(open.dataset.openGame));
    if (remove) action(() => deleteGame(remove.dataset.deleteGame));
    if (event.target.closest("[data-create-game]")) byId("create-game-dialog").showModal();
  });
  document.querySelector(".match-squad-panel").addEventListener("dragover", (event) => {
    if (state.game?.status === "setup" || state.game?.status === "live") event.preventDefault();
  });
  document.querySelector(".match-squad-panel").addEventListener("drop", (event) => {
    event.preventDefault();
    const playerId = event.dataTransfer?.getData("text/plain") || state.draggedPlayerId;
    if (!playerId) return;
    const move = state.game?.status === "setup"
      ? moveSetupPlayerToBench(playerId)
      : takePlayerOff(playerId);
    move.catch(showError);
  });
  byId("sign-out").addEventListener("click", () => action(() => client.auth.signOut()));
  byId("mobile-sign-out").addEventListener("click", () => action(() => client.auth.signOut()));
  byId("sign-out-onboarding").addEventListener("click", () => action(() => client.auth.signOut()));
  byId("copy-code").addEventListener("click", () => action(async () => {
    await navigator.clipboard.writeText(state.club.join_code);
    toast("Coach invite code copied.");
  }));
  byId("copy-code-mobile").addEventListener("click", () => action(async () => {
    await navigator.clipboard.writeText(state.club.join_code);
    toast("Coach invite code copied.");
  }));

  window.setInterval(() => {
    if (state.view === "game" && state.game) renderGame();
  }, 1000);

  client.auth.onAuthStateChange((event, session) => {
    window.setTimeout(() => handleAuthChange(event, session), 0);
  });
  client.auth.getSession().then(({ data, error }) => {
    if (error) throw error;
    return handleAuthChange("INITIAL_SESSION", data.session);
  }).catch(showError);
}
