export type BoolAst =
  | { type: "TERM"; value: string }
  | { type: "NOT"; child: BoolAst }
  | { type: "AND"; left: BoolAst; right: BoolAst }
  | { type: "OR"; left: BoolAst; right: BoolAst };

const BOOLEAN_OPERATORS = new Set(["AND", "OR", "NOT"]);

function hasSearchableChar(value: string): boolean {
  return /[\p{L}\p{N}]/u.test(value);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function matchesWordBoundary(haystack: string, term: string): boolean {
  const pattern = new RegExp(`(?:^|[^\\p{L}\\p{N}])${escapeRegExp(term)}(?:$|[^\\p{L}\\p{N}])`, "iu");
  return pattern.test(haystack);
}

/**
 * Exact skill boundary matcher for short or ambiguous terms such as "Java" vs
 * "JavaScript", or "C" vs "C++", "C#", "React".
 */
export function matchesExactSkill(haystack: string, term: string): boolean {
  const trimmed = term.trim();
  if (!trimmed) return true;
  const pattern = new RegExp(`(?:^|[^\\p{L}\\p{N}#+.])` + escapeRegExp(trimmed) + `(?:$|[^\\p{L}\\p{N}#+.])`, "iu");
  return pattern.test(haystack);
}

export interface ParenthesisValidationResult {
  valid: boolean;
  error: string | null;
  offendingIndex: number | null;
  offendingChar: "(" | ")" | null;
}

/**
 * Pinpoints the first unmatched closing parenthesis or the remaining unclosed
 * opening parenthesis outside of quoted phrases.
 */
export function validateBooleanParentheses(input: string): ParenthesisValidationResult {
  const stack: number[] = [];
  let inQuotes = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (inQuotes) continue;
    if (ch === "(") {
      stack.push(i);
    } else if (ch === ")") {
      if (stack.length === 0) {
        return {
          valid: false,
          error: `Unmatched closing parenthesis ")" at position ${i + 1}.`,
          offendingIndex: i,
          offendingChar: ")",
        };
      }
      stack.pop();
    }
  }

  if (stack.length > 0) {
    const idx = stack[stack.length - 1];
    return {
      valid: false,
      error: `Unclosed opening parenthesis "(" at position ${idx + 1}.`,
      offendingIndex: idx,
      offendingChar: "(",
    };
  }

  return { valid: true, error: null, offendingIndex: null, offendingChar: null };
}

function matchesLiteralTerm(haystack: string, term: string): boolean {
  if (BOOLEAN_OPERATORS.has(term.toUpperCase())) {
    return matchesWordBoundary(haystack, term);
  }
  return haystack.includes(term);
}

export interface BooleanQueryToken {
  value: string;
  quoted: boolean;
}

export function tokenizeBooleanQuery(input: string): BooleanQueryToken[] {
  const tokens: BooleanQueryToken[] = [];
  let i = 0;
  while (i < input.length) {
    const ch = input[i];
    if (/\s|,/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === "(" || ch === ")") {
      tokens.push({ value: ch, quoted: false });
      i += 1;
      continue;
    }
    if (ch === '"') {
      const end = input.indexOf('"', i + 1);
      if (end !== -1) {
        const phrase = input.slice(i + 1, end).trim();
        if (phrase) tokens.push({ value: phrase, quoted: true });
        i = end + 1;
        continue;
      }
      // Unclosed quote: consume opening quote and take remaining text without leaking '"'
      const phrase = input.slice(i + 1).trim();
      if (phrase) tokens.push({ value: phrase, quoted: true });
      break;
    }
    let j = i;
    while (j < input.length && !/[\s(),]/.test(input[j])) j += 1;
    const word = input.slice(i, j).trim();
    if (word) tokens.push({ value: word, quoted: false });
    i = j;
  }
  return tokens;
}

export function tokenizeSimpleQuery(input: string): string[] {
  const tokens: string[] = [];
  let i = 0;
  while (i < input.length) {
    const ch = input[i];
    if (/\s|,/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === '"') {
      const end = input.indexOf('"', i + 1);
      if (end !== -1) {
        const phrase = input.slice(i + 1, end).trim();
        if (phrase && hasSearchableChar(phrase)) tokens.push(phrase.toLowerCase());
        i = end + 1;
        continue;
      }
      // Unclosed quote: treat rest as phrase without leaking '"'
      const phrase = input.slice(i + 1).trim();
      if (phrase && hasSearchableChar(phrase)) tokens.push(phrase.toLowerCase());
      break;
    }
    let j = i;
    while (j < input.length && !/[\s,]/.test(input[j])) j += 1;
    const word = input.slice(i, j).replace(/^[()]+|[()]+$/g, "").trim();
    if (word && hasSearchableChar(word)) tokens.push(word.toLowerCase());
    i = j;
  }
  return Array.from(new Set(tokens));
}

const MAX_BOOLEAN_QUERY_LENGTH = 500;
const MAX_BOOLEAN_DEPTH = 20;

export function parseBooleanAst(input: string): BoolAst | null {
  if (input.length > MAX_BOOLEAN_QUERY_LENGTH) return null;
  const tokens = tokenizeBooleanQuery(input);
  if (tokens.length === 0) return null;
  let pos = 0;
  let invalid = false;

  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  const isOp = (tok: BooleanQueryToken | undefined, op: string) =>
    tok !== undefined && !tok.quoted && tok.value.toUpperCase() === op;
  const isParen = (tok: BooleanQueryToken | undefined, p: "(" | ")") =>
    tok !== undefined && !tok.quoted && tok.value === p;

  function parseOr(depth: number): BoolAst | null {
    if (depth > MAX_BOOLEAN_DEPTH) {
      invalid = true;
      return null;
    }
    let left = parseAnd(depth);
    while (left && isOp(peek(), "OR")) {
      consume();
      const right = parseAnd(depth);
      if (!right) {
        invalid = true;
        return null;
      }
      left = { type: "OR", left, right };
    }
    return left;
  }

  function parseAnd(depth: number): BoolAst | null {
    if (depth > MAX_BOOLEAN_DEPTH) {
      invalid = true;
      return null;
    }
    let left = parseNot(depth);
    while (left && peek() && !isParen(peek(), ")") && !isOp(peek(), "OR")) {
      if (isOp(peek(), "AND")) {
        consume();
        const right = parseNot(depth);
        if (!right) {
          invalid = true;
          return null;
        }
        left = { type: "AND", left, right };
        continue;
      }
      const right = parseNot(depth);
      if (!right) {
        invalid = true;
        return null;
      }
      left = { type: "AND", left, right };
    }
    return left;
  }

  function parseNot(depth: number): BoolAst | null {
    if (depth > MAX_BOOLEAN_DEPTH) {
      invalid = true;
      return null;
    }
    if (isOp(peek(), "NOT")) {
      consume();
      const child = parseNot(depth + 1);
      if (!child) {
        invalid = true;
        return null;
      }
      return { type: "NOT", child };
    }
    return parsePrimary(depth);
  }

  function parsePrimary(depth: number): BoolAst | null {
    if (depth > MAX_BOOLEAN_DEPTH) {
      invalid = true;
      return null;
    }
    const tok = peek();
    if (!tok) return null;
    if (isParen(tok, "(")) {
      consume();
      const inner = parseOr(depth + 1);
      if (!inner || !isParen(peek(), ")")) {
        invalid = true;
        return null;
      }
      consume();
      return inner;
    }
    if (isParen(tok, ")") || isOp(tok, "AND") || isOp(tok, "OR")) {
      invalid = true;
      return null;
    }
    consume();
    if (!hasSearchableChar(tok.value)) {
      invalid = true;
      return null;
    }
    return { type: "TERM", value: tok.value.toLowerCase() };
  }

  const ast = parseOr(0);
  if (invalid || !ast || pos < tokens.length) return null;
  return ast;
}

export function evalBooleanAst(node: BoolAst | null, haystack: string): boolean {
  if (!node) return false;
  if (node.type === "TERM") return matchesWordBoundary(haystack, node.value);
  if (node.type === "NOT") return !evalBooleanAst(node.child, haystack);
  if (node.type === "AND") return evalBooleanAst(node.left, haystack) && evalBooleanAst(node.right, haystack);
  return evalBooleanAst(node.left, haystack) || evalBooleanAst(node.right, haystack);
}

export interface CompiledKeywordQuery {
  isEmpty: boolean;
  queryWarning: string | null;
  ast: BoolAst | null;
  simpleTerms: string[];
  matches: (haystack: string) => boolean;
}

export function compileCandidateKeywordQuery(
  rawQuery: string,
  booleanMode: boolean,
  mandatory: boolean,
): CompiledKeywordQuery {
  const q = rawQuery.trim();
  if (!q) {
    return {
      isEmpty: true,
      queryWarning: null,
      ast: null,
      simpleTerms: [],
      matches: () => true,
    };
  }

  if (!hasSearchableChar(q)) {
    return {
      isEmpty: false,
      queryWarning: "Enter at least one keyword containing letters or numbers.",
      ast: null,
      simpleTerms: [],
      matches: () => false,
    };
  }

  if (booleanMode) {
    const parenCheck = validateBooleanParentheses(q);
    if (!parenCheck.valid && parenCheck.error) {
      return {
        isEmpty: false,
        queryWarning: `${parenCheck.error} Fix the highlighted parenthesis or turn Boolean mode off.`,
        ast: null,
        simpleTerms: [],
        matches: () => false,
      };
    }
    const ast = parseBooleanAst(q);
    if (!ast) {
      return {
        isEmpty: false,
        queryWarning:
          "Invalid Boolean query. Combine keywords with AND, OR, NOT, or turn Boolean mode off.",
        ast: null,
        simpleTerms: [],
        matches: () => false,
      };
    }
    return {
      isEmpty: false,
      queryWarning: null,
      ast,
      simpleTerms: [],
      matches: (haystack) => evalBooleanAst(ast, haystack),
    };
  }

  const simpleTerms = tokenizeSimpleQuery(q);
  if (simpleTerms.length === 0) {
    return {
      isEmpty: false,
      queryWarning: "Enter at least one keyword containing letters or numbers.",
      ast: null,
      simpleTerms: [],
      matches: () => false,
    };
  }

  return {
    isEmpty: false,
    queryWarning: null,
    ast: null,
    simpleTerms,
    matches: (haystack) =>
      mandatory
        ? simpleTerms.every((term) => matchesLiteralTerm(haystack, term))
        : simpleTerms.some((term) => matchesLiteralTerm(haystack, term)),
  };
}
