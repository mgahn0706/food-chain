const roomTtlSeconds = 3600;

export function memoryRoomStore() {
  const rooms = new Map();
  function read(code) {
    const entry = rooms.get(code);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      rooms.delete(code);
      return null;
    }
    return entry.value;
  }

  return {
    async read(code) {
      return read(code);
    },
    async write(code, previous, value) {
      if (read(code) !== previous) return false;
      rooms.set(code, { value, expiresAt: Date.now() + roomTtlSeconds * 1000 });
      return true;
    },
    sweep() {
      const now = Date.now();
      for (const [code, entry] of rooms) {
        if (entry.expiresAt <= now) rooms.delete(code);
      }
    },
  };
}

export function redisRoomStore(redis) {
  const key = (code) => `food-chain:rooms:v1:${code}`;
  return {
    read: (code) => redis.get(key(code)),
    async write(code, previous, value) {
      const written = await redis.eval(
        `local current = redis.call('GET', KEYS[1]) or ''
         if current ~= ARGV[1] then return 0 end
         redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[3])
         return 1`,
        1, key(code), previous ?? "", value, roomTtlSeconds
      );
      return written === 1;
    },
  };
}

export async function updateRoom(store, code, change) {
  for (let attempt = 0; attempt < 12; attempt++) {
    const previous = await store.read(code);
    if (previous === null) return null;
    const room = JSON.parse(previous);
    const result = change(room);
    if (result !== true) return { room, result };
    room.revision += 1;
    if (await store.write(code, previous, JSON.stringify(room))) return { room, result };
  }
  throw new Error("Concurrent room updates exceeded retry limit");
}
