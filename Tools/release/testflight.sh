#!/bin/zsh
# Archives the iOS app, signed by the Lively developer team, and uploads it to TestFlight.
#
#   Tools/release/testflight.sh              # archive + upload (team JYM7F5DWS2)
#   Tools/release/testflight.sh --no-upload  # archive + export only
#
# Uses automatic signing with an Apple ID signed into Xcode that can access the team.
# Without one (CI), set ASC_KEY_PATH, ASC_KEY_ID and ASC_ISSUER_ID to an App Store
# Connect API key with the Admin role, which Xcode needs to manage signing.
# The first run registers the hk.cautela.lively App ID. The App Store Connect app
# record must exist before the upload step.
set -euo pipefail

LIVELY_TEAM_ID="${LIVELY_TEAM_ID:-JYM7F5DWS2}"  # Lively
ROOT="${0:A:h:h:h}"
OUT="${LIVELY_RELEASE_DIR:-$ROOT/build/release}"
# Build numbers must increase on every upload; a UTC timestamp always does.
BUILD_NUMBER="${LIVELY_BUILD_NUMBER:-$(date -u +%Y%m%d%H%M)}"
ARCHIVE="$OUT/Lively-$BUILD_NUMBER.xcarchive"
UPLOAD=1
[[ "${1:-}" == "--no-upload" ]] && UPLOAD=0

AUTH=()
if [[ -n "${ASC_KEY_PATH:-}" ]]; then
  AUTH=(-authenticationKeyPath "$ASC_KEY_PATH" -authenticationKeyID "${ASC_KEY_ID:?}" -authenticationKeyIssuerID "${ASC_ISSUER_ID:?}")
fi

PROJECT_ARGS=(-project "$ROOT/Lively.xcodeproj" -scheme Lively -configuration Release -destination 'generic/platform=iOS')
VERSION_ARGS=()
if (( UPLOAD )) && [[ -n "${ASC_KEY_PATH:-}" ]]; then
  marketing_version="$(xcodebuild "${PROJECT_ARGS[@]}" -showBuildSettings -json | node "$ROOT/Tools/release/testflight-version.mjs")"
  VERSION_ARGS=("MARKETING_VERSION=$marketing_version")
  echo "Using iOS marketing version $marketing_version"
fi

mkdir -p "$OUT"
# Do not provision a development identity on each ephemeral runner. An ad hoc
# signature preserves target entitlements for App Store distribution signing.
echo "Archiving build $BUILD_NUMBER for team $LIVELY_TEAM_ID…"
xcodebuild archive \
  "${PROJECT_ARGS[@]}" "${VERSION_ARGS[@]}" \
  -archivePath "$ARCHIVE" \
  DEVELOPMENT_TEAM="$LIVELY_TEAM_ID" \
  CODE_SIGN_STYLE=Manual CODE_SIGN_IDENTITY=- AD_HOC_CODE_SIGNING_ALLOWED=YES \
  PROVISIONING_PROFILE_REQUIRED=NO PROVISIONING_PROFILE_SUPPORTED=NO \
  CURRENT_PROJECT_VERSION="$BUILD_NUMBER" \
  > "$OUT/archive-$BUILD_NUMBER.log" 2>&1 \
  || { grep -E "error:|Signing|provision" "$OUT/archive-$BUILD_NUMBER.log" | tail -20; tail -15 "$OUT/archive-$BUILD_NUMBER.log"; echo "Archive failed; full log: $OUT/archive-$BUILD_NUMBER.log" >&2; exit 1; }

DESTINATION=export
(( UPLOAD )) && DESTINATION=upload
cat > "$OUT/ExportOptions.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>$DESTINATION</string>
  <key>teamID</key><string>$LIVELY_TEAM_ID</string>
  <key>signingStyle</key><string>automatic</string>
  <key>uploadSymbols</key><true/>
  <key>manageAppVersionAndBuildNumber</key><false/>
  <key>testFlightInternalTestingOnly</key><false/>
</dict>
</plist>
EOF

echo "Exporting ($DESTINATION)…"
xcodebuild -exportArchive \
  -archivePath "$ARCHIVE" \
  -exportOptionsPlist "$OUT/ExportOptions.plist" \
  -exportPath "$OUT/export-$BUILD_NUMBER" \
  -allowProvisioningUpdates "${AUTH[@]}"

if (( UPLOAD )); then
  echo "Uploaded build $BUILD_NUMBER. It appears in App Store Connect › TestFlight after processing (usually 5–15 min)."
else
  echo "Exported to $OUT/export-$BUILD_NUMBER"
fi
