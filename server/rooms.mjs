import { randomBytes, randomUUID } from "node:crypto";
import { WebSocket, WebSocketServer } from "ws";

const roomLifetime = 60 * 60 * 1000;
const playerKeys = new Set([
  "name", "ready", "checkedRole", "camouflagedTo", "predictedWinner", "biomeHistory",
]);
const attackKeys = new Set(["status", "hasEaten", "protectedRound"]);
const roomKeys = new Set(["phase", "round", "animalConfig", "savedPlayers", "attackLogs"]);

export function attachRooms(server) {
  const rooms = new Map();
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 });

  function send(socket, message) {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  }

  function publish(room) {
    const connected = [...room.players.values()].filter((player) => player.socket);
    const players = connected.map(({ id, name, state }) => ({ id, name, state }));
    for (const player of connected) {
      send(player.socket, {
        type: "snapshot",
        ack: player.ack,
        hostId: room.hostId,
        players,
        state: room.state,
      });
    }
  }

  function upgrade(request, socket, head) {
    if (request.url?.split("?")[0] !== "/multiplayer") return;
    const origin = request.headers.origin;
    if (origin && origin !== `http://${request.headers.host}` && origin !== `https://${request.headers.host}`) {
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      return;
    }
    sockets.handleUpgrade(request, socket, head, (client) => sockets.emit("connection", client));
  }

  server.on("upgrade", upgrade);
  const heartbeat = setInterval(() => {
    for (const socket of sockets.clients) {
      if (socket.alive === false) {
        socket.terminate();
        continue;
      }
      socket.alive = false;
      socket.ping();
    }
    for (const [code, room] of rooms) {
      if (room.emptySince && Date.now() - room.emptySince >= roomLifetime) rooms.delete(code);
    }
  }, 15_000);
  heartbeat.unref();
  server.once("close", () => {
    clearInterval(heartbeat);
    for (const socket of sockets.clients) socket.terminate();
    sockets.close();
  });

  sockets.on("connection", (socket) => {
    let room;
    let player;
    socket.on("error", () => socket.terminate());
    socket.on("pong", () => { socket.alive = true; });
    socket.on("message", (data) => {
      let message;
      try {
        message = JSON.parse(data.toString());
      } catch {
        socket.close(1007);
        return;
      }
      if (!message || typeof message !== "object") return;

      if (!player && message.type === "join") {
        const code = typeof message.code === "string" ? message.code.toUpperCase() : "";
        if (code) room = rooms.get(code);
        if (code && !room) {
          send(socket, { type: "error", message: "방을 찾을 수 없습니다. 방 코드를 확인하세요." });
          socket.close();
          return;
        }

        if (!room) {
          let newCode;
          do {
            newCode = randomBytes(4).toString("hex").toUpperCase();
          } while (rooms.has(newCode));
          room = { code: newCode, hostId: null, state: {}, players: new Map(), nextName: 1 };
          rooms.set(newCode, room);
        }

        player = room.players.get(message.token);
        if (!player) {
          if (room.players.size >= 64) {
            const inactive = [...room.players.values()].find(
              (entry) => !entry.socket && !entry.state.role && entry.id !== room.hostId
            );
            if (inactive) room.players.delete(inactive.token);
          }
          if (room.players.size >= 64) {
            send(socket, { type: "error", message: "방에 참가할 수 있는 인원을 초과했습니다." });
            socket.close();
            return;
          }
          const token = randomUUID();
          player = {
            id: randomUUID(),
            token,
            name: `Player ${room.nextName++}`,
            state: {},
          };
          room.players.set(token, player);
        }
        const previousSocket = player.socket;
        player.socket = socket;
        player.ack = 0;
        room.emptySince = null;
        room.hostId ??= player.id;
        previousSocket?.close(4001);
        send(socket, { type: "joined", code: room.code, id: player.id, token: player.token });
        publish(room);
        return;
      }

      if (!player || player.socket !== socket) return;
      if (message.type === "update" && Number.isSafeInteger(message.seq) &&
          message.seq > player.ack && Array.isArray(message.changes)) {
        const isHost = room.hostId === player.id;
        const canAttack = room.state.phase === "ATTACK" && player.state.role && player.state.status === "ALIVE";
        for (const change of message.changes) {
          if (!change || typeof change.key !== "string" || !Object.hasOwn(change, "value")) continue;
          const { playerId, key, value } = change;
          if (playerId === undefined) {
            if (key === "attackLogs" && change.append && (isHost || canAttack)) {
              (room.state.attackLogs ??= []).push(value);
            } else if (isHost && roomKeys.has(key)) {
              room.state[key] = value;
              if (key === "phase" && value === "SETTING") {
                room.state.savedPlayers = [];
                for (const [token, entry] of room.players) {
                  if (!entry.socket && entry.id !== room.hostId) room.players.delete(token);
                }
              }
            }
            continue;
          }
          const ownState = playerId === player.id && playerKeys.has(key);
          if (!isHost && !ownState && !(canAttack && attackKeys.has(key))) continue;
          if (!/^[a-zA-Z][a-zA-Z0-9]*$/.test(key) || Object.hasOwn(Object.prototype, key)) continue;
          const target = [...room.players.values()].find((entry) => entry.id === playerId);
          if (target) target.state[key] = value;
        }
        player.ack = message.seq;
        publish(room);
      }

      if (message.type === "rejoin") {
        const saved = (Array.isArray(room.state.savedPlayers) ? room.state.savedPlayers : [])
          .find((entry) => entry?.originalId === message.originalId);
        const former = [...room.players.values()].find((entry) => entry.id === saved?.currentId);
        if (room.state.phase !== "SETTING" && !player.state.role && saved && former && !former.socket) {
          player.state = { ...saved.state, ...former.state };
          saved.currentId = player.id;
          room.players.delete(former.token);
        } else {
          send(socket, { type: "notice", message: "해당 플레이어로 다시 참가할 수 없습니다." });
        }
        publish(room);
      }
    });

    socket.on("close", () => {
      if (!player || player.socket !== socket) return;
      player.socket = null;
      if (![...room.players.values()].some((entry) => entry.socket)) room.emptySince = Date.now();
      publish(room);
    });
  });
}
