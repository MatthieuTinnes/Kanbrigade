# Kanbrigade

Kanban self-hosted qui confie chaque ticket à des agents de code (Claude Code, Codex) :
un agent **spec** rédige la spec, un agent **dev** l’implémente et ouvre la PR, un agent **review** la relit.

## Structure

```
apps/
  web/        Vue 3 + Vite + Pinia + Vue Router, PWA (design « Atelier », direction A)
  server/     Fastify : API REST/OpenAPI, WebSocket, SQLite (Drizzle), agents, serveur MCP
packages/
  shared/     Schémas zod partagés : projet, ticket, exécution, question, événements, réglages
```

## Démarrer

```sh
pnpm install
cp .env.example .env
pnpm dev            # web sur http://localhost:5173, API sur http://localhost:3000
```

- Documentation de l’API : http://localhost:3000/api/docs (OpenAPI généré depuis les schémas zod)
- Flux d’événements : WebSocket `/ws`

## Fonctionnement

1. **Projets** : un projet = un dépôt git, cloné dans `DATA_DIR/repos/<projet>`.
2. **Tickets** : un fichier markdown par ticket (`<id>-<slug>.md`, métadonnées en frontmatter),
   dans le volume de données ou dans le dossier `.kanban/` du dépôt (interface `TicketStore`).
3. **Lancement automatique** : un ticket qui entre en Spec, Dev ou Review lance l’agent de la
   colonne, avec l’agent par défaut du projet. Un agent dev qui réussit fait passer le ticket en
   Review, ce qui lance la review.
4. **Isolation** : un `git worktree` par ticket, sur la branche `ticket/<id>-<slug>`.
5. **Deux modes** :
   - _asynchrone_ : Claude Agent SDK (questions via `AskUserQuestion` / `canUseTool`) ou SDK Codex ;
   - _synchrone_ : le CLI `claude` ou `codex` dans une session tmux, diffusée vers xterm.js
     (on peut fermer l’onglet et se rattacher ; sur téléphone, journal en lecture seule).
6. **Serveur MCP de la plateforme** (`/mcp/<jeton par exécution>`) : `get_ticket`,
   `update_ticket`, `ask_user`, `set_pull_request`, `submit_review`. Les deux agents et les deux
   modes passent par lui : le ticket reste la seule source de vérité.
7. **File d’attente** : les exécutions `queued` dans SQLite, avec une limite d’agents en parallèle.
   Au redémarrage, une exécution en pause reprend sa session quand on répond à sa question.
8. **Suivi des forges** (Octokit, `@gitbeaker/rest`) : par interrogation régulière, pas de
   webhooks. Pour chaque ticket en Dev ou en Review, le serveur lit la PR/MR (retrouvée par sa
   branche si l’agent ne l’a pas transmise), l’état des jobs de CI et les artefacts. Le premier
   APK trouvé dans un artefact est extrait et servi par Kanbrigade sous un lien aléatoire
   (`/api/apks/<jeton>/<fichier>.apk`), affiché en QR code sur la fiche du ticket. Une PR
   fusionnée fait passer le ticket en Fait.
   - Jetons : réglages, sinon `GITHUB_TOKEN`/`GH_TOKEN` ou `gh auth token` ; `GITLAB_TOKEN` ou
     la configuration de `glab`. Il faut la lecture des PR, des checks et des artefacts.
   - GitLab auto-hébergé : renseigner l’instance dans les réglages si son nom ne contient pas
     « gitlab ».
   - QR code : renseigner l’adresse du serveur vue depuis le téléphone (Réglages › Appareils
     mobiles), sinon il pointe vers l’adresse du navigateur.
9. **Notifications** : via un serveur [Apprise API](https://github.com/caronc/apprise-api)
   (ntfy, Telegram, Gotify, e-mail…) pour les questions, PR créées ou fusionnées, CI en échec,
   APK prêts et reviews.

## Prérequis sur le serveur

Les agents utilisent les identifiants et outils de l’utilisateur qui fait tourner le serveur :

- `claude` connecté (ou `ANTHROPIC_API_KEY`), `codex login` pour Codex ;
- une identité git (`git config --global user.name/user.email`) et les clés SSH des dépôts ;
- `gh auth login` (ou `glab`) pour que l’agent dev ouvre les PR ;
- `tmux` pour le mode synchrone.

En Docker, `HOME` pointe vers `/data/home` : tout cela vit dans le volume. Par exemple :
`docker compose exec kanbrigade claude` puis `/login`, et `docker compose exec kanbrigade gh auth login`.

## Scripts

| Commande                                       | Rôle                                                               |
| ---------------------------------------------- | ------------------------------------------------------------------ |
| `pnpm dev`                                     | front et back en mode watch                                        |
| `pnpm build`                                   | build de tous les paquets                                          |
| `pnpm typecheck`                               | vérification TypeScript (dont `vue-tsc`)                           |
| `pnpm test`                                    | tests Vitest (dont un test d’intégration du cycle d’une exécution) |
| `pnpm lint` / `pnpm format`                    | ESLint / Prettier                                                  |
| `pnpm --filter @kanbrigade/server db:generate` | migration Drizzle après modification de `src/db/schema.ts`         |

## Données

Tout vit dans `DATA_DIR` (`./data` en dev, volume `/data` en Docker) : `kanbrigade.db` (SQLite),
`projects/<projet>/tickets/`, `repos/<projet>/`, `worktrees/<projet>/ticket-<id>-<slug>/`,
`apks/<projet>/` (dernier APK de chaque ticket).

## Docker

```sh
docker compose up -d --build
```

Une seule image : Fastify sert le build Vue ; les migrations sont appliquées au démarrage.

## Pas encore fait

- Fusion de la PR depuis Kanbrigade (« Valider et fusionner ») : on fusionne sur la forge.
- Authentification (mot de passe ou reverse proxy), appairage mobile par QR et jetons.
  **D’ici là, n’exposez Kanbrigade que derrière un reverse proxy authentifié ou sur le réseau local** :
  l’interface permet de lancer des agents qui exécutent du code.
- Isolation par conteneur (dockerode + proxy de socket).
- Commit automatique des tickets rangés dans `.kanban/`.
- Web Push dans le navigateur (Apprise couvre le téléphone).
