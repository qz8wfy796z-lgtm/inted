import "./globals.css";

export const metadata = {
  title: "VINTED OS",
  description: "La plateforme IA pour automatiser, analyser et piloter un business Vinted."
};

export default function RootLayout({ children }) {
  return (
    <html lang="fr">
      <body>{children}</body>
    </html>
  );
}
