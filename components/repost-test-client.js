"use client";

import { useEffect, useState } from "react";

export default function RepostTestClient({ itemId }) {
  const [status, setStatus] = useState(itemId ? "booting" : "error");
  const [message, setMessage] = useState(
    itemId ? `Initialisation du test de repost pour l'article ${itemId}...` : "Aucun itemId n'a ete fourni."
  );

  useEffect(() => {
    if (!itemId) {
      persistLog({
        itemId,
        status: "error",
        message: "Aucun itemId n'a ete fourni."
      });
      return;
    }

    function handleMessage(event) {
      if (event.origin !== window.location.origin || event.source !== window) {
        return;
      }

      const payload = event.data;
      if (!payload || payload.source !== "vinted-repost-extension") {
        return;
      }

      if (payload.type === "bridge-ready") {
        setStatus("bridge-ready");
        setMessage("Extension detectee. Demarrage du repost...");
        window.postMessage(
          {
            source: "vinted-dashboard-page",
            type: "start-repost",
            itemId
          },
          window.location.origin
        );
        persistLog({
          itemId,
          status: "bridge-ready",
          message: "Extension detectee. Demarrage du repost..."
        });
        return;
      }

      if (payload.type === "repost-status") {
        setStatus(payload.status || "unknown");
        setMessage(payload.message || "Reponse recue.");
        persistLog({
          itemId,
          status: payload.status || "unknown",
          message: payload.message || "Reponse recue.",
          payload
        });
      }
    }

    window.addEventListener("message", handleMessage);

    const bootTimer = window.setTimeout(() => {
      if (document.documentElement.dataset.vintedRepostBridge === "ready") {
        window.postMessage(
          {
            source: "vinted-dashboard-page",
            type: "start-repost",
            itemId
          },
          window.location.origin
        );
        setStatus("bridge-ready");
        setMessage("Extension detectee. Demarrage du repost...");
        persistLog({
          itemId,
          status: "bridge-ready",
          message: "Extension detectee. Demarrage du repost..."
        });
      } else {
        setStatus("launching");
        setMessage("Bridge local non detecte. Redirection vers le lancement direct Vinted...");
        persistLog({
          itemId,
          status: "launching",
          message: "Bridge local non detecte. Redirection vers le lancement direct Vinted..."
        });
        window.location.href = `/api/inventory/${encodeURIComponent(itemId)}/repost-launch`;
      }
    }, 900);

    return () => {
      window.removeEventListener("message", handleMessage);
      window.clearTimeout(bootTimer);
    };
  }, [itemId]);

  return (
    <main
      style={{
        minHeight: "100vh",
        background: "#000",
        color: "#fff",
        fontFamily: "Inter, Roboto, sans-serif",
        display: "grid",
        placeItems: "center",
        padding: "32px"
      }}
    >
      <section
        style={{
          width: "min(640px, 100%)",
          border: "1px solid rgba(0, 123, 255, 0.35)",
          borderRadius: "16px",
          background: "rgba(8, 10, 18, 0.96)",
          padding: "28px",
          boxShadow: "0 18px 54px rgba(0, 20, 45, 0.48)"
        }}
      >
        <p style={{ color: "#007BFF", fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase" }}>
          Test Repost
        </p>
        <h1 style={{ margin: "10px 0 18px", fontSize: "2rem" }}>Repost automatique Vinted</h1>
        <p style={{ margin: 0, color: "#dbe8ff" }}>Article: {itemId || "non fourni"}</p>
        <p style={{ margin: "14px 0 0", color: "#8eb8ff" }}>Statut: {status}</p>
        <p style={{ margin: "14px 0 0", lineHeight: 1.6 }}>{message}</p>
      </section>
    </main>
  );
}

async function persistLog(payload) {
  try {
    await fetch("/api/repost-log", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify(payload)
    });
  } catch {
    // Ignore log persistence failures during the browser test.
  }
}
