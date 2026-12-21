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

function matchesLiteralTerm(haystack: string, term: string): boolean {
  if (BOOLEAN_OPERATORS.has(term.toUpperCase())) {
    const pattern = new RegExp(`(?:^|[^\\p{L}\\p{N}])${escapeRegExp(term)}(?:$|[^\\p{L}\\p{N}])`, "iu");
    return pattern.test(haystack);
  }
  return haystack.includes(term);
}

export function tokenizeBooleanQuery(input: string): string[] {
  const tokens: string[] = [];
  let i = 0;
  while (i < input.length) {
    const ch = input[i];
    if (/\s|,/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === "(" || ch === ")") {
      tokens.push(ch);
      i += 1;
      continue;
    }
    if (ch === '"') {
      const end = input.indexOf('"', i + 1);
      if (end !== -1) {
        const phrase = input.slice(i + 1, end).trim();
        if (phrase) tokens.push(phrase);
        i = end + 1;
        continue;
      }
    }
    let j = i;
    while (j < input.length && !/[\s(),]/.test(input[j])) j += 1;
    const word = input.slice(i, j).trim();
    if (word) tokens.push(word);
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
    }
    let j = i;
    while (j < input.length && !/[\s,]/.test(input[j])) j += 1;
    const word = input.slice(i, j).replace(/^[()]+|[()]+$/g, "").trim();
    if (word && hasSearchableChar(word)) tokens.push(word.toLowerCase());
    i = j;
  }
  return Array.from(new Set(tokens));
}

export function parseBooleanAst(input: string): BoolAst | null {
  const tokens = tokenizeBooleanQuery(input);
  if (tokens.length === 0) return null;
  let pos = 0;
  let invalid = false;

  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  function parseOr(): BoolAst | null {
    let left = parseAnd();
    while (left && peek()?.toUpperCase() === "OR") {
      consume();
      const right = parseAnd();
      if (!right) {
        invalid = true;
        return null;
      }
      left = { type: "OR", left, right };
    }
    return left;
  }

  function parseAnd(): BoolAst | null {
    let left = parseNot();
    while (left && peek() && peek() !== ")" && peek()?.toUpperCase() !== "OR") {
      if (peek()?.toUpperCase() === "AND") {
        consume();
        const right = parseNot();
        if (!right) {
          invalid = true;
          return null;
        }
        left = { type: "AND", left, right };
        continue;
      }
      const right = parseNot();
      if (!right) {
        invalid = true;
        return null;
      }
      left = { type: "AND", left, right };
    }
    return left;
  }

  function parseNot(): BoolAst | null {
    if (peek()?.toUpperCase() === "NOT") {
      consume();
      const child = parseNot();
      if (!child) {
        invalid = true;
        return null;
      }
      return { type: "NOT", child };
    }
    return parsePrimary();
  }

  function parsePrimary(): BoolAst | null {
    const tok = peek();
    if (!tok) return null;
    if (tok === "(") {
      consume();
      const inner = parseOr();
      if (!inner || peek() !== ")") {
        invalid = true;
        return null;
      }
      consume();
      return inner;
    }
    if (tok === ")" || tok.toUpperCase() === "AND" || tok.toUpperCase() === "OR") {
      invalid = true;
      return null;
    }
    consume();
    if (!hasSearchableChar(tok)) {
      invalid = true;
      return null;
    }
    return { type: "TERM", value: tok.toLowerCase() };
  }

  const ast = parseOr();
  if (invalid || !ast || pos < tokens.length) return null;
  return ast;
}

export function evalBooleanAst(node: BoolAst | null, haystack: string): boolean {
  if (!node) return false;
  if (node.type === "TERM") return haystack.includes(node.value);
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
