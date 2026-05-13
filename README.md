# Vinted Resale Ops

Dashboard Next.js full-stack pour piloter un business de revente Vinted.

## Lancer le projet

```bash
npm.cmd install
npm.cmd run dev
```

## Notes

- Les donnees sont stockees localement dans `data/db.json`
- Les jetons Vinted peuvent etre renseignes directement depuis le dashboard
- L'integration Vinted repose sur une API non officielle qui demande `access_token`, `refresh_token` et `x-csrf-token`
- Les endpoints sont dans `app/api/*`
