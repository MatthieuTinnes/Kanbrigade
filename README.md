# Kanbrigade

Kanban self-hosted qui confie chaque ticket à des agents de code (Claude Code, Codex, OpenCode,
GitHub Copilot) :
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
   Il se crée depuis Projets › Nouveau projet (dépôt, tickets, agents, options : seul le dépôt
   est requis) et se règle dans ses Paramètres, sous le projet dans le menu latéral. Le menu
   range ses entrées par portée (projet courant, tous les projets, application) et se replie en
   icônes avec la touche `[`.
2. **Tickets** : un fichier markdown par ticket (`<id>-<slug>.md`, métadonnées en frontmatter),
   dans le volume de données ou dans le dossier `.kanban/` du dépôt (interface `TicketStore`).
   - _Création_ : le bouton « Nouveau ticket » du tableau ouvre une petite modale (titre,
     description, colonne) pour les créations rapides. Son bouton « Ouvrir en plein écran » passe,
     sans perdre la saisie, à la page « Nouveau ticket » (`/p/<projet>/tickets/new`, colonne
     présélectionnée avec `?status=<colonne>`), mise en page comme la fiche du ticket : éditeur
     markdown complet et pièces jointes dès la création. Ces fichiers restent dans le navigateur
     (aperçu local) jusqu’à « Créer le ticket » : le ticket est alors créé en Backlog, ses fichiers
     envoyés et les liens de la description pointés vers eux, puis il rejoint la colonne choisie.
     L’agent d’une colonne à lancement automatique voit donc les pièces jointes dès le départ.
   - _Renommage_ : le crayon à côté du titre, sur la fiche du ticket, le rend modifiable (Entrée
     enregistre, Échap annule). Le slug suit le titre tant que le ticket n’a pas de branche ; dès
     qu’un agent ou un aperçu a créé sa branche et son worktree, il est figé : seul le titre change.
   - _Pièces jointes_ : la section « Pièces jointes » de la fiche du ticket ajoute des fichiers
     (bouton ou glisser-déposer), les affiche (vignette pour les images) et les supprime. Coller ou
     déposer une image dans l’éditeur de la description l’ajoute aussi et insère son lien au
     curseur (une image collée sans nom devient `collage-<horodatage>.png`). Sont acceptés les
     images png, jpg, gif et webp (pas de SVG) et les fichiers texte (txt, md, json, yaml, log, csv,
     xml, html, css, sql, sources de code courantes…), 10 Mo maximum par fichier ; le type se lit à
     l’extension. Les fichiers vivent à côté des tickets, dans `attachments/<id>/` (indexé par
     l’id : renommer le ticket ne déplace rien, le supprimer les efface), avec des noms assainis
     et un suffixe en cas de doublon (`capture-1.png`). Ils ne figurent pas dans le frontmatter.
     Les agents en voient la liste et le chemin absolu dans `get_ticket`, et en lisent le contenu
     avec `get_attachment` (image ou texte).
   - _Diff_ : l’onglet Diff de la fiche montre les changements de la branche du ticket par rapport
     à la branche principale (modifications non commitées du worktree comprises), avec le total
     `+N −M` dans l’onglet et l’en-tête. Le sommaire des fichiers mène à leur bloc ; chaque fichier
     a un en-tête collant (chemin, statut, `+x −y`) et se replie. Lignes colorées et numérotées,
     vue unifiée ou côte à côte (grand écran) ; fichiers binaires et de plus de 1000 lignes
     repliés par défaut.
3. **Lancement automatique** : un ticket qui entre en Spec, Dev ou Review lance l’agent de la
   colonne, avec l’agent par défaut du projet. Un agent dev qui réussit fait passer le ticket en
   Review, ce qui lance la review. Le lancement automatique de la review se désactive dans les
   réglages (Harnais) ou par projet, qui peut aussi reprendre le réglage de l’application : le
   ticket attend alors en Review qu’on lance l’agent à la main.
   - _Cycle de vie_ : sur la fiche du ticket, une frise des étapes (Backlog, Spec, Prêt, Dev,
     Review, Fait) est le seul endroit où l’on change d’étape et lance les agents. Elle montre
     l’étape actuelle et l’état de son agent (en cours, question, terminé, échec). Un bouton
     propose l’étape suivante : « Valider la spec », « Lancer le dev », « Renvoyer au dev » (review
     bloquante ou CI en échec), « Valider »… ; pendant une exécution, « Voir l’exécution » (ou
     « Répondre ») et « Arrêter l’agent ». Cliquer une étape avec un agent ouvre le panneau de
     lancement (agent, modèle et mode repliés sur les réglages du projet, consigne, ou « Déplacer
     seulement ») ; cliquer l’étape actuelle relance son agent ; une étape sans agent déplace le
     ticket tout de suite, avec « Annuler ». Un agent qui tourne encore sur le ticket est arrêté
     avant (le panneau le signale). Depuis une spec terminée, cliquer Dev valide et lance le dev
     en un clic. Côté API, une seule route : `POST …/tickets/:id/transition`.
   - _Retouches_ : depuis l’onglet Review, « Ajouter aux instructions du dev » reprend une
     remarque de l’agent dans le panneau Dev ; « Renvoyer au dev » préremplit les remarques
     bloquantes ou les jobs de CI en échec. L’agent dev corrige sur la même branche et met à jour
     la PR existante.
   - Sur le tableau, le glisser-déposer garde son comportement : il déplace le ticket, et l’agent
     de la colonne ne démarre que si le projet a le lancement automatique.
4. **Isolation** : un `git worktree` par ticket, sur la branche `ticket/<id>-<slug>` (slug figé à
   la création de la branche, voir _Renommage_).
5. **Harnais installés à la demande** : l’image n’embarque aucun agent. Au premier lancement,
   l’onboarding fait choisir, installer et connecter un harnais ; d’autres s’ajoutent dans les
   réglages. Chaque harnais (paquets npm aux versions figées, voir
   `apps/server/src/harnesses/catalog.ts`) s’installe dans `DATA_DIR/harnesses/<id>/`, et sa
   connexion au fournisseur se fait dans un terminal de l’interface. De même pour `gh` et
   `glab` (dernière étape de l’onboarding, ou Réglages › Forges et CI) : binaires officiels aux
   versions et empreintes SHA-256 figées (`apps/server/src/forges/forge-clis.ts`), installés dans
   `DATA_DIR/tools/bin/` et ajoutés au PATH du serveur et des agents. Un `gh` ou `glab` déjà
   présent sur le serveur est utilisé tel quel.
6. **Outils des projets** : un projet peut activer [mise](https://mise.jdx.dev). Avant un agent
   dev ou review, Kanbrigade installe alors dans `DATA_DIR/tools/mise/` les versions de Node,
   Python, Java… que demande le dépôt (`.nvmrc`, `.python-version`, `.tool-versions`,
   `mise.toml`), et les shims de mise passent devant le PATH des agents de ce projet ; les harnais
   écrits en JavaScript gardent le node du serveur. La version de pnpm, yarn ou bun déclarée par
   le champ `packageManager` du `package.json` (que mise ne lit pas) lui est donnée par
   `MISE_<OUTIL>_VERSION`, pour l'installation, les agents et la prévisualisation, sauf si le
   dépôt la fixe déjà (`mise.toml`, `.tool-versions`). mise lui-même (binaire figé dans
   `apps/server/src/dev-tools/mise.ts`) s'installe dans `DATA_DIR/tools/bin/` au premier projet
   qui l'active, et se met à jour dans Réglages › Outils de développement.
   - _SDK Android_ (option du projet, serveur Linux x64) : command-line tools et JDK 17 Temurin,
     aux versions et empreintes figées dans `apps/server/src/dev-tools/android-sdk.ts`, installés
     dans `DATA_DIR/tools/android/`, licences acceptées. Les agents du projet reçoivent
     `ANDROID_HOME` et `JAVA_HOME`, et Gradle télécharge dans le SDK les plateformes et
     build-tools du projet. Pas d'émulateur : construction et tests unitaires seulement. Gradle
     demande de la mémoire : prévoir `MEMORY_LIMIT=6g` ou plus en déploiement.
   - _APK de l'agent dev_ : l'agent dev construit l'APK de debug avant de terminer. Quand il
     réussit (ou que sa session synchrone se ferme), Kanbrigade prend l'APK construit pendant
     l'exécution dans `build/outputs/apk/` du worktree (debug ou universel d'abord), le copie dans
     `DATA_DIR/apks/` et le sert sous un lien aléatoire, en QR code sur la fiche du ticket, comme
     ceux de la CI (le plus récent des deux l'emporte). Sans PR ni CI, donc. La fiche (avec la date
     de build) et la carte du ticket gardent le dernier APK quel que soit l'état du ticket, même
     terminé ou sa PR fusionnée.
7. **Commits et PR** (Réglages › Commits et PR, modifiables par projet) : auteur des commits des
   agents (`GIT_AUTHOR_*` et `GIT_COMMITTER_*` dans leur environnement ; vide : la configuration
   git du serveur), format des messages (Conventional Commits, gitmoji, les deux, ou celui du
   dépôt) et langue des commits, du titre et de la description des PR (anglais par défaut).
   L'agent dev reçoit le format et la langue dans son prompt système.
8. **Prompts des agents** (Réglages › Agents, modifiables par projet) : les consignes propres à
   chaque agent (spec, dev, review), c'est-à-dire son rôle et ses étapes. Un champ vide reprend le
   réglage de l'application, puis le prompt par défaut (affiché en grisé) ; « Rétablir le défaut »
   vide le champ. Kanbrigade ajoute toujours au prompt système les outils MCP du ticket, la manière
   de poser les questions selon le mode, la langue et, pour l'agent dev, les conventions de commit.
   Le prompt est lu au lancement : le modifier ne change pas les exécutions en cours.
9. **Deux modes** :
   - _asynchrone_ : le harnais piloté par l’[Agent Client Protocol](https://agentclientprotocol.com)
     (un processus ACP par exécution). Les permissions sont accordées selon le rôle (spec et
     review ne modifient pas le dépôt), les questions arrivent par `elicitation/create` (outil
     natif du harnais) ou par `ask_user`, dont la réponse est envoyée au tour suivant ;
   - _synchrone_ : le CLI du harnais dans une session tmux, diffusée vers xterm.js
     (on peut fermer l’onglet et se rattacher ; sur téléphone, journal en lecture seule).
     L’agent pose ses questions dans la conversation et l’utilisateur y répond dans le CLI.

   Au lancement depuis la frise du ticket, le panneau permet de changer l’agent, le mode, le
   modèle (liste du harnais, ou saisie libre s’il n’en fournit pas) et d’ajouter une consigne ;
   sans choix, le modèle est celui de l’étape du projet, puis celui de l’application, puis le
   défaut du harnais. Le panneau affiche ce modèle par défaut avant le lancement. Le modèle de chaque exécution est
   indiqué sur sa page et dans l’historique du ticket (« défaut du harnais » quand aucun n’a été
   choisi).

10. **Serveur MCP de la plateforme** (`/mcp/<jeton par exécution>`) : `get_ticket`,
    `get_attachment`, `update_ticket`, `ask_user` (asynchrone seulement), `set_pull_request`,
    `submit_review`. Tous
    les harnais et les deux modes passent par lui : le ticket reste la seule source de vérité.
    - _Serveurs MCP externes_ (Réglages › Serveurs MCP, activés par projet) : un catalogue de
      serveurs (Jira, Sentry, docs, bases de données, Playwright…) en `http`, `sse` ou `stdio`
      (une commande locale comme `npx …` ou `uvx …`, lancée avec les mêmes droits que le shell
      des agents), avec leurs en-têtes ou leurs variables d’environnement. Ces valeurs sont des
      secrets : l’API les renvoie masquées et le masque renvoyé les garde inchangées. Le nom d’un
      serveur (pas `kanbrigade…`, réservé) ne change plus une fois enregistré. Chaque projet
      choisit dans ses paramètres les rôles qui reçoivent chaque serveur (spec, dev, review,
      discussion ; aucun par défaut) ; un serveur retiré du catalogue disparaît des projets.
    - _Injection_ : en asynchrone, les serveurs s’ajoutent à `session/new` comme à
      `session/resume` / `session/load` (une exécution reprise après un redémarrage les
      retrouve) ; un transport que le harnais n’annonce pas (`mcpCapabilities`) est ignoré avec
      un message dans le fil, sans faire échouer l’exécution. En synchrone, chaque CLI les reçoit
      dans son format : `--mcp-config` (Claude), `-c mcp_servers.<nom>.*` (Codex, qui ne gère pas
      `sse`), `OPENCODE_CONFIG_CONTENT` (OpenCode), `--additional-mcp-config` (Copilot). L’agent
      de discussion reçoit un changement à sa prochaine session.
    - _Permissions_ : l’agent dev reçoit tous les outils. Les agents spec, review et de
      discussion n’appellent les outils d’un serveur externe (reconnus à leur nom,
      `mcp__<serveur>__<outil>` ou équivalent) que si ce serveur est marqué « de confiance pour
      les rôles en lecture seule » ; sinon l’appel est refusé et le fil l’indique.
11. **File d’attente** : les exécutions `queued` dans SQLite, avec une limite d’agents en parallèle.
    Au redémarrage, une exécution en pause reprend sa session quand on répond à sa question.
    L’onglet Exécutions et la page d’une exécution affichent son coût estimé et ses tokens
    (entrée ↓ / sortie ↑, détail du cache et de la réflexion en infobulle), cumulés sur tous ses
    tours, reprises comprises. Ils viennent du harnais en mode asynchrone (`usage` d’ACP) ; « — »
    en mode synchrone ou quand le harnais ne les fournit pas.
12. **Suivi des forges** (Octokit, `@gitbeaker/rest`) : par interrogation régulière, pas de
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
13. **Agent de discussion** : pour préparer les nouvelles fonctionnalités avec un agent, avant le
    tableau. Il s’ouvre dans un panneau à droite de n’importe quelle page (touche `c`, entrée
    Discussion du menu, bouton Discuter du tableau), en pleine page (`/p/<projet>/chat`, et sur
    téléphone par l’onglet Discuter), ou depuis la fiche d’un ticket (Discuter), qui joint alors le
    ticket au message.
    - _Ce qu’il peut faire_ : lire le code (sans rien modifier ni exécuter, comme l’agent spec) et
      tous les tickets du projet, créer des tickets et en réécrire le titre ou le corps.
      Il ne range un ticket qu’en Backlog ou en Prêt, où aucun agent ne démarre : c’est vous qui
      l’envoyez en Spec ou en Dev depuis le tableau.
    - _Code à jour_ : l’agent lit sa propre copie de la branche principale du dépôt distant
      (`worktrees/<projet>/.chat`, un worktree détaché sur `origin/<branche>`), remise à jour par un
      `git fetch` avant chacun de ses tours. Le fil indique le commit lu quand il change, et l’agent
      est prévenu que le code a bougé. Le clone lui-même n’est pas touché : sa branche extraite
      reste celle du clonage, et il porte les tickets rangés dans `.kanban/`.
    - _Écriture directe, avec Annuler_ : chaque création ou modification s’affiche dans le fil en
      carte (colonne, changements de la description), et le ticket concerné s’illumine sur le
      tableau. « Annuler » supprime le ticket créé ou remet le titre, le corps et la colonne
      d’avant ; c’est refusé si le ticket a changé depuis (annulez d’abord les changements plus
      récents). L’agent apprend les annulations avec votre message suivant.
    - _Conversations_ : une par sujet, gardées dans SQLite et listées dans l’en-tête du panneau
      (le titre est votre premier message). Une nouvelle discussion prend l’agent et le modèle de
      l’étape Spec du projet (ou un autre harnais installé, au choix). Le modèle se choisit sous
      la zone de saisie (liste du harnais, ou saisie libre s’il n’en fournit pas) et se change en
      cours de discussion : l’agent redémarre et reprend sa session avec le nouveau modèle. Le processus de l’agent
      reste ouvert entre deux messages et s’arrête après 15 minutes sans message ; le message
      suivant reprend sa session. Ses questions s’affichent dans le fil, avec leurs options.
    - _Citer un ticket ou un projet_ : dans la saisie, `#` propose les tickets du projet et `@`
      les autres projets (flèches et Entrée ou Tab pour choisir, Échap pour fermer). Les tickets
      cités sont joints au message. Un projet cité le reste pour toute la discussion : l’agent lit
      aussi son code (sa propre copie, `worktrees/<projet>/.chat`, mise à jour à chaque tour) et
      ses tickets, et peut y créer ou modifier des tickets (toujours en Backlog ou en Prêt, avec
      Annuler). L’en-tête du panneau liste les projets de la discussion, et les cartes de ticket
      indiquent leur projet quand ce n’est pas celui de la discussion. L’agent peut aussi lire un
      projet que vous n’avez pas cité (`project_code`) : il rejoint alors la discussion.
    - _Serveur MCP_ : `/mcp/chat/<jeton par conversation>`, avec `list_projects`, `project_code`,
      `list_tickets`, `get_ticket`, `get_attachment`, `create_ticket` et `update_ticket` (les
      outils de tickets prennent un paramètre `project` pour viser un autre projet).
14. **Prévisualisation** : le bouton « Prévisualiser » de la fiche d’un ticket lance son
    application sur le serveur, depuis son worktree, et l’affiche dans la page « Prévisualisation »
    (`/p/<projet>/tickets/<id>/preview`). Ni conteneur ni domaine : l’application écoute sur un port
    local du serveur, un Chromium headless l’ouvre, et la page en reçoit l’écran (images JPEG par
    WebSocket, `Page.startScreencast` du protocole DevTools) et lui renvoie souris, tactile et
    clavier.
    - _Types_ (Paramètres du projet › Prévisualisation) : détection automatique, site statique
      (servi par Kanbrigade), Node.js (installation et script `dev`, `start` ou `serve` avec le
      gestionnaire du lockfile), Python (virtualenv hors du worktree, puis Django, Flask ou FastAPI),
      PHP (`php -S`), ou commande libre. Dossier de l’application, commandes d’installation et de
      lancement et port se règlent par projet ; vide : la valeur du type. Le serveur reçoit un port
      libre dans `$PORT` ; s’il l’ignore (Vite), Kanbrigade prend la première adresse locale qu’il
      affiche. Avec mise, les versions d’outils du dépôt sont installées avant, dont celle du
      `packageManager` du `package.json` ; Python et PHP en ont besoin, l’image n’en contient pas.
      Un shim de mise sans version pour le dossier de l’application est ignoré : pnpm ou yarn
      passent alors par corepack, sinon par `npx`. Si le worktree existe déjà, un dossier
      d’application absent ou un type non reconnu est refusé tout de suite, avec son motif ;
      sinon l’erreur s’affiche dans l’état de la prévisualisation.
    - _Page_ : barre d’adresse, précédent, suivant, recharger ; mode Ordinateur ou Téléphone
      (émulation mobile : taille, user agent et événements tactiles ; toujours actif sur téléphone,
      avec un bouton Clavier) ; onglets Console (console et erreurs de la page) et Serveur (sortie
      des commandes). Une seule page affiche une prévisualisation : l’ouvrir ailleurs la reprend.
    - _Navigateur_ : `chrome-headless-shell` de Chrome for Testing (version et empreinte figées dans
      `apps/server/src/dev-tools/chromium.ts`), installé dans `DATA_DIR/tools/chromium/` à la
      première prévisualisation, ou un Chrome du serveur (`CHROME_PATH`, sinon `chromium` du PATH).
      Un seul processus, piloté par `--remote-debugging-pipe` (pas de port), avec un contexte par
      prévisualisation ; il s’arrête deux minutes après la dernière. Il ne joint ni le port de
      Kanbrigade ni les adresses privées (autres conteneurs) : pages et requêtes des scripts vers
      elles sont bloquées et signalées dans la console.
    - _Limites_ : trois prévisualisations à la fois (la plus ancienne s’arrête), arrêt après 30 min
      sans personne pour regarder, au passage du ticket en Fait et au redémarrage du serveur. Le
      rendu suit le débit (images de 5 à 15 par seconde) : bien pour tester une interface, pas pour
      juger une animation. Ni son, ni envoi de fichiers, ni DevTools.
15. **Notifications** : via un serveur [Apprise API](https://github.com/caronc/apprise-api)
    (ntfy, Telegram, Gotify, e-mail…) pour les questions, PR créées ou fusionnées, CI en échec,
    APK prêts et reviews.
16. **Mode sombre** : Réglages › Langue et apparence, au choix Système (par défaut, suit
    l’appareil), Clair ou Sombre. Le choix est mémorisé par navigateur (`localStorage`), sans
    réglage serveur.
17. **Langue** (Réglages › Langue et apparence) : français ou anglais (par défaut). Un seul réglage,
    enregistré sur le serveur (`language` de `/api/settings`), pour l’interface et les agents :
    il s’applique tout de suite à toute l’interface (libellés, dates, durées, montants, tailles de
    fichiers) et aux exécutions et tours de discussion suivants (prompts système, prompt initial,
    consignes de reprise, de rework et de correction de CI), sans changer une exécution en cours.
    Les agents rédigent la spec, leurs questions et leurs résumés dans cette langue ; la langue
    des commits et des PR reste celle de Réglages › Commits et PR. Avant le chargement des
    réglages, l’interface prend la dernière langue connue de ce navigateur, sinon la sienne
    (`fr*` : français, sinon anglais). Les messages d’erreur du serveur, les notifications et
    les descriptions des outils MCP restent en français pour l’instant.
18. **Bibliothèque de skills** (Réglages › Skills) : des skills au format
    [Agent Skills](https://agentskills.io), un dossier avec un `SKILL.md` (frontmatter `name` et
    `description`) et ses scripts ou ressources, rangés dans `DATA_DIR/skills/<name>/`. Le nom
    (lettres minuscules, chiffres et tirets, 64 caractères maximum) est unique ; nom et description
    ne sont lus que dans le `SKILL.md`, SQLite (table `skills`) garde l’origine et les dates. Les
    skills commités dans un dépôt marchent déjà, l’agent tournant dans le worktree.
    - _Activation_ (Paramètres du projet › Skills) : pour chaque skill de la bibliothèque, les
      rôles qui le reçoivent (spec, dev, review, discussion), aucun par défaut. Un skill supprimé de
      la bibliothèque disparaît des projets.
    - _Installation_ : avant chaque exécution (asynchrone ou synchrone), Kanbrigade retire du
      worktree les skills du rôle précédent puis copie ceux du rôle, dans le dossier que lit le
      harnais de l’exécution : `.claude/skills/` (Claude Code), `.agents/skills/` (Codex),
      `.opencode/skills/` (OpenCode), `.github/skills/` (Copilot). Pour l’agent de discussion, ils
      vont dans sa copie du code après chaque synchronisation (les dossiers des autres harnais y
      restent, la copie étant partagée par les discussions). Les quatre harnais découvrent ces
      dossiers d’eux-mêmes : rien n’est ajouté au prompt système.
    - _Hors de git_ : les chemins installés vont dans `info/exclude` du clone (partagé par ses
      worktrees, d’où des chemins exacts), et la liste des skills installés dans le dossier git
      propre au worktree : ils n’apparaissent ni dans `git status`, ni dans les commits de l’agent
      dev, ni dans le diff du ticket.
    - Un skill du même nom déjà présent dans un dossier que lit le harnais (committé dans le dépôt)
      n’est jamais écrasé : celui du dépôt l’emporte, et le fil de l’exécution le signale.
    - _Git_ : URL, ref (branche, tag ou commit ; vide : branche par défaut) et dossier optionnel
      (par exemple `https://github.com/anthropics/skills`, dossier `skills/pdf`). Kanbrigade
      récupère le dépôt (`git fetch --depth 1`), liste les `SKILL.md` trouvés sous le dossier et
      importe ceux qu’on coche. « Mettre à jour » récupère à nouveau le même dossier à la même ref.
      Les dépôts privés de GitHub et GitLab passent par les jetons de Réglages › Forges et CI (puis
      l’environnement, puis `gh`/`glab`). Les liens symboliques ne sont pas copiés.
    - _Zip_ : une archive de 20 Mo au plus (50 Mo et 2 000 fichiers une fois extraite), dont
      chaque dossier avec un `SKILL.md` devient un skill. Une archive avec un chemin absolu, un
      segment `..` ou un lien symbolique est refusée en entier.
    - _Éditeur_ : créer un skill ou modifier son `SKILL.md` (les autres fichiers restent). Le `name`
      ne change pas (supprimer et recréer pour renommer). Un skill importé de git devient local une
      fois modifié : il ne se met plus à jour depuis le dépôt.
    - Un `SKILL.md` sans frontmatter, sans `name` ou `description` valides est refusé avec son
      motif ; un nom déjà pris aussi. API : `/api/skills` (liste, détail, `POST` éditeur, `PUT`,
      `DELETE`, `git/scan`, `git`, `zip`, `<name>/update`), événements `skill.updated` et
      `skill.deleted`.

## Prérequis sur le serveur

Les agents utilisent les identifiants et outils de l’utilisateur qui fait tourner le serveur :

- `npm` et un accès au registre npm, pour installer les harnais ;
- une identité git : Réglages › Commits et PR, sinon `git config --global user.name/user.email` ;
- `gh` ou `glab` connecté (Réglages › Forges et CI) : l’agent dev ouvre les PR avec, et git
  s’en sert pour cloner et pousser. Il n’y a pas de clé SSH : les URL SSH de github.com et de
  l’instance GitLab passent en HTTPS ;
- `tmux` pour le mode synchrone ;
- pour la prévisualisation hors Docker, les bibliothèques de Chrome (l’image les contient). Sur
  Ubuntu 24.04 : `sudo apt install libnss3 libasound2t64` ; sur Debian 12 ou une installation
  minimale, la liste complète est dans le `Dockerfile` ;
- avec mise, `libatomic1` (l’image la contient) : pnpm installé par mise en a besoin.

En Docker, `HOME` pointe vers `/data/home` : tout cela vit dans le volume, avec les harnais,
`gh`, `glab` et leurs identifiants. Ils s’installent et se connectent depuis l’interface
(onboarding, Réglages › Harnais, Réglages › Forges et CI, Réglages › Commits et PR). Pour le
reste : `docker compose exec kanbrigade …`.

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
`projects/<projet>/tickets/` (et leurs pièces jointes dans `attachments/<id>/`), `repos/<projet>/`, `worktrees/<projet>/ticket-<id>-<slug>/`
(et `worktrees/<projet>/.chat/`, la copie du code de l’agent de discussion),
`apks/<projet>/` (dernier APK de chaque ticket), `skills/<name>/` (bibliothèque de skills), `harnesses/`, `tools/bin/` (`gh`, `glab`, `mise`),
`tools/mise/` (versions d’outils installées par mise et leurs shims), `tools/android/` (SDK
Android et JDK), `tools/chromium/` (navigateur des prévisualisations), `previews/` (virtualenvs
Python des prévisualisations). En déploiement, `tools/` peut être un volume à part (`TOOLS_DIR` dans
`deploy/.env.example`). Le cache de Gradle est dans `HOME` (`~/.gradle`).

## Docker

```sh
docker compose up -d --build
```

Une seule image : Fastify sert le build Vue ; les migrations sont appliquées au démarrage.
L’image contient les bibliothèques système et les polices de Chromium (environ 40 Mo) ; le
navigateur lui-même s’installe à la première prévisualisation.

## Pas encore fait

- Fusion de la PR depuis Kanbrigade (« Valider et fusionner ») : on fusionne sur la forge.
- Authentification (mot de passe ou reverse proxy), appairage mobile par QR et jetons.
  **D’ici là, n’exposez Kanbrigade que derrière un reverse proxy authentifié ou sur le réseau local** :
  l’interface permet de lancer des agents qui exécutent du code.
- Isolation par conteneur (dockerode + proxy de socket).
- Commit automatique des tickets rangés dans `.kanban/`.
- Web Push dans le navigateur (Apprise couvre le téléphone).
