import { randomBytes, randomUUID } from "node:crypto";
import { WebSocket, WebSocketServer } from "ws";
import { memoryRoomStore, updateRoom } from "./room-store.mjs";

const presenceDuration = 30_000;
const playerKeys = new Set([
  "name", "ready", "checkedRole", "camouflagedTo", "predictedWinner", "biomeHistory", "peekTargets", "peekResults",
]);
const attackKeys = new Set(["status", "hasEaten", "protectedRound"]);
const roomKeys = new Set(["phase", "round", "animalConfig", "savedPlayers", "attackLogs"]);

function isPresent(player, now) {
  return player.connectionId && player.expiresAt > now;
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
      } else if (isHost && roomKeys.has(key)) {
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
    const players = Object.values(room.players)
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
      const snapshot = JSON.stringify({
        type: "snapshot",
        ack: player.ack,
        hostId: room.hostId,
        players,
        state: room.state,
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
