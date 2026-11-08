/** Install of a development tool by Kanbrigade, in `DATA_DIR/tools`. */
export interface DevToolInstaller {
  /** Base name of the tool's version file (`<name>.version`) and work folder in `tools/`. */
  name: string
  /** Version this version of Kanbrigade installs. */
  version: string
  /** Present when Kanbrigade installed the tool. */
  installedPath: string
  /** Version already present on the server, outside Kanbrigade. */
  detect(): Promise<string | undefined>
  /** Downloads into `work` (temporary folder, deleted afterwards), then puts the tool in place. */
  install(work: string): Promise<void>
  /** Removes what Kanbrigade installed. */
  uninstall(): Promise<void>
  /** Removes the folders of the previous versions, at startup: no process uses them anymore. */
  prune?(): Promise<void>
  /** What the tool takes on the disk, in its size (default: `installedPath`). */
  diskPaths?(): string[]
}
