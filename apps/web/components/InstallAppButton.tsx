"use client";

import { useEffect, useState } from "react";

interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

declare global {
  interface WindowEventMap {
    beforeinstallprompt: InstallPromptEvent;
  }
}

export function InstallAppButton() {
  const [prompt, setPrompt] = useState<InstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(false);

  useEffect(() => {
    const onPrompt = (event: InstallPromptEvent) => {
      event.preventDefault();
      setPrompt(event);
    };
    const onInstalled = () => {
      setInstalled(true);
      setPrompt(null);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  if (installed) {
    return (
      <p className="text-xs font-medium text-emerald-200" role="status">
        App installed
      </p>
    );
  }
  if (prompt === null) {
    return null;
  }

  return (
    <button
      type="button"
      className="min-h-10 rounded-xl border border-cyan-200/30 px-3 text-sm font-semibold text-cyan-100 hover:bg-cyan-200/10 focus-visible:outline-2 focus-visible:outline-cyan-200"
      onClick={() => {
        void prompt.prompt().then(() => setPrompt(null));
      }}
    >
      Install app
    </button>
  );
}
