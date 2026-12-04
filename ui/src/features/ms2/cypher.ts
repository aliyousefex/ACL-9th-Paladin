/**
 * Lightweight Cypher syntax tokenizer for the Milestone 2 (#/ms2) query viewer.
 *
 * Recognises keywords, node labels, relationship types, property keys, strings,
 * numbers, parameters ($name), and line comments, while guaranteeing exact round-trip
 * preservation (`tokens.map(t => t.text).join("") === input`).
 */

export type CypherTokenKind =
  | "keyword"
  | "label"
  | "rel"
  | "property"
  | "string"
  | "number"
  | "parameter"
  | "comment"
  | "plain";

export interface CypherToken {
  kind: CypherTokenKind;
  text: string;
}

const MULTI_WORD_KEYWORDS = [
  "ORDER BY",
  "STARTS WITH",
  "ENDS WITH",
  "IS NOT NULL",
  "IS NULL",
] as const;

const SINGLE_KEYWORDS = new Set([
  "MATCH",
  "OPTIONAL",
  "WHERE",
  "WITH",
  "RETURN",
  "AS",
  "AND",
  "OR",
  "NOT",
  "IN",
  "CASE",
  "WHEN",
  "THEN",
  "ELSE",
  "END",
  "DISTINCT",
  "DESC",
  "ASC",
  "LIMIT",
  "UNWIND",
  "MERGE",
  "CREATE",
  "SET",
  "ON",
  "CONSTRAINT",
  "FOR",
  "REQUIRE",
  "IS",
  "UNIQUE",
  "NULL",
  "TRUE",
  "FALSE",
]);

const REL_TYPE_RE = /^:[A-Z][A-Z0-9_]*\b/;
const NODE_LABEL_RE = /^:[A-Z][a-zA-Z0-9]*\b/;
const PROP_KEY_RE = /^\.([a-zA-Z_][a-zA-Z0-9_]*)/;
const PARAM_RE = /^\$[a-zA-Z_][a-zA-Z0-9_]*/;
const NUM_RE = /^\d+(?:\.\d+)?\b/;
const WORD_RE = /^[A-Za-z_][A-Za-z0-9_]*/;

export function tokenizeCypher(source: string): CypherToken[] {
  const out: CypherToken[] = [];
  let i = 0;
  const n = source.length;

  const push = (kind: CypherTokenKind, text: string) => {
    if (!text) return;
    const prev = out[out.length - 1];
    if (prev && prev.kind === kind && kind === "plain") {
      prev.text += text;
    } else {
      out.push({ kind, text });
    }
  };

  while (i < n) {
    const rest = source.slice(i);

    // 1. Line comment
    if (rest.startsWith("//")) {
      const nl = rest.indexOf("\n");
      const end = nl < 0 ? rest.length : nl;
      push("comment", rest.slice(0, end));
      i += end;
      continue;
    }

    // 2. Quoted string
    if (rest[0] === "'" || rest[0] === '"') {
      const quote = rest[0];
      let j = 1;
      while (j < rest.length) {
        if (rest[j] === "\\" && j + 1 < rest.length) {
          j += 2;
          continue;
        }
        if (rest[j] === quote) {
          j++;
          break;
        }
        j++;
      }
      push("string", rest.slice(0, j));
      i += j;
      continue;
    }

    // 3. Parameter ($rows)
    const param = PARAM_RE.exec(rest);
    if (param) {
      push("parameter", param[0]);
      i += param[0].length;
      continue;
    }

    // 4. Relationship type (:BY_DRIVER, :FOR_RACE) vs Node label (:Driver, :PitStop)
    if (rest[0] === ":") {
      const rel = REL_TYPE_RE.exec(rest);
      if (rel && rel[0].includes("_")) {
        push("rel", rel[0]);
        i += rel[0].length;
        continue;
      }
      const lbl = NODE_LABEL_RE.exec(rest);
      if (lbl) {
        push("label", lbl[0]);
        i += lbl[0].length;
        continue;
      }
    }

    // 5. Property access (.points, .positionOrder)
    if (rest[0] === ".") {
      const prop = PROP_KEY_RE.exec(rest);
      if (prop) {
        push("plain", ".");
        push("property", prop[1]);
        i += prop[0].length;
        continue;
      }
    }

    // 6. Numeric literal (not attached to identifier)
    if (/\d/.test(rest[0]) && (i === 0 || !/[A-Za-z0-9_]/.test(source[i - 1]))) {
      const num = NUM_RE.exec(rest);
      if (num) {
        push("number", num[0]);
        i += num[0].length;
        continue;
      }
    }

    // 7. Multi-word keywords (ORDER BY, STARTS WITH, IS NOT NULL)
    let matchedMulti = false;
    const upperRest = rest.toUpperCase();
    for (const kw of MULTI_WORD_KEYWORDS) {
      if (upperRest.startsWith(kw)) {
        const after = rest[kw.length];
        if (!after || !/[A-Za-z0-9_]/.test(after)) {
          push("keyword", rest.slice(0, kw.length));
          i += kw.length;
          matchedMulti = true;
          break;
        }
      }
    }
    if (matchedMulti) continue;

    // 8. Single-word keywords vs plain identifiers
    const word = WORD_RE.exec(rest);
    if (word) {
      const w = word[0];
      if (SINGLE_KEYWORDS.has(w.toUpperCase())) {
        push("keyword", w);
      } else {
        push("plain", w);
      }
      i += w.length;
      continue;
    }

    // 9. Any other single character (whitespace, brackets, operators)
    push("plain", rest[0]);
    i += 1;
  }

  return out;
}
