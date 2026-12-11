import type { ReactNode } from "react";

export default function CaptainControls({ children }: { children: ReactNode }) {
  return (
    <footer
      aria-label="방장 조작"
      className="mt-6 flex w-full flex-col items-center gap-3 border-t border-gray-200 pb-5 pt-4"
    >
      {children}
    </footer>
  );
}
