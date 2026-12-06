import test from "node:test";
import assert from "node:assert/strict";

import {
  clean,
  parseCSV,
  titleEvidence,
  authorMatch,
  languageMatch,
  classify
} from "./openshelf-engine.mjs";

test("Bengali normalization preserves vowel signs and hasanta", () => {
  assert.equal(clean("বাংলা ভাষা"), "বাংলা ভাষা");
  assert.equal(clean("গীতাঞ্জলি"), "গীতাঞ্জলি");
});

test("CSV parser handles quoted commas, escaped quotes and multiline fields", () => {
  const rows = parseCSV(
    "title,author,notes\n" +
    '"A, B","Doe, Jane","line 1\nline 2"\n' +
    '"He said ""yes""",X,ok\n'
  );

  assert.equal(rows.length, 2);
  assert.equal(rows[0].title, "A, B");
  assert.equal(rows[0].author, "Doe, Jane");
  assert.equal(rows[0].notes, "line 1\nline 2");
  assert.equal(rows[1].title, 'He said "yes"');
});

test("title matching accepts exact title and declared Latin aliases", () => {
  assert.equal(
    titleEvidence(
      ["গীতাঞ্জলি", "Gitanjali"],
      "Gitanjali"
    ).level,
    "exact"
  );
});

test("cross-script author comparison is unverifiable, not mismatch", () => {
  assert.equal(
    authorMatch(
      "রবীন্দ্রনাথ ঠাকুর",
      "Rabindranath Tagore"
    ),
    "unverifiable"
  );
});

test("known language mismatch rejects a candidate", () => {
  const result = classify(
    {
      title: "Pride and Prejudice",
      author: "Jane Austen",
      language: "en"
    },
    {
      title: "Pride and Prejudice",
      author: "Jane Austen",
      language: "fr"
    }
  );

  assert.equal(result.quality, "reject");

  assert.ok(
    result.reasons.includes("known_language_mismatch")
  );
});

test("metadata matching never approves reader access or rights", () => {
  const result = classify(
    {
      title: "Robinson Crusoe",
      author: "Daniel Defoe",
      language: "en"
    },
    {
      title: "Robinson Crusoe",
      author: "Daniel Defoe",
      language: "en"
    }
  );

  assert.equal(result.quality, "strong");
  assert.equal("reader_approved" in result, false);
});

test("Latin language identifiers are recognized correctly", () => {
  assert.equal(languageMatch("la", "lat"), "match");
  assert.equal(languageMatch("latin", "la"), "match");
});
