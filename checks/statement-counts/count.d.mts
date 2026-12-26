/**
 * Runs one representative request and fails when it sends another number of statements
 * than its budget, `begin` and `commit` included. Returns what the request returns.
 */
export function assertStatementCount<T>(options: {
  /** The name that .standards.json lists, as `src/order/order-fns.ts#getOrderFn`. */
  request: string
  /** The budget: the exact number of statements. */
  statements: number
  run: () => T | Promise<T>
}): Promise<T>
