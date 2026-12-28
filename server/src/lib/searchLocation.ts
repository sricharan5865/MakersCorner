export function matchesSearchLocation(query: string, city: string, mode: string): boolean {
  const normalize = (value: string) => value.toLowerCase()
    .replace(/\bbangalore\b/g, "bengaluru")
    .replace(/\bbombay\b/g, "mumbai")
    .replace(/\bmadras\b/g, "chennai")
    .replace(/\bgurgaon\b/g, "gurugram")
  const areas: Record<string, string[]> = {
    "delhi ncr": ["delhi", "noida", "gurugram", "ghaziabad", "faridabad"],
    "mumbai metro": ["mumbai", "thane", "navi mumbai"],
  }
  const area = areas[normalize(query.trim()).replace(/[\s,]+/g, " ")]
  if (area) return area.some(name => normalize(city).includes(name))
  const text = normalize(city + " " + mode)
  return normalize(query).split(/[\s,]+/).filter(Boolean).every(term => text.includes(term))
}

