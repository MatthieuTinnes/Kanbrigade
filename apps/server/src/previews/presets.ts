import { constants, existsSync } from 'node:fs'
import { access, readFile } from 'node:fs/promises'
import { delimiter, join, resolve, sep } from 'node:path'
import type { ProjectPreview, ResolvedPreviewType } from '@kanbrigade/shared'

/** How a preview runs, once the project's settings and the repository's files are read. */
export interface PreviewPlan {
  type: ResolvedPreviewType
  /** The app's folder: the worktree, or its `root` subfolder. */
  dir: string
  install?: string
  /** Absent for `static`: Kanbrigade serves the folder. */
  command?: string
  /** Port set in the project; absent: `$PORT`, or the first local URL the server prints. */
  port?: number
  env: Record<string, string>
  /** Folders to put first in the PATH (a Python virtualenv). */
  path: string[]
}

export class PreviewConfigError extends Error {}

/**
 * Resolves the project's preview settings against the worktree: the type when it is `auto`,
 * then the type's install and start commands for the fields left empty. `stateDir`: a folder of
 * Kanbrigade's for this preview (the Python virtualenv), outside the worktree so that agents do
 * not commit it. `PATH`: where to look for `pnpm`, `yarn` and `corepack`.
 */
export async function planPreview(
  settings: ProjectPreview,
  worktree: string,
  stateDir: string,
  PATH = process.env.PATH ?? '',
): Promise<PreviewPlan> {
  const dir = resolve(worktree, settings.root || '.')
  if (dir !== resolve(worktree) && !dir.startsWith(resolve(worktree) + sep)) {
    throw new PreviewConfigError('Le dossier de l’application doit être dans le dépôt')
  }
  if (!existsSync(dir)) {
    throw new PreviewConfigError(`Dossier ${settings.root} absent du worktree`)
  }
  const type = settings.type === 'auto' ? detectType(dir) : settings.type
  if (!type) {
    throw new PreviewConfigError(
      'Type d’application non reconnu (ni package.json, ni projet Python ou PHP, ni index.html) : choisissez-le dans les paramètres du projet',
    )
  }
  const preset = await presetFor(type, dir, stateDir, PATH)
  const command = settings.command.trim() || preset.command
  if (type !== 'static' && !command) {
    throw new PreviewConfigError(
      preset.missing ?? 'Commande de lancement à renseigner dans les paramètres du projet',
    )
  }
  return {
    type,
    dir,
    install: settings.install.trim() || preset.install,
    command: type === 'static' ? undefined : command,
    port: settings.port || undefined,
    env: preset.env ?? {},
    path: preset.path ?? [],
  }
}

function detectType(dir: string): ResolvedPreviewType | undefined {
  const has = (file: string) => existsSync(join(dir, file))
  if (has('package.json')) return 'node'
  if (['manage.py', 'requirements.txt', 'pyproject.toml'].some(has)) return 'python'
  if (['composer.json', 'index.php', 'public/index.php'].some(has)) return 'php'
  if (has('index.html')) return 'static'
  return undefined
}

interface Preset {
  install?: string
  command?: string
  /** Why no command could be chosen. */
  missing?: string
  env?: Record<string, string>
  path?: string[]
}

async function presetFor(
  type: ResolvedPreviewType,
  dir: string,
  stateDir: string,
  PATH: string,
): Promise<Preset> {
  switch (type) {
    case 'static':
    case 'command':
      return {}
    case 'node':
      return nodePreset(dir, PATH)
    case 'python':
      return pythonPreset(dir, stateDir)
    case 'php':
      return {
        install: existsSync(join(dir, 'composer.json')) ? 'composer install' : undefined,
        command: existsSync(join(dir, 'public', 'index.php'))
          ? 'php -S 127.0.0.1:$PORT -t public'
          : 'php -S 127.0.0.1:$PORT',
      }
  }
}

async function nodePreset(dir: string, PATH: string): Promise<Preset> {
  const pkg = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8').catch(() => '{}')) as {
    scripts?: Record<string, string>
    packageManager?: string
  }
  const has = (file: string) => existsSync(join(dir, file))
  const manager = has('pnpm-lock.yaml')
    ? 'pnpm'
    : has('yarn.lock')
      ? 'yarn'
      : has('bun.lock') || has('bun.lockb')
        ? 'bun'
        : (pkg.packageManager?.split('@')[0] ?? 'npm')
  const bin = await packageManagerCommand(manager, pkg.packageManager, PATH)
  const script = ['dev', 'start', 'serve'].find((name) => pkg.scripts?.[name])
  return {
    install: `${bin} install`,
    command: script && `${bin} run ${script}`,
    missing: 'Aucun script dev, start ou serve dans package.json : renseignez la commande',
    // Create React App would open a browser on the server.
    env: { BROWSER: 'none' },
  }
}

/** `pnpm`, else through corepack (shipped with Node 24), else through npx. */
async function packageManagerCommand(
  manager: string,
  packageManager: string | undefined,
  PATH: string,
): Promise<string> {
  if (manager === 'npm' || manager === 'bun' || (await inPath(manager, PATH))) return manager
  if (await inPath('corepack', PATH)) return `corepack ${manager}`
  const pinned = packageManager?.startsWith(`${manager}@`) ? packageManager.split('+')[0] : manager
  return `npx --yes ${pinned}`
}

async function pythonPreset(dir: string, stateDir: string): Promise<Preset> {
  const has = (file: string) => existsSync(join(dir, file))
  const requirements = has('requirements.txt')
    ? await readFile(join(dir, 'requirements.txt'), 'utf8')
    : ''
  const venv = join(stateDir, 'venv')
  const deps = has('requirements.txt')
    ? ' && pip install -r requirements.txt'
    : has('pyproject.toml')
      ? ' && pip install .'
      : ''
  const command = has('manage.py')
    ? 'python manage.py runserver 127.0.0.1:$PORT'
    : /^flask\b/im.test(requirements) && (has('app.py') || has('wsgi.py'))
      ? `flask --app ${has('app.py') ? 'app' : 'wsgi'} run --port $PORT`
      : /^(fastapi|uvicorn)\b/im.test(requirements) && has('main.py')
        ? 'uvicorn main:app --reload --port $PORT'
        : undefined
  return {
    // The virtualenv is made once, then the dependencies follow the repository.
    install: `{ [ -x "$VIRTUAL_ENV/bin/python" ] || python3 -m venv "$VIRTUAL_ENV"; }${deps}`,
    command,
    missing: 'Ni manage.py, ni application Flask ou FastAPI reconnue : renseignez la commande',
    env: { VIRTUAL_ENV: venv, PYTHONUNBUFFERED: '1' },
    path: [join(venv, 'bin')],
  }
}

async function inPath(command: string, PATH: string): Promise<boolean> {
  for (const dir of PATH.split(delimiter).filter(Boolean)) {
    try {
      await access(join(dir, command), constants.X_OK)
      return true
    } catch {
      // Next folder.
    }
  }
  return false
}
