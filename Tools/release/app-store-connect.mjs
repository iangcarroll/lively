import { createSign } from "node:crypto";
import { readFileSync } from "node:fs";

const API = "https://api.appstoreconnect.apple.com";

const base64url = (value) => Buffer.from(value).toString("base64url");

/** Tokens last 20 minutes at most, so each request signs a fresh one. */
function token() {
  const { ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_P8 } = process.env;
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: "ES256", kid: ASC_KEY_ID, typ: "JWT" };
  const claims = { iss: ASC_ISSUER_ID, iat: now, exp: now + 600, aud: "appstoreconnect-v1" };
  const unsigned = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(claims))}`;
  const key = ASC_KEY_P8 || readFileSync(process.env.ASC_KEY_PATH);
  const signature = createSign("SHA256").update(unsigned).sign({ key, dsaEncoding: "ieee-p1363" }).toString("base64url");
  return `${unsigned}.${signature}`;
}

export async function call(method, path, body, accept = []) {
  const url = new URL(path, API);
  if (url.origin !== API) throw new Error("Unexpected App Store Connect pagination URL.");
  const response = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${token()}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  if (!response.ok && !accept.includes(response.status)) {
    throw new Error(`${method} ${path}: HTTP ${response.status} ${text}`);
  }
  return { status: response.status, body: text ? JSON.parse(text) : {} };
}

export async function findApp(bundleID) {
  const apps = await call("GET", `/v1/apps?filter[bundleId]=${encodeURIComponent(bundleID)}`);
  const app = apps.body.data.find((entry) => entry.attributes.bundleId === bundleID);
  if (!app) throw new Error(`No App Store Connect app has the bundle ID ${bundleID}.`);
  return app;
}
