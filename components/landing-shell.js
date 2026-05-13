"use client";

import { useState, useTransition } from "react";
import {
  Check,
  MapPinned,
  Rocket,
  Sparkles,
  Mail
} from "lucide-react";

const FEATURE_CARDS = [
  {
    icon: Rocket,
    title: "Reposte Intelligent",
    description: "Gagnez des heures chaque jour avec le reposte de masse indetectable."
  },
  {
    icon: Sparkles,
    title: "Analyse Claude 3.5",
    description: "L'IA de pointe qui calcule le prix exact pour vendre en moins de 24h."
  },
  {
    icon: MapPinned,
    title: "Logistique Interactive",
    description: "Gerez vos depots et trajets comme un pro."
  }
];

const BASIC_FEATURES = [
  "Dashboard Vinted complet",
  "Inventaire, ventes et achats isoles",
  "Repost de masse intelligent",
  "Analyse IA et automatisations essentielles"
];

export default function LandingShell() {
  const [email, setEmail] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, startTransition] = useTransition();

  function handleLogin(event) {
    event.preventDefault();
    startTransition(async () => {
      try {
        const response = await fetch("/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email })
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || !payload?.ok) {
          throw new Error(payload?.error || "Connexion impossible.");
        }

        setNotice("Connexion en cours...");
        window.location.href = "/";
      } catch (error) {
        setNotice(error?.message || "Connexion impossible.");
      }
    });
  }

  return (
    <main className="landing-shell fade-in-screen">
      <section className="landing-hero">
        <div className="landing-copy">
          <h1>VINTED OS : L'ecosysteme ultime pour le Resell</h1>
          <p>
            Automatisez, analysez et dominez le marche avec l'IA la plus puissante du secteur.
          </p>
        </div>

        <form className="landing-login-card" onSubmit={handleLogin}>
          <div className="landing-login-head">
            <strong>Connexion rapide</strong>
            <span>Accede a ton espace prive en quelques secondes.</span>
          </div>

          <label className="landing-login-field">
            <span>Adresse mail</span>
            <div className="landing-login-input">
              <Mail size={16} />
              <input
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="toi@exemple.com"
                required
              />
            </div>
          </label>

          <button className="landing-login-button" type="submit" disabled={pending}>
            {pending ? "Connexion..." : "Entrer dans Vinted OS"}
          </button>

          <p className="landing-login-note">Fonctionnalites standards activees des la connexion.</p>
          {notice ? <div className="landing-login-notice">{notice}</div> : null}
        </form>
      </section>

      <section className="landing-features-grid">
        {FEATURE_CARDS.map((feature) => {
          const Icon = feature.icon;
          return (
            <article key={feature.title} className="landing-feature-card">
              <div className="landing-feature-icon">
                <Icon size={18} />
              </div>
              <strong>{feature.title}</strong>
              <p>{feature.description}</p>
            </article>
          );
        })}
      </section>

      <section className="landing-pricing-panel">
        <div className="landing-pricing-copy">
          <h2>BASIC</h2>
          <p>20€ / mois</p>
        </div>
        <div className="landing-pricing-list">
          {BASIC_FEATURES.map((feature) => (
            <div key={feature} className="landing-pricing-item">
              <span className="landing-pricing-check">
                <Check size={14} />
              </span>
              <span>{feature}</span>
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}
