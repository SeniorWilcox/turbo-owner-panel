import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

function loadOwnerHelpersFromHtml() {
  const htmlPath = path.resolve(process.cwd(), "portal-owner/index.html");
  const html = fs.readFileSync(htmlPath, "utf8");
  const scriptMatches = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)];
  assert.ok(scriptMatches.length > 0, "Expected at least one <script> block in portal-owner/index.html");

  const combinedScript = scriptMatches.map((m) => m[1]).join("\n;\n");
  const sandbox = {
    console,
    URL,
    TextEncoder,
    window: {},
    document: {
      addEventListener: () => {},
      getElementById: () => null,
      querySelectorAll: () => [],
    },
    sessionStorage: {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    },
    fetch: async () => {
      throw new Error("fetch should not be called in unit test");
    },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(combinedScript, sandbox, { filename: "portal-owner/index.html" });

  for (const fnName of [
    "validateRejectNote",
    "buildProviderKindChangePrompt",
    "filterListings",
    "filterProfileChanges",
    "filterProviders",
    "canDeleteListing",
  ]) {
    assert.equal(typeof sandbox[fnName], "function", `Expected ${fnName} to be defined`);
  }
  return sandbox;
}

const {
  validateRejectNote,
  buildProviderKindChangePrompt,
  filterListings,
  filterProfileChanges,
  filterProviders,
  canDeleteListing,
} = loadOwnerHelpersFromHtml();

test("canDeleteListing for owner allows approved and rejected only", () => {
  assert.equal(canDeleteListing("approved", "owner"), true);
  assert.equal(canDeleteListing("rejected", "owner"), true);
  assert.equal(canDeleteListing("pending", "owner"), false);
  assert.equal(canDeleteListing("withdrawn", "owner"), false);
  assert.equal(canDeleteListing("unknown", "owner"), false);
});

test("canDeleteListing for provider allows approved, rejected, and withdrawn (never pending)", () => {
  assert.equal(canDeleteListing("approved", "provider"), true);
  assert.equal(canDeleteListing("rejected", "provider"), true);
  assert.equal(canDeleteListing("withdrawn", "provider"), true);
  assert.equal(canDeleteListing("pending", "provider"), false);
  assert.equal(canDeleteListing("unknown", "provider"), false);
});

test("reject-note rule enforces 3 to 500 characters after trimming", () => {
  assert.equal(validateRejectNote("").ok, false);
  assert.equal(validateRejectNote("  ").ok, false);
  assert.equal(validateRejectNote("ab").ok, false);
  assert.equal(validateRejectNote("  ab  ").ok, false);

  const minValid = validateRejectNote("  abc  ");
  assert.equal(minValid.ok, true);
  assert.equal(minValid.value, "abc");

  const maxValid = validateRejectNote("x".repeat(500));
  assert.equal(maxValid.ok, true);
  assert.equal(maxValid.value.length, 500);

  const tooLong = validateRejectNote("x".repeat(501));
  assert.equal(tooLong.ok, false);
});

test("provider kind change confirm rule requires confirmation and website check when switching to official", () => {
  const communityProvider = {
    id: "11111111-1111-1111-1111-111111111111",
    slug: "dw",
    display_name: "Deutsche Welle",
    website: "https://www.dw.com",
    kind: "community",
    active: true,
  };

  const toOfficial = buildProviderKindChangePrompt(communityProvider, "official");
  assert.equal(toOfficial.needed, true);
  assert.equal(toOfficial.requiresWebsiteCheck, true);
  assert.ok(toOfficial.reminder.includes("https://www.dw.com"));

  const officialProvider = { ...communityProvider, kind: "official" };
  const toCommunity = buildProviderKindChangePrompt(officialProvider, "community");
  assert.equal(toCommunity.needed, true);
  assert.equal(toCommunity.requiresWebsiteCheck, false);
  assert.equal(toCommunity.reminder, "");

  const noOp = buildProviderKindChangePrompt(officialProvider, "official");
  assert.equal(noOp.needed, false);
});

test("filterListings filters by channel name, channel_key, provider display name, or provider slug", () => {
  const rows = [
    {
      id: "1",
      channel_key: "dw/dw-english",
      data: {
        channel: { name: "DW English" },
        provider: { id: "dw", name: "Deutsche Welle" },
      },
    },
    {
      id: "2",
      channel_key: "nasa/nasa-uhd",
      data: {
        channel: { name: "NASA TV UHD" },
        provider: { id: "nasa-gov", name: "National Aeronautics and Space Administration" },
      },
    },
  ];

  assert.equal(filterListings(rows, "").length, 2);
  assert.equal(filterListings(rows, "   ").length, 2);
  assert.equal(filterListings(rows, "  dw english  ").length, 1);
  assert.equal(filterListings(rows, "NASA-GOV")[0].id, "2");
  assert.equal(filterListings(rows, "dw/dw-english")[0].id, "1");
  assert.deepEqual(filterListings(rows, "nonexistent-channel"), []);

  const paddedOver100 = "   " + "z".repeat(120) + "   ";
  assert.deepEqual(filterListings(rows, paddedOver100), []);

  const rowsWithLongSlug = [
    {
      id: "3",
      channel_key: "slug/test",
      data: {
        channel: { name: "Test Channel" },
        provider: { id: "a".repeat(100) + "b", name: "Slug Test" },
      },
    },
  ];
  // A 101-character query is cut to 100 characters, which still appear in the slug.
  assert.equal(filterListings(rowsWithLongSlug, "a".repeat(100) + "b").length, 1);
  assert.equal(filterListings(rowsWithLongSlug, "   " + "a".repeat(100) + "   ").length, 1);
});

test("filterProfileChanges filters by provider display name, slug, requested display_name, or review_note", () => {
  const rows = [
    {
      id: "c1",
      provider_id: "p1",
      provider_display_name: "Channel One",
      provider_slug: "ch-one",
      display_name: "Channel One HD",
      review_note: null,
    },
    {
      id: "c2",
      provider_id: "p2",
      provider_display_name: "Metro Broadcast",
      provider_slug: "metro-tv",
      display_name: "Metro Broadcast",
      review_note: "Logo contrast too low on dark background",
    },
  ];

  assert.equal(filterProfileChanges(rows, "").length, 2);
  assert.equal(filterProfileChanges(rows, "  CH-ONE  ")[0].id, "c1");
  assert.equal(filterProfileChanges(rows, "metro-tv")[0].id, "c2");
  assert.equal(filterProfileChanges(rows, "CONTRAST TOO LOW")[0].id, "c2");
  assert.deepEqual(filterProfileChanges(rows, "no-match-here"), []);
  assert.equal(filterProfileChanges(rows, "   " + "Metro Broadcast".padEnd(115, " ") + "   ")[0].id, "c2");
});

test("filterProviders filters by display_name, slug, website, or kind", () => {
  const rows = [
    {
      id: "1",
      display_name: "Deutsche Welle",
      slug: "dw",
      website: "https://www.dw.com",
      kind: "official",
    },
    {
      id: "2",
      display_name: "Indie Stream Collective",
      slug: "indie-collective",
      website: "https://indie.example.org",
      kind: "community",
    },
  ];

  assert.equal(filterProviders(rows, "").length, 2);
  assert.equal(filterProviders(rows, "  DEUTSCHE WELLE  ")[0].id, "1");
  assert.equal(filterProviders(rows, "INDIE-COLLECTIVE")[0].id, "2");
  assert.equal(filterProviders(rows, "indie.example.org")[0].id, "2");
  assert.equal(filterProviders(rows, "OFFICIAL")[0].id, "1");
  assert.deepEqual(filterProviders(rows, "missing-provider"), []);
  assert.equal(filterProviders(rows, "  " + "community".padEnd(110, " ") + "  ")[0].id, "2");
});
