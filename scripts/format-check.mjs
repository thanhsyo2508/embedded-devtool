import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import prettier from 'prettier'

function gitFiles(args) {
  try {
    return execFileSync(
      'git',
      ['-c', `safe.directory=${process.cwd().replaceAll('\\', '/')}`, ...args],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
    )
      .split(/\r?\n/)
      .filter(Boolean)
  } catch {
    return []
  }
}

const changedFiles =
  process.env.GITHUB_ACTIONS === 'true'
    ? gitFiles(['diff', '--name-only', '--diff-filter=ACMR', 'HEAD^', 'HEAD'])
    : [
        ...gitFiles(['diff', '--name-only', '--diff-filter=ACMR', 'HEAD']),
        ...gitFiles(['diff', '--cached', '--name-only', '--diff-filter=ACMR']),
        ...gitFiles(['ls-files', '--others', '--exclude-standard']),
      ]

const uniqueFiles = [...new Set(changedFiles)]
let hasErrors = false

for (const filePath of uniqueFiles) {
  const fileInfo = await prettier.getFileInfo(filePath, { ignorePath: '.prettierignore' })
  if (fileInfo.ignored || !fileInfo.inferredParser) continue

  const source = await readFile(filePath, 'utf8')
  const config = (await prettier.resolveConfig(filePath)) ?? {}
  const formatted = await prettier.check(source, { ...config, filepath: filePath })
  if (!formatted) {
    console.error(`[warn] ${filePath}`)
    hasErrors = true
  }
}

if (hasErrors) {
  console.error('Changed files need formatting. Run npm run format on the affected files.')
  process.exitCode = 1
} else {
  console.log(`All ${uniqueFiles.length} changed files use Prettier code style.`)
}
