import test from "node:test";
import assert from "node:assert/strict";

import {
  clean,
  parseCSV,
  titleEvidence,
  authorMatch,
  languageMatch,
  classify
} from "../openshelf-engine.mjs";

test("clean preserves Bengali vowel signs and normalizes Unicode", () => {
  assert.equal(clean("  বাংলা\u200b বই  "), "বাংলা বই");
  assert.equal(clean("Ｆｕｌｌ－ｗｉｄｔｈ"), "full width");
});

test("clean removes punctuation without breaking Bengali words", () => {
  assert.equal(clean("রবীন্দ্রনাথ—ঠাকুর!"), "রবীন্দ্রনাথ ঠাকুর");
});

test("titleEvidence identifies exact titles", () => {
  assert.deepEqual(
    titleEvidence(["Pride and Prejudice"], "Pride and Prejudice"),
    { score: 1, level: "exact", reason: "exact_title" }
  );
});

test("titleEvidence recognizes a main title before a subtitle", () => {
  assert.equal(
    titleEvidence(["The Republic"], "The Republic: A Study in Justice").reason,
    "main_title_match"
  );
});

test("titleEvidence does not treat a lone shared word as a strong match", () => {
  assert.equal(titleEvidence(["Pride"], "Pride and Prejudice").level, "weak");
});

test("authorMatch accepts exact same-script author names", () => {
  assert.equal(authorMatch("রবীন্দ্রনাথ ঠাকুর", "রবীন্দ্রনাথ ঠাকুর"), "match");
  assert.equal(authorMatch("Jane Austen", "Jane Austen"), "match");
});

test("authorMatch marks cross-script names as unverifiable, not mismatch", () => {
  assert.equal(authorMatch("রবীন্দ্রনাথ ঠাকুর", "Rabindranath Tagore"), "unverifiable");
});

test("authorMatch rejects clearly different same-script authors", () => {
  assert.equal(authorMatch("Jane Austen", "Charles Dickens"), "mismatch");
});

test("languageMatch handles ISO codes and language names", () => {
  assert.equal(languageMatch("bn", "Bengali"), "match");
  assert.equal(languageMatch("eng", "en"), "match");
  assert.equal(languageMatch("bn", "en"), "mismatch");
  assert.equal(languageMatch("xx", "yy"), "unknown");
});

test("classify rejects a known language mismatch", () => {
  const result = classify(
    { title: "Pride and Prejudice", author: "Jane Austen", language: "en" },
    { title: "Pride and Prejudice", author: "Jane Austen", language: "fr" }
  );
  assert.equal(result.quality, "reject");
  assert.ok(result.reasons.includes("known_language_mismatch"));
});

test("classify rejects a known author mismatch", () => {
  const result = classify(
    { title: "Pride and Prejudice", author: "Jane Austen", language: "en" },
    { title: "Pride and Prejudice", author: "Charles Dickens", language: "en" }
  );
  assert.equal(result.quality, "reject");
  assert.ok(result.reasons.includes("known_author_mismatch"));
});

test("classify marks exact title, author and language evidence as strong", () => {
  const result = classify(
    { title: "Pride and Prejudice", author: "Jane Austen", language: "en" },
    { title: "Pride and Prejudice", author: "Jane Austen", language: "eng" }
  );
  assert.equal(result.quality, "strong");
  assert.equal(result.score, 100);
});

test("classify does not promote a substring-only title to strong", () => {
  const result = classify(
    { title: "Pride", author: "Jane Austen", language: "en" },
    { title: "Pride and Prejudice", author: "Jane Austen", language: "en" }
  );
  assert.notEqual(result.quality, "strong");
});

test("parseCSV handles BOM, CRLF, commas and escaped quotes", () => {
  const csv = '\uFEFFtitle,author,language\r\n"Book, One","A ""Quoted"" Author",en\r\nবাংলা,লেখক,bn\r\n';
  assert.deepEqual(parseCSV(csv), [
    { title: "Book, One", author: 'A "Quoted" Author', language: "en" },
    { title: "বাংলা", author: "লেখক", language: "bn" }
  ]);
});

test("parseCSV ignores empty rows and fills missing trailing cells", () => {
  assert.deepEqual(parseCSV("title,author,language\nBook,Writer,en\n\nOther,Author\n"), [
    { title: "Book", author: "Writer", language: "en" },
    { title: "Other", author: "Author", language: "" }
  ]);
});
