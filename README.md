# Mes heures

PWA personnelle (hors ligne) : heures de travail, route, heures sup, brut et net estimés (non-cadre, IDCC 1412).
Données uniquement sur le téléphone (IndexedDB). Aucun serveur, aucun compte.

- Tests : `node --test tests/*.test.js` (le test navigateur utilise Playwright).
- Après une modification, changer `CACHE` dans `sw.js` (v2, v3…) pour que le téléphone récupère la nouvelle version.
