import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { test } from "node:test";
import { resolveVersion, uploadVersion } from "../release/testflight-version.mjs";

const version = (versionString, appVersionState) => ({ attributes: { versionString, appVersionState } });

test("uploads advance after submission and keep the same train through approval", () => {
  for (const state of ["WAITING_FOR_REVIEW", "IN_REVIEW", "PENDING_DEVELOPER_RELEASE", "READY_FOR_DISTRIBUTION"]) {
    const store = [version("0.1.9", state), version("0.1.8", "READY_FOR_DISTRIBUTION")];
    assert.equal(uploadVersion("0.1.9", store), "0.1.10");
    assert.equal(uploadVersion("0.1.9", store.reverse()), "0.1.10");
    assert.equal(uploadVersion("1.0", store), "1.0");
  }
});

test("reuses editable versions and honors the project minimum for new apps", () => {
  assert.equal(uploadVersion("1.0", []), "1.0");
  for (const state of ["PREPARE_FOR_SUBMISSION", "READY_FOR_REVIEW", "REJECTED", "DEVELOPER_REJECTED"]) {
    assert.equal(uploadVersion("1.1.0", [version("1.1", state)]), "1.1");
    assert.equal(uploadVersion("1.1", [version("1.0", "READY_FOR_DISTRIBUTION"), version("1.1.1", state)]), "1.1.1");
  }
  assert.throws(() => uploadVersion("1.2-beta", []), /Invalid marketing version/);
});

test("reads the app's Release settings and all iOS version pages", async (t) => {
  const key = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey;
  const previousKey = process.env.ASC_KEY_P8;
  process.env.ASC_KEY_P8 = key.export({ type: "pkcs8", format: "pem" });
  t.after(() => {
    if (previousKey === undefined) delete process.env.ASC_KEY_P8;
    else process.env.ASC_KEY_P8 = previousKey;
  });
  const bundle = "example.lively";
  const next = "https://api.appstoreconnect.apple.com/v1/apps/42/appStoreVersions?cursor=next";
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    requests.push(url);
    assert.equal(options.method, "GET");
    if (url.pathname === "/v1/apps") {
      assert.equal(url.searchParams.get("filter[bundleId]"), bundle);
      return Response.json({ data: [{ id: "42", attributes: { bundleId: bundle } }] });
    }
    if (url.href === next) return Response.json({ data: [version("2.10", "IN_REVIEW")] });
    assert.equal(url.pathname, "/v1/apps/42/appStoreVersions");
    assert.equal(url.searchParams.get("filter[platform]"), "IOS");
    return Response.json({ data: [version("2.9", "READY_FOR_DISTRIBUTION")], links: { next } });
  });
  const settings = [
    { target: "LivelyWidgets", buildSettings: {} },
    { target: "Lively", buildSettings: { MARKETING_VERSION: "2.0", PRODUCT_BUNDLE_IDENTIFIER: bundle } },
  ];
  assert.equal(await resolveVersion(settings), "2.10.1");
  assert.equal(requests.length, 3);
  await assert.rejects(resolveVersion(settings.slice(0, 1)), /Missing Lively Release/);
});
