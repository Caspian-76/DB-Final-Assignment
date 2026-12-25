import { readFileSync, writeFileSync } from 'node:fs'
const document = JSON.parse(
  readFileSync(new URL('../../doc/openapi.json', import.meta.url)),
)
const operations = {}
for (const [path, verbs] of Object.entries(document.paths)) {
  if (!path.startsWith('/api/v1/')) continue
  for (const [method, entry] of Object.entries(verbs)) {
    operations[method.toUpperCase() + ' ' + path.slice(7)] = {
      roles: entry['x-roles'] ?? null,
      body: entry.requestBody?.content?.['application/json']?.schema ?? null,
      query: (entry.parameters ?? []).filter(
        (parameter) => parameter.in === 'query',
      ),
    }
  }
}
writeFileSync(
  new URL('../src/generated/contract.json', import.meta.url),
  JSON.stringify(
    { operations, schemas: document.components.schemas },
    null,
    2,
  ) + '\n',
)
