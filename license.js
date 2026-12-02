
/*
 * OpenShelf License Verification Engine
 * Version: 2.0.0
 * Policy: Default Deny
 */

(() => {
  "use strict";

  const VERSION = "2.0.0";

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
      });
    }

    return registryPromise;
  }

  async function evaluateBook(record) {
    if (!record || typeof record !== "object") {
      return deny("Invalid book record.");
    }

    const source = normalizeSource(record.source);
    const identifier = normalizeIdentifier(record.identifier);

    if (!APPROVED_SOURCES.has(source)) {
      return deny("Source is not approved.");
    }

    if (!identifier) {
      return deny("Missing exact source identifier.");
    }

    if (
      source === "internet_archive" &&
      record.restricted === true
    ) {
      return deny("Internet Archive restriction detected.");
    }

    if (
      source === "internet_archive" &&
      Array.isArray(record.collections)
    ) {
      const collections = record.collections.map(item =>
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

    if (approved.decision !== "reader_approved") {
      return deny("Book has not been approved for Reader access.");
    }

    if (approved.rights_verified !== true) {
      return deny("Copyright status is not verified.");
    }

    if (approved.terms_verified !== true) {
      return deny("Source terms are not verified.");
    }

    if (!VALID_LICENSES.has(approved.license)) {
      return deny("License is missing or not approved.");
    }

    if (approved.reader_verified !== true) {
      return deny("Reader compatibility is not verified.");
    }

    if (
      approved.attribution_required === true &&
      !String(approved.attribution || "").trim()
    ) {
      return deny("Required attribution is missing.");
    }

    if (
      approved.license === "cc_by_sa" &&
      approved.share_alike_compliant !== true
    ) {
      return deny("ShareAlike compliance is not verified.");
    }

    return {
      reader: true,
      save: approved.save_allowed === true,
      link: true,
      badge: approved.license,
      reason: "Rights record approved.",
      attribution: approved.attribution || "",
      source: source,
      identifier: identifier,
      version: VERSION
    };
  }

  window.OpenShelfLicense = Object.freeze({
    evaluateBook,
    getVersion: () => VERSION
  });

})();
