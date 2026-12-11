import type { Server } from "node:http";
import type { Http2SecureServer } from "node:http2";
import type { Server as HttpsServer } from "node:https";

export function attachRooms(server: Server | HttpsServer | Http2SecureServer): void;
