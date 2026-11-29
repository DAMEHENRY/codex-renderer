/**
 * Tests for the DeepSeek catalog, effort, and credential parsing helpers.
 * Run: npm test
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const esbuild = require("esbuild");

const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "codex-renderer-deepseek-test-"));
const outfile = path.join(temporary, "deepseek-models.cjs");
esbuild.buildSync({
  entryPoints: [path.join(__dirname, "../deepseek-models.ts")],
  outfile,
  bundle: true,
  platform: "node",
  format: "cjs",
});

const {
  DEFAULT_DEEPSEEK_EFFORT,
  DEEPSEEK_ACCOUNT_PROVIDER,
  compareVersions,
  encodeDeepSeekModel,
  extractDeepSeekAccountToken,
  findDeepSeekModel,
  getBuiltinDeepSeekCatalog,
  getDeepSeekEffortIds,
  getDeepSeekEffortLabel,
  getDeepSeekEffortOptions,
  isDeepSeekModelValue,
  isVersionAtLeast,
  normalizeDeepSeekCatalog,
  parseDeepSeekListing,
  parseDeepSeekModelValue,
} = require(outfile);

let passed = 0;
let failed = 0;
function assertTrue(condition, label) {
  if (condition) passed += 1;
  else {
    failed += 1;
    console.error(`FAIL: ${label}`);
  }
}
function assertEqual(actual, expected, label) {
  try {
    assert.deepEqual(actual, expected);
    passed += 1;
  } catch {
    failed += 1;
    console.error(`FAIL: ${label} (actual ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)})`);
  }
}

/* Composer value encoding ------------------------------------------------ */

const encoded = encodeDeepSeekModel("deepseek-account", "deepseek-v4-pro");
assertEqual(encoded, "deepseek:deepseek-account/deepseek-v4-pro", "DeepSeek values are prefixed and encode the route");
assertTrue(isDeepSeekModelValue(encoded), "encoded DeepSeek value is recognized");
assertEqual(parseDeepSeekModelValue(encoded), { provider: "deepseek-account", model: "deepseek-v4-pro" }, "DeepSeek value parses back to its route");
assertTrue(!isDeepSeekModelValue("gpt-6.1-terra"), "ChatGPT slugs are not DeepSeek values");
assertEqual(parseDeepSeekModelValue("gpt-6.1-terra"), null, "ChatGPT slugs parse to null");
assertEqual(parseDeepSeekModelValue("deepseek:broken"), null, "malformed DeepSeek values parse to null");

/* Effort mapping -------------------------------------------------------- */

assertEqual(getDeepSeekEffortIds(), ["off", "low", "high", "max"], "DeepSeek exposes Off, Low, High, Max");
assertEqual(getDeepSeekEffortLabel("max"), "Max", "effort labels match the DeepSeek client");
assertEqual(DEFAULT_DEEPSEEK_EFFORT, "high", "DeepSeek defaults to High");
assertEqual(getDeepSeekEffortOptions()[0], { id: "off", label: "Off" }, "effort options carry id and label");

/* Version gating -------------------------------------------------------- */

assertEqual(compareVersions("0.2.0", "0.2.0-rc.1"), 1, "a release sorts above its prerelease");
assertEqual(compareVersions("0.2.0-rc.1", "0.2.0-alpha.2"), 1, "prerelease tags compare in semver order");
assertEqual(compareVersions("0.2.2-rc.5", "0.2.2-rc.5"), 0, "identical versions compare equal");
assertEqual(compareVersions("1.0.0", "not-a-version"), null, "unparseable versions are rejected");
assertTrue(isVersionAtLeast("0.2.2-rc.5", "0.2.0-rc.9"), "a newer prerelease satisfies an older prerelease minimum");
assertTrue(!isVersionAtLeast("0.2.1-alpha.2", "0.2.1"), "a prerelease does not satisfy its own release minimum");

/* Account listing ------------------------------------------------------- */

const listing = {
  object: "list",
  data: [
    {
      id: "deepseek-flash",
      name: "DeepSeek-V4.1-Flash",
      context_window: 1048576,
      input_modalities: ["text", "image"],
    },
    {
      id: "deepseek-v4-pro",
      name: "DeepSeek-V4-Pro",
      description: "Stronger reasoning.",
      input_modalities: ["text"],
    },
    {
      id: "deepseek-next",
      name: "DeepSeek-Next",
      client_requirements: { "deepseek-harness": { min_version: "0.3.0" } },
    },
    {
      id: "deepseek-early",
      name: "DeepSeek-Early",
      client_requirements: { "deepseek-harness": { min_version: "0.2.0-rc.9" } },
    },
    { id: "unknown-model", name: "Unknown" },
    { id: "deepseek-flash", name: "Duplicate" },
  ],
};

const parsed = parseDeepSeekListing(listing, "0.2.2-rc.5");
assertEqual(parsed.map((entry) => entry.model), ["deepseek-flash", "deepseek-v4-pro", "deepseek-early"], "listing applies version gating, built-in fallback and de-duplication");
assertEqual(parsed[0].displayName, "DeepSeek-V4.1-Flash", "listing names are preserved");
assertEqual(parsed[0].inputModalities, ["text", "image"], "image capability comes from the listing");
assertEqual(parsed[1].inputModalities, ["text"], "text-only models keep their modality");
assertEqual(parsed[0].provider, DEEPSEEK_ACCOUNT_PROVIDER, "listing entries use the account route");
assertEqual(findDeepSeekModel(parsed, "deepseek-account", "deepseek-v4-pro")?.displayName, "DeepSeek-V4-Pro", "catalog lookup finds a model");

const gatedOut = parseDeepSeekListing(
  { data: [{ id: "deepseek-next", client_requirements: { "deepseek-harness": { min_version: "9.0.0" } } }] },
  "0.2.2-rc.5",
);
assertEqual(gatedOut.map((entry) => entry.model), ["deepseek-flash", "deepseek-v4-pro"], "an empty gated listing falls back to bundled models");

assertEqual(getBuiltinDeepSeekCatalog().map((entry) => entry.model), ["deepseek-flash", "deepseek-v4-pro"], "bundled catalog mirrors the Harness built-ins");

/* Settings normalization ------------------------------------------------- */

assertEqual(normalizeDeepSeekCatalog(null).length, 2, "missing settings fall back to bundled models");
assertEqual(
  normalizeDeepSeekCatalog([{ provider: "deepseek-account", model: "x", inputModalities: ["text"], extra: true }])[0].displayName,
  "x",
  "incomplete catalog entries get safe display defaults",
);
assertEqual(normalizeDeepSeekCatalog([{ nope: true }]).length, 2, "invalid catalog entries are dropped");

/* Credential document ---------------------------------------------------- */

const credentials = `version: 1
records:
  client-connection/browser-session:
    kind: grant
    payload:
      version: 1
      secret: browser-secret
  deepseek-account-platform/default:
    kind: grant
    payload:
      version: 1
      token: account-token-value
      issuer: https://platform.deepseek.com
`;
assertEqual(extractDeepSeekAccountToken(credentials), "account-token-value", "the account token is read from its record");
assertEqual(extractDeepSeekAccountToken(`records:\n  deepseek-account-platform/default:\n    payload:\n      token: "quoted-token"\n`), "quoted-token", "quoted YAML tokens are unquoted");
assertEqual(extractDeepSeekAccountToken("records:\n  other/default:\n    payload:\n      token: nope\n"), null, "tokens from other records are ignored");
assertEqual(extractDeepSeekAccountToken(""), null, "a missing credential document yields no token");

console.log(`${failed === 0 ? "PASS" : "FAIL"}: DeepSeek catalog, effort mapping, version gating, and credential parsing (${passed} checks)`);
fs.rmSync(temporary, { recursive: true, force: true });
if (failed > 0) process.exitCode = 1;
