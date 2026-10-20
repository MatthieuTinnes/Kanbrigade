# Kanbrigade

Kanban self-hosted qui pilote des agents de code (Claude Code, Codex) ticket par ticket.

## Structure

```
apps/
  web/        Vue 3 + Vite + Pinia + Vue Router (SPA)
  server/     Node + Fastify : API REST/OpenAPI, WebSocket, SQLite (Drizzle), tickets markdown
packages/
  shared/     Schémas zod partagés : ticket, colonne, exécution d'agent, événements
```

## Démarrer

```sh
pnpm install
cp .env.example .env
pnpm dev            # web sur http://localhost:5173, API sur http://localhost:3000
```

- Documentation de l'API : http://localhost:3000/api/docs
- WebSocket du flux d'événements : `/ws`

## Scripts

| Commande                                       | Rôle                                                                  |
| ---------------------------------------------- | --------------------------------------------------------------------- |
| `pnpm dev`                                     | front et back en mode watch                                           |
| `pnpm build`                                   | build de tous les paquets                                             |
| `pnpm typecheck`                               | vérification TypeScript (dont `vue-tsc`)                              |
| `pnpm test`                                    | tests Vitest                                                          |
| `pnpm lint` / `pnpm format`                    | ESLint / Prettier                                                     |
| `pnpm --filter @kanbrigade/server db:generate` | génère une migration Drizzle après modification de `src/db/schema.ts` |

## Données

Tout vit dans `DATA_DIR` (`./data` en dev, volume `/data` en Docker) :

- `kanbrigade.db` : SQLite (projets, exécutions, jobs, réglages, index des tickets)
- `tickets/<id>-<slug>.md` : un fichier markdown par ticket, métadonnées en frontmatter YAML

## Docker

```sh
docker compose up -d --build
```

Une seule image : Fastify sert le build Vue. Les migrations sont appliquées au démarrage.
