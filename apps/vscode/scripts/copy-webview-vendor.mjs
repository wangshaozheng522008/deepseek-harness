import { copyFile, mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(fileURLToPath(new URL('../package.json', import.meta.url)))
const vendorDir = join(root, 'media', 'vendor')

await mkdir(vendorDir, { recursive: true })
await Promise.all([
  copyFile(join(root, 'node_modules', 'marked', 'lib', 'marked.umd.js'), join(vendorDir, 'marked.umd.js')),
  copyFile(join(root, 'node_modules', 'dompurify', 'dist', 'purify.min.js'), join(vendorDir, 'purify.min.js')),
])
