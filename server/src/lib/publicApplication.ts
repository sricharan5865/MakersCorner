export interface CustomFieldDef {
  id?: string
  key?: string
  name?: string
  label: string
  type?: "text" | "textarea" | "number" | "select" | "checkbox" | "url" | "email" | "date"
  required?: boolean
  placeholder?: string
  options?: string[]
}

export function normalizeCustomFields(raw: unknown): CustomFieldDef[] {
  let parsed = raw
  if (typeof raw === "string") {
    try {
      parsed = JSON.parse(raw)
    } catch {
      return []
    }
  }
  if (!Array.isArray(parsed)) return []

  return parsed
    .map((item, idx): CustomFieldDef | null => {
      if (typeof item === "string") {
        const label = item.trim()
        if (!label) return null
        return { key: `field_${idx}`, label, type: "text", required: false }
      }
      if (!item || typeof item !== "object") return null
      const obj = item as Record<string, unknown>
      const label = String(obj.label || obj.name || obj.key || "").trim()
      if (!label) return null
      const key = String(obj.key || obj.name || obj.id || label)
        .trim()
        .replace(/\s+/g, "_")
      const rawType = String(obj.type || "text").toLowerCase()
      const allowedTypes = new Set([
        "text",
        "textarea",
        "number",
        "select",
        "checkbox",
        "url",
        "email",
        "date",
      ])
      const type = (
        allowedTypes.has(rawType) ? rawType : "text"
      ) as CustomFieldDef["type"]
      const options = Array.isArray(obj.options)
        ? obj.options.map((o) => String(o)).filter(Boolean)
        : undefined
      return {
        id: obj.id ? String(obj.id) : key,
        key,
        name: key,
        label,
        type,
        required: Boolean(obj.required),
        placeholder: obj.placeholder ? String(obj.placeholder) : undefined,
        options,
      }
    })
    .filter((f): f is CustomFieldDef => f !== null)
}

// Use the same rule for the completion checklist and server validation.
export const applicationEmail =
  /^(?!\.)(?!.*\.\.)([a-z0-9_'+\-.]*)[a-z0-9_+-]@([a-z0-9][a-z0-9-]*\.)+[a-z]{2,}$/i

export function answerIssue(
  field: CustomFieldDef,
  value: unknown,
): string | null {
  const label = field.label
  if (field.type === "checkbox") {
    if (field.required && value !== true) return "Check " + label
    return value != null && typeof value !== "boolean"
      ? "Invalid checkbox for " + label
      : null
  }
  if (value == null || (typeof value === "string" && !value.trim()))
    return field.required ? label + " is required" : null
  if (typeof value !== "number" && typeof value !== "string")
    return "Invalid answer for " + label
  const text = String(value).trim()
  const invalid = "Enter a valid answer for " + label
  switch (field.type) {
    case "email":
      return applicationEmail.test(text) ? null : invalid
    case "number":
      return /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(text) &&
        Number.isFinite(Number(text))
        ? null
        : invalid
    case "url":
      try {
        return ["https:", "http:"].includes(new URL(text).protocol)
          ? null
          : invalid
      } catch {
        return invalid
      }
    case "select":
      return field.options?.length && !field.options.includes(text)
        ? invalid
        : null
    case "date": {
      const date = new Date(text)
      return /^\d{4}-\d{2}-\d{2}$/.test(text) &&
        Number.isFinite(date.getTime()) &&
        date.toISOString().slice(0, 10) === text
        ? null
        : invalid
    }
    default:
      return null
  }
}
export function applicationFieldError(
  fields: unknown,
  answers: Record<string, unknown>,
) {
  for (const field of normalizeCustomFields(fields)) {
    const key = field.key || field.label
    const issue = answerIssue(
      field,
      Object.prototype.hasOwnProperty.call(answers, key)
        ? answers[key]
        : undefined,
    )
    if (issue) return issue
  }
  return null
}
