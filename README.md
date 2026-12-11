# Food Chain

Run `npm install` and `npm run dev` to start the game and its WebSocket room server on the same port. Open the Vite URL, create a room, and share the room code or invite link. To play from other devices on the same network, start Vite with `npm run dev -- --host` and open its network URL.

Run `npm run build` to build the frontend. `npm run preview` serves that build and the room server for local testing.

For production, serve `dist/` over HTTPS and run `npm run rooms` on a long-running Node server. Route WebSocket upgrades for `/multiplayer` on the same public origin to that server, preserving the public Host header. The room server listens on port 3001 by default and accepts a `PORT` environment variable.

Rooms live in a single server process and expire after one hour without connected players. Restarting the server clears active rooms. The original host can reconnect from the same browser tab and keep the moderator role. Like the existing game, the app shares player state with room members and is designed for trusted groups.
