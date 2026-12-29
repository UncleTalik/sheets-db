const TOKEN_CACHE_MAX_SEC_ = 3600;
const TOKEN_CACHE_MARGIN_SEC_ = 60;
const TOKEN_CACHE_MIN_TTL_SEC_ = 60;

/**
 * Verifies a Google ID token via the tokeninfo endpoint, checks audience,
 * email verification status, and allowlist membership. Only the tokeninfo
 * response is cached: every check below runs on every request, so removing
 * someone from `_allowlist` takes effect at once.
 * Returns { email, name } on success; throws AppError on failure.
 */
function verifyAuth(idToken) {
  if (!idToken || typeof idToken !== "string") {
    throw appError("unauthorized", "missing idToken");
  }

  const expectedAud = PropertiesService.getScriptProperties().getProperty("OAUTH_CLIENT_ID");
  if (!expectedAud) {
    throw appError("misconfigured", "OAUTH_CLIENT_ID script property not set");
  }

  const claims = getTokenClaims_(idToken);

  // aud must match our OAuth client
  if (claims.aud !== expectedAud) {
    throw appError("unauthorized", "audience mismatch");
  }
  // iss must be Google
  if (claims.iss !== "https://accounts.google.com" && claims.iss !== "accounts.google.com") {
    throw appError("unauthorized", "bad issuer");
  }
  // not expired (tokeninfo returns "exp" in seconds as a string)
  const nowSec = Math.floor(Date.now() / 1000);
  if (claims.exp && Number(claims.exp) < nowSec) {
    throw appError("unauthorized", "token expired");
  }
  // email must be present and verified
  if (!claims.email) throw appError("unauthorized", "no email in token");
  const verified = claims.email_verified === true || claims.email_verified === "true";
  if (!verified) throw appError("unauthorized", "email not verified");

  if (!isAllowed(claims.email)) {
    throw appError("unauthorized", "not in allowlist: " + claims.email);
  }

  return { email: claims.email, name: claims.name || "" };
}

function getTokenClaims_(idToken) {
  const key = tokenCacheKey_(idToken);
  const cached = ignoreCacheErrors_(() => CacheService.getScriptCache().get(key));
  if (cached) return JSON.parse(cached);

  console.log("token cache miss: calling tokeninfo");
  const { aud, iss, exp, email, email_verified, name } = fetchTokenInfo_(idToken);
  const claims = { aud, iss, exp, email, email_verified, name };
  const ttlSec = tokenCacheTtlSec_(claims, Math.floor(Date.now() / 1000));
  if (ttlSec > 0) {
    ignoreCacheErrors_(() => CacheService.getScriptCache().put(key, JSON.stringify(claims), ttlSec));
  }
  return claims;
}

// The cache only saves time, so an outage must not lock users out.
function ignoreCacheErrors_(fn) {
  try {
    return fn();
  } catch (err) {
    console.warn("token cache unavailable");
    return null;
  }
}

function fetchTokenInfo_(idToken) {
  const url = "https://oauth2.googleapis.com/tokeninfo?id_token=" + encodeURIComponent(idToken);
  let resp;
  try {
    resp = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
  } catch (err) {
    // The original message can contain the URL, and so the raw token.
    throw appError("internal", "could not reach tokeninfo");
  }
  if (resp.getResponseCode() !== 200) {
    throw appError("unauthorized", "tokeninfo rejected token (" + resp.getResponseCode() + ")");
  }
  return JSON.parse(resp.getContentText());
}

// Hashed so the raw token is never stored.
function tokenCacheKey_(idToken) {
  const signedBytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, idToken);
  return "tok:" + signedBytes.map(b => (b & 0xff).toString(16).padStart(2, "0")).join("");
}

// Returns 0 when the claims should not be cached.
function tokenCacheTtlSec_(claims, nowSec) {
  const ttlSec = Math.min(Number(claims.exp) - nowSec, TOKEN_CACHE_MAX_SEC_) - TOKEN_CACHE_MARGIN_SEC_;
  return ttlSec >= TOKEN_CACHE_MIN_TTL_SEC_ ? ttlSec : 0;
}

function isAllowed(email) {
  const sheet = ss().getSheetByName("_allowlist");
  if (!sheet) throw appError("misconfigured", "_allowlist sheet missing");
  const last = sheet.getLastRow();
  if (last < 2) return false;
  const emails = sheet.getRange(2, 1, last - 1, 1).getValues()
    .flat()
    .map(normalizeEmail_)
    .filter(Boolean);
  return emails.indexOf(normalizeEmail_(email)) >= 0;
}

// Canonical form for any email used as an identity key — auth, allowlist
// membership, and `_userIdentifier` row scoping all compare on this shape.
function normalizeEmail_(email) {
  return String(email == null ? "" : email).trim().toLowerCase();
}
