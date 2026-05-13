"use client";

import { BellRing, SearchCheck, Sparkles, TrendingUp } from "lucide-react";
import AppSidebar from "@/components/app-sidebar";

export default function CoachShell({ coach, syncReady = false, currentUser = null }) {
  const tips = Array.isArray(coach?.tips) ? coach.tips : [];
  const sourcing = Array.isArray(coach?.sourcing) ? coach.sourcing : [];
  const algorithm = Array.isArray(coach?.algorithm) ? coach.algorithm : [];
  const psychology = Array.isArray(coach?.psychology) ? coach.psychology : [];
  const weekly = coach?.weekly || null;

  return (
    <main className="dashboard-app fade-in-screen">
      <AppSidebar active="coach" syncReady={syncReady} currentUser={currentUser} isAdmin={Boolean(currentUser?.isAdmin)} />

      <section className="workspace-shell coach-workspace">
        <header className="analysis-header">
          <div className="analysis-title-block">
            <span className="analysis-title-icon">✨</span>
            <div>
              <h1>COACH IA STRATEGIQUE</h1>
              <p>Un espace separe pour piloter tes achats, la visibilite de tes annonces et tes negociations Vinted.</p>
            </div>
          </div>
        </header>

        <section className="feature-panel coach-panel">
          <div className="section-head coach-head">
            <div>
              <p className="eyebrow">Conseils du jour</p>
              <h2>Priorites d'action immediates</h2>
            </div>
            <div className="coach-badges">
              <span className="coach-badge">📊 Analyse de marge</span>
              <span className="coach-badge">⚡ Optimisation algorithme</span>
              <span className="coach-badge">🤝 Strategie negociation</span>
            </div>
          </div>

          <div className="coach-grid">
            {tips.map((tip) => (
              <article key={tip.id} className={`coach-card ${tip.category}`}>
                <div className="coach-card-top">
                  <div className="coach-card-icon">
                    <CoachIcon category={tip.category} />
                  </div>
                  <span className="coach-card-badge">{tip.badge}</span>
                </div>
                <strong>{tip.title}</strong>
                <p>{tip.message}</p>
                <em>{tip.metric}</em>
              </article>
            ))}
          </div>

          {weekly ? (
            <div className="coach-weekly-report">
              <div className="coach-weekly-top">
                <span>✨ Rapport hebdomadaire</span>
                <Sparkles size={16} />
              </div>
              <strong>{weekly.headline}</strong>
              <p>{weekly.strength}</p>
              <p>{weekly.weakness}</p>
              <p>{weekly.action}</p>
            </div>
          ) : null}
        </section>

        <section className="coach-modules-grid">
          <CoachModule
            title="Analyseur de Sourcing"
            icon={<SearchCheck size={18} />}
            kicker="Coach achat"
            items={sourcing}
          />
          <CoachModule
            title="Coach de Vente Algorithmique"
            icon={<TrendingUp size={18} />}
            kicker="Visibilite & timing"
            items={algorithm}
          />
          <CoachModule
            title="Psychologue de l'Acheteur"
            icon={<BellRing size={18} />}
            kicker="Negociation & fiabilite"
            items={psychology}
          />
        </section>
      </section>
    </main>
  );
}

function CoachModule({ title, kicker, icon, items }) {
  return (
    <article className="feature-panel coach-module-panel">
      <div className="section-head">
        <div>
          <p className="eyebrow">{kicker}</p>
          <h2>{title}</h2>
        </div>
        <div className="coach-card-icon">{icon}</div>
      </div>

      <div className="coach-module-list">
        {items.length ? (
          items.map((item) => (
            <article key={item.id} className={`coach-card coach-module-card ${item.category}`}>
              <div className="coach-card-top">
                <span className="coach-card-badge">{item.badge}</span>
                <em>{item.metric}</em>
              </div>
              <strong>{item.title}</strong>
              <p>{item.message}</p>
            </article>
          ))
        ) : (
          <div className="analysis-empty-card">Pas assez de signaux pour sortir un conseil exploitable sur ce module.</div>
        )}
      </div>
    </article>
  );
}

function CoachIcon({ category }) {
  if (category === "margin") {
    return <TrendingUp size={16} />;
  }

  if (category === "negotiation") {
    return <BellRing size={16} />;
  }

  return <Sparkles size={16} />;
}
