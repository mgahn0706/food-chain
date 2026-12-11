import { useEffect, useState } from "react";
import { usePhaseStartedAt } from "@/multiplayer/room";

export default function usePhaseElapsed() {
  const startedAt = usePhaseStartedAt();
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, []);

  return startedAt ? Math.max(0, Math.floor((now - startedAt) / 1000)) : 0;
}
