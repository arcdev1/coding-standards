/** Anything with node-postgres's `query`: a Pool, a Client, or Drizzle's `$client`. */
export interface SchemaClient {
  query: (sql: string) => Promise<{ rows: Array<any> }>
}

/** Throws, naming each violation, unless the migrated schema keeps the standard. */
export function assertSchemaStandard(options: {
  client: SchemaClient
}): Promise<void>
