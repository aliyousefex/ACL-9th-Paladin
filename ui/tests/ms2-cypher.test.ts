import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { Milestone2File } from "../src/lib/knowledgeGraph.ts";
import { tokenizeCypher } from "../src/features/ms2/cypher.ts";

const ms2File = JSON.parse(readFileSync(new URL("../public/data/graph/milestone2.json", import.meta.url), "utf8")) as Milestone2File;

test("cypher tokenizer: round-trips all five Milestone 2 queries verbatim and classifies tokens", () => {
  assert.equal(ms2File.questions.length, 5);

  for (const q of ms2File.questions) {
    const tokens = tokenizeCypher(q.cypher);
    assert.equal(
      tokens.map((t) => t.text).join(""),
      q.cypher,
      `Query ${q.number} round-trips identically`,
    );
    assert.ok(tokens.some((t) => t.kind === "keyword" && t.text === "MATCH"), `Q${q.number} has MATCH keyword`);
    assert.ok(tokens.some((t) => t.kind === "label"), `Q${q.number} has node label`);
    assert.ok(tokens.some((t) => t.kind === "rel"), `Q${q.number} has relationship type`);
    assert.ok(tokens.some((t) => t.kind === "property"), `Q${q.number} has property key`);
  }

  // Additional fixture for parameters, comments, strings, and numbers
  const sample = "// batch load\nUNWIND $rows AS row\nMERGE (d:Driver {driverId: 832})\nSET d.surname = 'Sainz'";
  const sampleTokens = tokenizeCypher(sample);
  assert.equal(sampleTokens.map((t) => t.text).join(""), sample);
  assert.ok(sampleTokens.some((t) => t.kind === "comment" && t.text === "// batch load"));
  assert.ok(sampleTokens.some((t) => t.kind === "parameter" && t.text === "$rows"));
  assert.ok(sampleTokens.some((t) => t.kind === "label" && t.text === ":Driver"));
  assert.ok(sampleTokens.some((t) => t.kind === "number" && t.text === "832"));
  assert.ok(sampleTokens.some((t) => t.kind === "property" && t.text === "surname"));
  assert.ok(sampleTokens.some((t) => t.kind === "string" && t.text === "'Sainz'"));
});
