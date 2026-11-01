/** Installation d'un outil de développement par Kanbrigade, dans `DATA_DIR/tools`. */
export interface DevToolInstaller {
  /** Base name of the tool's version file (`<name>.version`) and work folder in `tools/`. */
  name: string
  /** Version qu'installe cette version de Kanbrigade. */
  version: string
  /** Présent quand Kanbrigade a installé l'outil. */
  installedPath: string
  /** Version déjà présente sur le serveur, hors de Kanbrigade. */
  detect(): Promise<string | undefined>
  /** Télécharge dans `work` (dossier temporaire, effacé ensuite), puis met l'outil en place. */
  install(work: string): Promise<void>
  /** Supprime ce que Kanbrigade a installé. */
  uninstall(): Promise<void>
}
