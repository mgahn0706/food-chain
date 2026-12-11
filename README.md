# Food Chain

Run `npm install` and `npm run dev` to start the game and its WebSocket room server on the same port. Open the Vite URL, create a room, and share the room code or invite link. To play from other devices on the same network, start Vite with `npm run dev -- --host` and open its network URL.

Run `npm run build` to build the frontend. `npm run preview` serves that build and the room server for local testing.

## Deploy to Vercel

1. Connect an Upstash Redis database to the `food-chain` project from the [Vercel Marketplace](https://vercel.com/marketplace/upstash/upstash-kv). The integration adds the server-side `REDIS_URL` environment variable.
2. Deploy the updated repository as a Vite project. The frontend and the WebSocket function at `/api/multiplayer` use the same public URL. Remove any `VITE_ROOM_SERVER_URL` override from this project's environment if you previously pointed it at a separate service.

Redis shares room state across Vercel Function instances and retains it for one hour after activity stops. If a Function reaches its duration limit, the client reconnects and reloads the room. The app is designed for trusted groups and shares player state with room members.

## Local development

Vite handles `/api/multiplayer` locally using in-memory rooms. Local game state clears when the process restarts. To return after closing the browser, use **이전 방 이어하기** on the home screen in the same browser profile.

For deployments that already run a standalone room server, `npm run rooms` starts it on port `3001` by default. Point `VITE_ROOM_SERVER_URL` to its full public WebSocket endpoint and set `ROOM_ALLOWED_ORIGINS` on that server to the allowed frontend origins, separated by commas.
