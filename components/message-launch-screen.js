"use client";

import { useEffect, useMemo } from "react";

export default function MessageLaunchScreen({ target, message }) {
  const safeTarget = useMemo(() => sanitizeTarget(target), [target]);

  useEffect(() => {
    let cancelled = false;

    async function launch() {
      try {
        await copyToClipboard(message);
      } catch {
        // Keep redirect even when clipboard is unavailable.
      }

      if (!cancelled) {
        window.location.replace(safeTarget);
      }
    }

    launch();
    return () => {
      cancelled = true;
    };
  }, [message, safeTarget]);

  return (
    <main className="message-launch-screen">
      <div className="message-launch-card">
        <span>Message rapide</span>
        <strong>Ouverture de la conversation Vinted…</strong>
        <p>Le message est copie dans votre presse-papiers avant redirection.</p>
      </div>
    </main>
  );
}

function sanitizeTarget(value) {
  try {
    const url = new URL(value);
    return url.origin === "https://www.vinted.fr" ? url.toString() : "https://www.vinted.fr/member/orders";
  } catch {
    return "https://www.vinted.fr/member/orders";
  }
}

async function copyToClipboard(text) {
  if (!text) return;

  if (navigator?.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }

  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  textarea.style.pointerEvents = "none";
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();
  const successful = document.execCommand("copy");
  document.body.removeChild(textarea);

  if (!successful) {
    throw new Error("copy_failed");
  }
}
