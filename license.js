
/*
 * OpenShelf License Verification Engine
 * Version: 1.0.0
 *
 * Default policy: DENY
 * No automatic permission based on source metadata.
 */

(() => {
  "use strict";

  const VERSION = "1.0.0";

  const APPROVED_SOURCES = new Set([
    "internet_archive",
    "gutenberg",
    "wikisource"
  ]);

  // Explicitly verified records only.
  // Add entries only after manual rights and terms verification.
  const VERIFIED_ALLOWLIST = Object.freeze({
    internet_archive: Object.freeze([]),
    gutenberg: Object.freeze([]),
    wikisource: Object.freeze([])
  });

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

  function normalizeIdentifier(value) {
    if (typeof value !== "string") return "";

    return value
      .trim()
      .normalize("NFC");
  }

  function normalizeSource(value) {
    if (typeof value !== "string") return "";

    const source = value.trim().toLowerCase();

    const aliases = {
      "ia": "internet_archive",
      "archive.org": "internet_archive",
      "internet archive": "internet_archive",
      "project gutenberg": "gutenberg",
      "gutendex": "gutenberg",
      "wikisource": "wikisource",
      "bn.wikisource": "wikisource"
    };

    return aliases[source] || source;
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

  function evaluateBook(record) {
    if (!record || typeof record !== "object") {
      return deny("Invalid book record.");
    }

    const source = normalizeSource(record.source);
    const identifier = normalizeIdentifier(record.identifier);

    if (!APPROVED_SOURCES.has(source)) {
      return deny("Source is not approved for Reader access.");
    }

    if (!identifier) {
      return deny("Missing exact source identifier.");
    }

    if (
      source === "internet_archive" &&
      Array.isArray(record.collections)
    ) {
      const collections = record.collections.map(item =>
        String(item).trim().toLowerCase()
      );

      if (collections.some(item => BLOCKED_COLLECTIONS.has(item))) {
        return deny("Borrowing or restricted collection detected.");
      }
    }

    if (
      source === "internet_archive" &&
      record.restricted === true
    ) {
      return deny("Internet Archive access restriction detected.");
    }

    const approved = VERIFIED_ALLOWLIST[source].find(
      item => item.identifier === identifier
    );

    if (!approved) {
      return deny("Book is not in the manually verified allowlist.");
    }

    if (approved.rightsVerified !== true) {
      return deny("Copyright status has not been verified.");
    }

    if (approved.termsVerified !== true) {
      return deny("Source terms have not been verified.");
    }

    if (!VALID_LICENSES.has(approved.license)) {
      return deny("License is missing or not approved.");
    }

    if (approved.attributionRequired && !approved.attribution) {
      return deny("Required attribution is missing.");
    }

    if (
      approved.license === "cc_by_sa" &&
      approved.shareAlikeCompliant !== true
    ) {
      return deny("ShareAlike compliance has not been verified.");
    }

    if (
      approved.readerVerified !== true
    ) {
      return deny("Reader compatibility has not been verified.");
    }

    return {
      reader: true,
      save: approved.saveAllowed === true,
      link: true,
      badge: approved.license,
      reason: "Manually verified and approved.",
      attribution: approved.attribution || "",
      version: VERSION
    };
  }

  function getVersion() {
    return VERSION;
  }

  window.OpenShelfLicense = Object.freeze({
    evaluateBook,
    getVersion
  });

})();
