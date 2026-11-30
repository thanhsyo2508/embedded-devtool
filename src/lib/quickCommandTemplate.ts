const PLACEHOLDER = /\{\{([^{}]+)\}\}/g

export function findQuickCommandPlaceholders(template: string): string[] {
  const keys = new Set<string>()
  for (const match of template.matchAll(PLACEHOLDER)) {
    const key = match[1].trim()
    if (key) keys.add(key)
  }
  return [...keys]
}

export function substituteQuickCommandParameters(
  template: string,
  values: Record<string, string>,
): string {
  return template.replace(
    PLACEHOLDER,
    (_placeholder, rawKey: string) => values[rawKey.trim()] ?? '',
  )
}

export function isValidQuickCommandJson(template: string, values: Record<string, string>): boolean {
  try {
    JSON.parse(substituteQuickCommandParameters(template, values))
    return true
  } catch {
    return false
  }
}

export function isValidQuickCommandJsonTemplate(template: string): boolean {
  const placeholders = Object.fromEntries(
    findQuickCommandPlaceholders(template).map((key) => [key, 'null']),
  )
  return isValidQuickCommandJson(template, placeholders)
}
