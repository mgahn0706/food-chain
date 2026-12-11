import { createServer } from "node:http";
import Redis from "ioredis";
import { redisRoomStore } from "../server/room-store.mjs";
import { attachRooms } from "../server/rooms.mjs";

const redisUrl = process.env.REDIS_URL;
const server = createServer((_request, response) => {
  response.writeHead(redisUrl ? 426 : 503).end();
});

if (redisUrl) {
  const redis = new Redis(redisUrl, {
    lazyConnect: true,
    connectTimeout: 3000,
    commandTimeout: 4000,
    maxRetriesPerRequest: 1,
  });
  attachRooms(server, [], redisRoomStore(redis), true);
  server.once("close", () => redis.disconnect());
} else {
  server.on("upgrade", (_request, socket) => {
    socket.end("HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n");
  });
}

export default server;
