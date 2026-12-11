import { randomBytes, randomUUID } from "node:crypto";
import { WebSocket, WebSocketServer } from "ws";
import { memoryRoomStore, updateRoom } from "./room-store.mjs";
import { MAX_STARVING_ROUNDS } from "../src/game/config/starvation.mjs";

const presenceDuration = 30_000;
const playerKeys = new Set([
  "name", "ready", "checkedRole", "camouflagedTo", "predictedWinner", "biomeHistory", "peekTargets", "peekResults",
]);
const attackKeys = new Set(["status", "hasEaten", "protectedRound"]);
const roomKeys = new Set(["phase", "round", "animalConfig", "savedPlayers", "attackLogs"]);

function isPresent(player, now) {
  return player.connectionId && player.expiresAt > now;
}

function getMovementStatus(room, players, now) {
  const assigned = new Map(players.filter((player) => player.state.role).map((player) => [player.id, player]));
  const missingNames = [];
  for (const saved of room.state.savedPlayers ?? []) {
    const player = assigned.get(saved.currentId);
    if (!player) {
      if (saved.state.status !== "DEAD") missingNames.push(`${saved.name} (연결 끊김)`);
      continue;
    }
    if (player.state.status !== "DEAD" && !player.state.biomeHistory?.[room.state.round - 1]) {
      const name = player.state.name || player.name;
      missingNames.push(isPresent(player, now) ? name : `${name} (연결 끊김)`);
    }
  }
  return {
    missingNames,
    canAdvance: Boolean(room.state.savedPlayers?.length) && missingNames.length === 0,
  };
}

function advanceRoundPhase(room, player, message, now) {
  const { phase, round } = room.state;
  if (message.phase !== phase || message.round !== round) return false;
  if (room.hostId !== player.id && room.state.captainId !== player.id) return "advance-forbidden";

  const players = Object.values(room.players);
  if (phase === "MOVE_BIOME") {
    if (!getMovementStatus(room, players, now).canAdvance) return "movement-incomplete";
    room.state.phase = "ATTACK";
  } else if (phase === "ATTACK") {
    for (const entry of players) {
      const { state } = entry;
      if (state.status !== "ALIVE" || !Object.hasOwn(MAX_STARVING_ROUNDS, state.role)) continue;
      const missedMeals = (state.hasEaten ?? []).slice(0, round).filter((eaten) => !eaten).length;
      if (missedMeals <= MAX_STARVING_ROUNDS[state.role]) continue;
      state.status = "DEAD";
      (room.state.attackLogs ??= []).push({
        round,
        type: "STARVE",
        defenderId: entry.id,
        message: `${state.name || entry.name}님이 굶어 죽었습니다.`,
      });
    }
    room.state.round = round + 1;
    room.state.phase = round === 4 ? "RESULT" : "MOVE_BIOME";
  } else {
    return false;
  }
  room.phaseStartedAt = now;
  return true;
}

function applyUpdate(room, player, message) {
  if (!Number.isSafeInteger(message.seq) || message.seq <= player.ack || !Array.isArray(message.changes)) {
    return false;
  }
  const isHost = room.hostId === player.id;
  const canAttack = room.state.phase === "ATTACK" && player.state.role && player.state.status === "ALIVE";
  const players = Object.values(room.players);
  for (const change of message.changes) {
    if (!change || typeof change.key !== "string" || !Object.hasOwn(change, "value")) continue;
    const { playerId, key, value } = change;
    if (playerId === undefined) {
      if (key === "attackLogs" && change.append && (isHost || canAttack)) {
        (room.state.attackLogs ??= []).push(value);
      } else if (key === "captainId" && isHost && (room.state.phase ?? "SETTING") === "SETTING") {
        if (value === null || players.some((entry) =>
          entry.id === value && entry.id !== room.hostId && isPresent(entry, Date.now())
        )) room.state.captainId = value;
      } else if (isHost && roomKeys.has(key)) {
        if (key === "phase" && room.state.phase === "MOVE_BIOME" && value === "ATTACK" &&
            !getMovementStatus(room, players, Date.now()).canAdvance) continue;
        if ((key === "phase" || key === "round") && room.state[key] !== value) {
          room.phaseStartedAt = Date.now();
        }
        room.state[key] = value;
        if (key === "phase" && value === "SETTING") {
          room.state.savedPlayers = [];
          const now = Date.now();
          for (const entry of players) {
            if (!isPresent(entry, now)) entry.state = { name: entry.state.name };
            delete entry.state.peekTargets;
            delete entry.state.peekResults;
          }
        }
      }
      continue;
    }
    const ownState = playerId === player.id && playerKeys.has(key);
    if (!isHost && !ownState && !(canAttack && attackKeys.has(key))) continue;
    if (!isHost && key === "biomeHistory" && room.state.phase !== "MOVE_BIOME") continue;
    if (!/^[a-zA-Z][a-zA-Z0-9]*$/.test(key) || Object.hasOwn(Object.prototype, key)) continue;
    const target = players.find((entry) => entry.id === playerId);
    if (target) target.state[key] = value;
  }
  player.ack = message.seq;
  return true;
}

export function attachRooms(server, allowedOrigins = [], store = memoryRoomStore(), distributed = false) {
  const allowed = new Set(allowedOrigins);
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 });
  const subscriptions = new Map();

  function send(socket, message) {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  }

  function publish(code, room) {
    const clients = subscriptions.get(code);
    if (!clients) return;
    const now = Date.now();
    const roomPlayers = Object.values(room.players);
    const movementPhase = room.state.phase === "MOVE_BIOME";
    const movementStatus = movementPhase ? getMovementStatus(room, roomPlayers, now) : undefined;
    const players = roomPlayers
      .filter((player) => isPresent(player, now))
      .map(({ id, name, state }) => ({ id, name, state }));
    for (const client of clients) {
      if (room.revision < client.revision) continue;
      client.revision = room.revision;
      const player = Object.hasOwn(room.players, client.token) ? room.players[client.token] : null;
      if (!player || player.connectionId !== client.id) {
        client.socket.close(4001);
        continue;
      }
      if (client.playerId !== player.id) {
        client.playerId = player.id;
        send(client.socket, { type: "joined", code, id: player.id, token: client.token });
      }
      const isHost = player.id === room.hostId;
      const canManage = isHost || player.id === room.state.captainId;
      const visiblePlayers = movementPhase && !isHost
        ? players.map((entry) => {
          if (entry.id === player.id || !Array.isArray(entry.state.biomeHistory)) return entry;
          return { ...entry, state: { ...entry.state, biomeHistory: entry.state.biomeHistory.slice(0, room.state.round - 1) } };
        })
        : players;
      const snapshot = JSON.stringify({
        type: "snapshot",
        ack: player.ack,
        hostId: room.hostId,
        players: visiblePlayers,
        state: canManage ? { ...room.state, movementStatus } : room.state,
        phaseStartedAt: room.phaseStartedAt,
      });
      if (snapshot !== client.snapshot && client.socket.readyState === WebSocket.OPEN) {
        client.snapshot = snapshot;
        client.socket.send(snapshot);
      }
    }
  }

  server.on("upgrade", (request, socket, head) => {
    if (!["/multiplayer", "/api/multiplayer"].includes(request.url?.split("?")[0])) return;
    const origin = request.headers.origin;
    const sameOrigin = origin === `http://${request.headers.host}` ||
      origin === `https://${request.headers.host}`;
    if (origin && !sameOrigin && !allowed.has(origin)) {
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      return;
    }
    sockets.handleUpgrade(request, socket, head, (client) => sockets.emit("connection", client));
  });

  const heartbeat = setInterval(() => {
    for (const socket of sockets.clients) {
      if (socket.alive === false) {
        socket.terminate();
        continue;
      }
      socket.alive = false;
      socket.ping();
    }
    store.sweep?.();
  }, 15_000);
  heartbeat.unref();

  let refreshing = false;
  const sync = distributed ? setInterval(async () => {
    if (refreshing) return;
    refreshing = true;
    try {
      await Promise.all([...subscriptions.keys()].map(async (code) => {
        const value = await store.read(code);
        if (value) publish(code, JSON.parse(value));
      }));
    } catch {
      // The next poll or client heartbeat retries during a storage interruption.
    } finally {
      refreshing = false;
    }
  }, 750) : undefined;
  sync?.unref();

  server.once("close", () => {
    clearInterval(heartbeat);
    clearInterval(sync);
    for (const socket of sockets.clients) socket.terminate();
    sockets.close();
  });

  sockets.on("connection", (socket) => {
    const client = { id: randomUUID(), socket, revision: -1 };
    let operations = Promise.resolve();
    socket.on("error", () => socket.terminate());
    socket.on("pong", () => { socket.alive = true; });

    function fail(message, reason) {
      send(socket, { type: "error", message, reason });
      socket.close();
    }

    async function join(message) {
      let code = typeof message.code === "string" ? message.code.toUpperCase() : "";
      if (code && !/^[A-F0-9]{8}$/.test(code)) {
        fail("방을 찾을 수 없습니다. 방 코드를 확인하세요.", "room-missing");
        return;
      }

      const token = typeof message.token === "string" && message.token ? message.token : randomUUID();
      const now = Date.now();
      const addPlayer = (room) => {
        let player = Object.hasOwn(room.players, token) ? room.players[token] : null;
        if (!player && message.token) return "seat-missing";
        if (!player) {
          const tokens = Object.keys(room.players);
          if (tokens.length >= 64) {
            const inactive = tokens.find((key) => {
              const entry = room.players[key];
              return !isPresent(entry, now) && !entry.state.role && entry.id !== room.hostId;
            });
            if (!inactive) return "room-full";
            delete room.players[inactive];
          }
          player = { id: randomUUID(), name: `Player ${room.nextName++}`, state: {} };
          room.players[token] = player;
        }
        player.connectionId = client.id;
        player.expiresAt = now + presenceDuration;
        player.ack = 0;
        room.hostId ??= player.id;
        return true;
      };

      let room;
      if (!code) {
        room = { hostId: null, state: {}, players: {}, nextName: 1, phaseStartedAt: now, revision: 0 };
        if (addPlayer(room) !== true) return fail("방을 만들 수 없습니다.");
        do {
          code = randomBytes(4).toString("hex").toUpperCase();
        } while (!(await store.write(code, null, JSON.stringify(room))));
      } else {
        const joined = await updateRoom(store, code, addPlayer);
        if (!joined) return fail("방을 찾을 수 없습니다. 방 코드를 확인하세요.", "room-missing");
        if (joined.result === "seat-missing") return fail("이전 참가 정보를 찾을 수 없습니다. 방에 다시 참가하세요.", "seat-missing");
        if (joined.result === "room-full") return fail("방에 참가할 수 있는 인원을 초과했습니다.");
        room = joined.room;
      }

      client.code = code;
      client.token = token;
      if (!subscriptions.has(code)) subscriptions.set(code, new Set());
      subscriptions.get(code).add(client);
      publish(code, room);
    }

    async function handle(data) {
      let message;
      try {
        message = JSON.parse(data.toString());
      } catch {
        socket.close(1007);
        return;
      }
      if (!message || typeof message !== "object") return;
      if (!client.code) {
        if (message.type === "join") await join(message);
        return;
      }
      const updated = await updateRoom(store, client.code, (room) => {
        const player = room.players[client.token];
        if (player?.connectionId !== client.id) return "superseded";
        const now = Date.now();
        if (message.type === "ping") {
          if (player.expiresAt > now + presenceDuration - 10_000) return false;
          player.expiresAt = now + presenceDuration;
          return true;
        }
        if (message.type === "update") return applyUpdate(room, player, message);
        if (message.type === "advance") return advanceRoundPhase(room, player, message, now);
        if (message.type === "rejoin") {
          const saved = (Array.isArray(room.state.savedPlayers) ? room.state.savedPlayers : [])
            .find((entry) => entry?.originalId === message.originalId);
          const formerToken = Object.keys(room.players).find((key) => room.players[key].id === saved?.currentId);
          const former = formerToken && room.players[formerToken];
          if (!room.state.phase || room.state.phase === "SETTING" || player.state.role ||
              !saved || !former || isPresent(former, now)) return "seat-unavailable";
          delete room.players[formerToken];
          room.players[client.token] = {
            ...former,
            state: { ...saved.state, ...former.state },
            connectionId: client.id,
            expiresAt: now + presenceDuration,
            ack: player.ack,
          };
          return true;
        }
        return false;
      });

      if (!updated) return fail("방을 찾을 수 없습니다. 방 코드를 확인하세요.", "room-missing");
      if (updated.result === "superseded") {
        socket.close(4001);
        return;
      }
      if (updated.result === "movement-incomplete") {
        send(socket, { type: "notice", message: "아직 장소를 선택하지 않은 플레이어가 있습니다." });
      }
      if (updated.result === "advance-forbidden") {
        send(socket, { type: "notice", message: "진행자와 방장만 이 단계를 종료할 수 있습니다." });
      }
      if (updated.result === "seat-unavailable") {
        send(socket, { type: "notice", message: "해당 플레이어로 다시 참가할 수 없습니다." });
      }
      if (message.type === "ping") send(socket, { type: "pong" });
      publish(client.code, updated.room);
    }

    socket.on("message", (data) => {
      operations = operations.then(() => handle(data)).catch(() => {
        fail("방 서버에 일시적인 문제가 발생했습니다. 잠시 후 다시 시도하세요.");
      });
    });

    socket.on("close", () => {
      void operations.then(async () => {
        if (!client.code) return;
        const clients = subscriptions.get(client.code);
        clients?.delete(client);
        if (!clients?.size) subscriptions.delete(client.code);
        const updated = await updateRoom(store, client.code, (room) => {
          const player = room.players[client.token];
          if (player?.connectionId !== client.id) return false;
          player.connectionId = null;
          player.expiresAt = 0;
          return true;
        });
        if (updated) publish(client.code, updated.room);
      }).catch(() => {
        // Presence expires even if the function shuts down before recording the disconnect.
      });
    });
  });
}
