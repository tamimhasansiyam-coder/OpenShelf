
/*
 * OpenShelf License Verification Engine
 * Version: 2.1.0
 * Policy: Default Deny
 */

(() => {
  "use strict";

  const VERSION = "2.1.0";

  const APPROVED_SOURCES = new Set([
    "internet_archive",
    "gutenberg",
    "wikisource"
  ]);

  const BLOCKED_COLLECTIONS = new Set([
    "inlibrary",
    "printdisabled",
    "lendinglibrary",
    "cdl"
  ]);

  const VALID_LICENSES = new Set([
    "public_domain",
    "cc0",
    "cc_by",
    "cc_by_sa"
  ]);

  let registryPromise = null;

  function normalizeSource(value) {
    if (typeof value !== "string") return "";

    const source = value.trim().toLowerCase();

    const aliases = {
      "ia": "internet_archive",
      "archive.org": "internet_archive",
      "internet archive": "internet_archive",
      "project gutenberg": "gutenberg",
      "gutendex": "gutenberg",
      "bn.wikisource": "wikisource"
    };

    return aliases[source] || source;
  }

  function normalizeIdentifier(value) {
    if (typeof value !== "string") return "";

    return value.trim().normalize("NFC");
  }

  function deny(reason) {
    return {
      reader: false,
      save: false,
      link: true,
      badge: "Link only",
      reason,
      version: VERSION
    };
  }

  function validateApproval(record) {
    if (!record || typeof record !== "object") {
      return deny("Invalid rights record.");
    }

    if (record.decision !== "reader_approved") {
      return deny("Book has not been approved for Reader access.");
    }

    if (record.rights_verified !== true) {
      return deny("Copyright status is not verified.");
    }

    if (record.terms_verified !== true) {
      return deny("Source terms are not verified.");
    }

    if (!VALID_LICENSES.has(record.license)) {
      return deny("License is missing or not approved.");
    }

    if (record.reader_verified !== true) {
      return deny("Reader compatibility is not verified.");
    }

    if (
      record.attribution_required === true &&
      (
        typeof record.attribution !== "string" ||
        !record.attribution.trim()
      )
    ) {
      return deny("Required attribution is missing.");
    }

    if (
      record.license === "cc_by_sa" &&
      record.share_alike_compliant !== true
    ) {
      return deny("ShareAlike compliance is not verified.");
    }

    return {
      reader: true,
      save: record.save_allowed === true,
      link: true,
      badge: record.license,
      reason: "Rights record approved.",
      attribution: record.attribution || "",
      version: VERSION
    };
  }

  async function loadRegistry() {
    if (!registryPromise) {
      registryPromise = fetch("./rights-review.json", {
        cache: "no-store"
      }).then(response => {
        if (!response.ok) {
          throw new Error("Rights registry could not be loaded.");
        }

        return response.json();
      }).then(data => {
        if (!data || !Array.isArray(data.books)) {
          throw new Error("Invalid rights registry format.");
        }

        return data;
      }).catch(error => {
        registryPromise = null;
        throw error;
      });
    }

    return registryPromise;
  }

  async function evaluateBook(book) {
    if (!book || typeof book !== "object") {
      return deny("Invalid book record.");
    }

    const source = normalizeSource(book.source);
    const identifier = normalizeIdentifier(book.identifier);

    if (!APPROVED_SOURCES.has(source)) {
      return deny("Source is not approved.");
    }

    if (!identifier) {
      return deny("Missing exact source identifier.");
    }

    if (
      source === "internet_archive" &&
      book.restricted === true
    ) {
      return deny("Internet Archive restriction detected.");
    }

    if (
      source === "internet_archive" &&
      Array.isArray(book.collections)
    ) {
      const collections = book.collections.map(item =>
        String(item).trim().toLowerCase()
      );

      if (collections.some(item => BLOCKED_COLLECTIONS.has(item))) {
        return deny("Restricted lending collection detected.");
      }
    }

    let registry;

    try {
      registry = await loadRegistry();
    } catch (error) {
      return deny("Rights registry unavailable: " + error.message);
    }

    const approved = registry.books.find(item =>
      normalizeSource(item.source) === source &&
      normalizeIdentifier(item.identifier) === identifier
    );

    if (!approved) {
      return deny("Book is not in the rights registry.");
    }

    const result = validateApproval(approved);

    if (!result.reader) {
      return result;
    }

    return {
      ...result,
      source,
      identifier
    };
  }

  /*
   * Test-only API.
   * Uses isolated fixture data.
   * Does not modify production rights registry.
   */

  function evaluateFixture(book, fixtureRecords) {
    if (!Array.isArray(fixtureRecords)) {
      return deny("Invalid test fixture.");
    }

    if (!book || typeof book !== "object") {
      return deny("Invalid book record.");
    }

    const source = normalizeSource(book.source);
    const identifier = normalizeIdentifier(book.identifier);

    if (!APPROVED_SOURCES.has(source)) {
      return deny("Source is not approved.");
    }

    if (!identifier) {
      return deny("Missing exact source identifier.");
    }

    if (
      source === "internet_archive" &&
      book.restricted === true
    ) {
      return deny("Internet Archive restriction detected.");
    }

    if (
      source === "internet_archive" &&
      Array.isArray(book.collections) &&
      book.collections.some(item =>
        BLOCKED_COLLECTIONS.has(String(item).trim().toLowerCase())
      )
    ) {
      return deny("Restricted lending collection detected.");
    }

    const approved = fixtureRecords.find(item =>
      normalizeSource(item.source) === source &&
      normalizeIdentifier(item.identifier) === identifier
    );

    if (!approved) {
      return deny("Book is not in the test fixture.");
    }

    const result = validateApproval(approved);

    return {
      ...result,
      ...(result.reader ? { source, identifier } : {})
    };
  }

  window.OpenShelfLicense = Object.freeze({
    evaluateBook,
    getVersion: () => VERSION
  });

  window.OpenShelfLicenseTest = Object.freeze({
    evaluateFixture,
    getVersion: () => VERSION
  });

})();
