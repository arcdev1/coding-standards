/**
 * Runs one call twice: as another person, who has to be refused, and then as the owner, who
 * has to get an answer. Returns what the owner gets.
 */
export function assertOthersRefused<Person, T>(options: {
  /** The entry, by its file and its name, as `src/order/order-fns.ts#getOrderFn`. */
  entry: string
  /** What of the owner the other person asks for: a record of theirs, or their account. */
  sends?: 'record' | 'account'
  /** Whoever the record belongs to, in the form that `run` needs, such as a `context`. */
  owner: Person
  /** Somebody with the same role in another account. */
  other: Person
  /** Calls the entry, or the service that it only passes the input to, as `person`. */
  run: (person: Person) => T | Promise<T>
}): Promise<T>
