import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { call, findApp } from "./app-store-connect.mjs";

const editableStates = new Set(["PREPARE_FOR_SUBMISSION", "READY_FOR_REVIEW", "DEVELOPER_REJECTED", "REJECTED", "METADATA_REJECTED", "INVALID_BINARY"]);

function components(version) {
  if (!/^\d+(?:\.\d+){0,2}$/.test(version)) throw new Error(`Invalid marketing version: ${version}`);
  const [major, minor = 0, patch = 0] = version.split(".").map(Number);
  return [major, minor, patch];
}

export function uploadVersion(projectVersion, versions) {
  let version = projectVersion;
  let selected = components(version);
  for (const { attributes } of versions) {
    const candidate = components(attributes.versionString);
    const editable = editableStates.has(attributes.appVersionState);
    if (!editable) candidate[2]++;
    const difference = candidate.findIndex((value, index) => value !== selected[index]);
    if ((difference < 0 && editable) || (difference >= 0 && candidate[difference] > selected[difference])) {
      selected = candidate;
      version = editable ? attributes.versionString : candidate.join(".");
    }
  }
  return version;
}

export async function resolveVersion(settings) {
  const appSettings = settings.find(entry => entry.target === "Lively")?.buildSettings;
  if (!appSettings?.MARKETING_VERSION || !appSettings.PRODUCT_BUNDLE_IDENTIFIER) {
    throw new Error("Missing Lively Release build settings.");
  }
  const app = await findApp(appSettings.PRODUCT_BUNDLE_IDENTIFIER);
  let path = `/v1/apps/${app.id}/appStoreVersions?filter[platform]=IOS&fields[appStoreVersions]=versionString,appVersionState&limit=50`;
  const versions = [];
  while (path) {
    const { body } = await call("GET", path);
    versions.push(...body.data);
    path = body.links?.next;
  }
  return uploadVersion(appSettings.MARKETING_VERSION, versions);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(await resolveVersion(JSON.parse(readFileSync(0, "utf8"))));
}
