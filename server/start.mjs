import { createServer } from "node:http";
import { attachRooms } from "./rooms.mjs";

const server = createServer((request, response) => {
  response.writeHead(request.url === "/health" ? 200 : 404).end();
});
const allowedOrigins = (process.env.ROOM_ALLOWED_ORIGINS ?? "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);
attachRooms(server, allowedOrigins);
server.listen(Number(process.env.PORT || 3001), () => {
  console.log("Room server listening on port", server.address().port);
});
