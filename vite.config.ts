import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "path";
import { attachRooms } from "./server/rooms.mjs";

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    {
      name: "food-chain-rooms",
      configureServer({ httpServer }) {
        if (httpServer) attachRooms(httpServer);
      },
      configurePreviewServer({ httpServer }) {
        attachRooms(httpServer);
      },
    },
  ],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
});
