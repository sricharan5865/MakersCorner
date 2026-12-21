function normalizeCityAliases(value: string): string {
  return value
    .toLowerCase()
    .replace(/\bbangalore\b/g, "bengaluru")
    .replace(/\bbombay\b/g, "mumbai")
    .replace(/\bmadras\b/g, "chennai")
    .replace(/\bgurgaon\b/g, "gurugram");
}

/**
 * Splits a search query on commas/whitespace, lowercases, and deduplicates terms.
 * Example: "test, test" -> ["test"], "Java, Spring Boot" -> ["java", "spring", "boot"].
 */
export function parseSearchTerms(input: string): string[] {
  const parts = normalizeCityAliases(input)
    .split(/[\s,]+/)
    .map((t) => t.trim())
    .filter(Boolean);
  return Array.from(new Set(parts));
}

/**
 * Returns true when every deduplicated query term matches at least one field.
 * Empty queries always return true.
 */
export function matchesSearchQuery(
  query: string,
  fields: Array<string | undefined | null>,
): boolean {
  const terms = parseSearchTerms(query);
  if (terms.length === 0) return true;
  const haystack = normalizeCityAliases(
    fields
      .filter((f): f is string => typeof f === "string" && f.length > 0)
      .join(" "),
  );
  if (!haystack) return false;
  return terms.every((term) => haystack.includes(term));
}

export { matchesSearchLocation } from "../../server/src/lib/searchLocation"

export function suggestSearchSpelling(query: string, options: string[]): string | undefined {
  const input = query.trim().toLowerCase()
  if (input.length < 3) return
  return options.find(option => {
    const word = option.toLowerCase()
    if (Math.abs(input.length - word.length) > 1 || word === input) return false
    let i = 0
    while (i < input.length && input[i] === word[i]) i++
    if (input.length === word.length) {
      return input.slice(i + 1) === word.slice(i + 1) ||
        (input[i] === word[i + 1] && input[i + 1] === word[i] && input.slice(i + 2) === word.slice(i + 2))
    }
    return input.length > word.length
      ? input.slice(i + 1) === word.slice(i)
      : input.slice(i) === word.slice(i + 1)
  })
}
