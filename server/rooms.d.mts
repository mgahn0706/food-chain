import type { Server } from "node:http";
import type { Http2SecureServer } from "node:http2";
import type { Server as HttpsServer } from "node:https";

type RoomStore = {
  read(code: string): Promise<string | null>;
  write(code: string, previous: string | null, value: string): Promise<boolean>;
  sweep?(): void;
};

export function attachRooms(
  server: Server | HttpsServer | Http2SecureServer,
  allowedOrigins?: string[],
  store?: RoomStore,
  distributed?: boolean
): void;
