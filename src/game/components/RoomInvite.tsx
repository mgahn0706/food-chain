import { useState } from "react";
import { getRoomCode } from "@/multiplayer/room";

export default function RoomInvite() {
  const [copied, setCopied] = useState(false);
  const [showInvite, setShowInvite] = useState(false);
  const roomCode = getRoomCode();
  const invite = new URL(window.location.href);
  invite.hash = `r=R${roomCode}`;

  async function copyInvite() {
    try {
      await navigator.clipboard.writeText(invite.href);
      setCopied(true);
    } catch {
      setShowInvite(true);
    }
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl border border-gray-200 bg-white px-4 py-3 text-sm text-gray-600">
      <div className="flex items-center gap-2">
        <span>방 코드</span>
        <strong className="font-mono tracking-widest text-gray-900">{roomCode}</strong>
      </div>
      <button
        type="button"
        onClick={() => void copyInvite()}
        className="rounded-full bg-blue-500 px-4 py-1.5 font-medium text-white hover:bg-blue-600"
      >
        {copied ? "초대 링크 복사됨" : "초대 링크 복사"}
      </button>
      {showInvite && (
        <input
          aria-label="초대 링크"
          className="w-full rounded border border-gray-300 px-2 py-1"
          readOnly
          value={invite.href}
          onFocus={(event) => event.currentTarget.select()}
        />
      )}
    </div>
  );
}
