/**
 * Bundle the dsh runtime into apps/vscode/runtime/ so the VSCode extension is
 * self-contained: no external dsh-jsonrpc-agent, no PATH lookup, no workspace
 * install step. The extension host spawns `node <extension>/runtime/bin.js`
 * with `<extension>/runtime/cordis.yml`.
 *
 * Strategy:
 * 1. `pnpm deploy --prod --legacy` the jsonrpc-demo package into runtime/.
 * 2. Materialize the symlink forest: replace every symlink with a real copy
 *    of its target so vsce can package the tree. pnpm's nested peer symlinks
 *    contain cycles (cordis ↔ cordis-plugin-include peer-link to each
 *    other's .pnpm/<pkg>/node_modules/ entries), so we dedupe by realpath:
 *    the first sighting of each realpath is materialized in place, and any
 *    later sighting is removed so Node's resolver walks up to the existing
 *    copy. Transitive @deepseek-ai/* deps that pnpm only places in the peer
 *    forest (.pnpm/node_modules/) are hoisted to the top-level
 *    @deepseek-ai/ first, so they resolve before any nested placeholder is
 *    dropped.
 * 3. Copy cordis.yml alongside.
 *
 * Run after `pnpm run build` at the repo root.
 */
import { cp, mkdir, rm, lstat, readdir, stat, symlink } from 'node:fs/promises'
import { existsSync, realpathSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = fileURLToPath(new URL('.', import.meta.url))
const repoRoot = resolve(here, '..', '..', '..')
const vscodeRoot = resolve(here, '..')
const runtimeDir = join(vscodeRoot, 'runtime')

function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: 'inherit', cwd: opts.cwd ?? repoRoot, ...opts })
    child.on('error', reject)
    child.on('exit', (code) => {
      if (code !== 0) reject(new Error(`${cmd} exited with code ${code}`))
      else resolve()
    })
  })
}

/**
 * Hoist transitive @deepseek-ai/* deps into the top-level @deepseek-ai/ so Node
 * resolves them when a package's own node_modules/@deepseek-ai/<dep> is an
 * empty placeholder after materialization. pnpm's peer forest
 * (.pnpm/node_modules/@deepseek-ai/) lists every @deepseek-ai/* reachable
 * from the deployed package; any name missing from the top-level
 * node_modules/@deepseek-ai/ is linked there from the peer forest so the
 * subsequent materialization pass copies the real files into the top level.
 */
async function hoistPeerForest(runtimeDir) {
  const topDir = join(runtimeDir, 'node_modules', '@deepseek-ai')
  const peerDir = join(runtimeDir, 'node_modules', '.pnpm', 'node_modules', '@deepseek-ai')
  if (!existsSync(topDir) || !existsSync(peerDir)) return
  const top = new Set(await readdir(topDir))
  let hoisted = 0
  for (const name of await readdir(peerDir)) {
    if (top.has(name)) continue
    await symlink(join('..', '.pnpm', 'node_modules', '@deepseek-ai', name), join(topDir, name))
    hoisted++
  }
  console.log(`[pack-runtime] hoisted ${hoisted} transitive @deepseek-ai/* deps`)
}

/**
 * pnpm deploy --prod --legacy leaves bare npm dependencies inside
 * .pnpm/<pkg>/node_modules/, while the top-level node_modules/ only contains
 * @deepseek-ai/*. Node's resolver walks up from each deepseek package and can
 * only find these bare imports if they are also present at the top level.
 * This function copies every bare (non-@deepseek-ai) package found inside
 * .pnpm/<pkg>/node_modules/ to the top-level node_modules/, preserving the
 * scoped @scope/name layout. Already-present names are skipped (pnpm only
 * deploys one version of each bare package into this runtime).
 */
async function hoistBareNpmDeps(runtimeDir) {
  const topDir = join(runtimeDir, 'node_modules')
  const pnpmDir = join(topDir, '.pnpm')
  if (!existsSync(pnpmDir)) return
  const entries = await readdir(pnpmDir, { withFileTypes: true })
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name === 'node_modules') continue
    const nm = join(pnpmDir, entry.name, 'node_modules')
    if (!existsSync(nm)) continue
    for (const name of await readdir(nm)) {
      if (name === '@deepseek-ai') continue
      const src = join(nm, name)
      const dst = join(topDir, name)
      if (existsSync(dst)) continue
      const stat = await lstat(src)
      if (!stat.isDirectory()) continue
      await cp(src, dst, { recursive: true, dereference: false })
    }
  }
}

/**
 * Recursively materialize a pnpm symlink forest: replace every symlink with a
 * real copy of its target. pnpm's nested peer symlinks form cycles (cordis
 * and cordis-plugin-include peer-link into each other's
 * .pnpm/<pkg>/node_modules/ entries), so we dedupe by realpath: each distinct
 * realpath is copied once, and any later sighting of the same realpath is
 * replaced by nothing (the symlink is removed); Node's resolver then skips
 * the entry and walks up to the already-materialized top-level copy.
 *
 * Two passes: (1) materialize every direct symlink under the top-level
 * node_modules/@deepseek-ai/ so the top-level copy of each package wins the
 * realpath race; (2) walk the whole tree to materialize nested symlinks and
 * drop duplicate realpaths so Node resolves them at the top level.
 */
async function materializeSymlinks(dir, seen, { topOnly = false } = {}) {
  const entries = await readdir(dir, { withFileTypes: true })
  for (const entry of entries) {
    const fullPath = join(dir, entry.name)
    const linkStat = await lstat(fullPath)
    if (linkStat.isSymbolicLink()) {
      let resolved
      try {
        resolved = realpathSync(fullPath)
      } catch {
        await rm(fullPath, { force: true })
        continue
      }
      if (!existsSync(resolved)) {
        await rm(fullPath, { force: true })
        continue
      }
      if (seen.has(resolved)) {
        // Already materialized at a higher-priority location (e.g. the
        // top-level @deepseek-ai/ copy); remove this symlink entirely so
        // Node's resolver skips this node_modules entry and walks up.
        await rm(fullPath, { force: true })
        continue
      }
      seen.add(resolved)
      const targetStat = await stat(resolved)
      if (targetStat.isDirectory()) {
        await rm(fullPath, { force: true })
        await cp(resolved, fullPath, { recursive: true, dereference: false })
        if (!topOnly) {
          await materializeSymlinks(fullPath, seen, { topOnly: false })
        }
      } else {
        await rm(fullPath, { force: true })
        await cp(resolved, fullPath)
      }
    } else if (linkStat.isDirectory() && !topOnly) {
      await materializeSymlinks(fullPath, seen, { topOnly: false })
    }
  }
}

async function main() {
  console.log('[pack-runtime] checking build outputs')
  const binJs = join(repoRoot, 'packages/examples/jsonrpc-demo/lib/bin.js')
  if (!existsSync(binJs)) {
    throw new Error(`missing build output: ${binJs} — run 'pnpm run build' at the repo root first`)
  }

  console.log('[pack-runtime] cleaning', runtimeDir)
  await rm(runtimeDir, { recursive: true, force: true })
  await mkdir(runtimeDir, { recursive: true })

  console.log('[pack-runtime] deploying runtime via pnpm deploy --prod --legacy')
  await run('pnpm', [
    'deploy',
    '--filter=@deepseek-ai/dsh-sdk-jsonrpc-demo',
    '--prod',
    '--legacy',
    runtimeDir,
  ])

  console.log('[pack-runtime] copying cordis.yml')
  await cp(
    join(repoRoot, 'examples', 'jsonrpc-agent', 'cordis.yml'),
    join(runtimeDir, 'cordis.yml'),
  )

  console.log('[pack-runtime] materializing symlink forest (vsce cannot package symlinks)')
  await hoistPeerForest(runtimeDir)
  const seen = new Set()
  const topAi = join(runtimeDir, 'node_modules', '@deepseek-ai')
  if (existsSync(topAi)) {
    await materializeSymlinks(topAi, seen, { topOnly: true })
  }
  await materializeSymlinks(join(runtimeDir, 'node_modules'), seen, { topOnly: false })

  console.log('[pack-runtime] hoisting bare npm dependencies to top-level node_modules')
  await hoistBareNpmDeps(runtimeDir)

  console.log('[pack-runtime] done — runtime ready at', runtimeDir)
}

await main().catch((error) => {
  console.error(error)
  process.exit(1)
})
