/* Leletke sign-in and protected API check.
 * Microsoft Entra External ID handles the email OTP sign-in.
 * The SPA then requests an API-specific access token and calls /api/me.
 * The API independently validates the token signature and claims.
 */

const AUTH_CONFIG = window.LABORNAPLO_AUTH_CONFIG || {};
const authScreen = document.getElementById('authScreen');
const authenticatedApp = document.getElementById('authenticatedApp');
const loginButton = document.getElementById('loginButton');
const logoutButton = document.getElementById('logoutButton');
const authSetupNote = document.getElementById('authSetupNote');
const authError = document.getElementById('authError');
const authUserEmail = document.getElementById('authUserEmail');
const passkeyLoginButton = document.getElementById('passkeyLoginButton');

const authAvatar = document.getElementById('authAvatar');

function showAuthError(message) {
  if (!authError) return;
  authError.textContent = message;
  authError.hidden = false;
}

function clearAuthError() {
  if (!authError) return;
  authError.textContent = '';
  authError.hidden = true;
}

function base64UrlToBuffer(value) {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

function bufferToBase64Url(value) {
  const bytes = new Uint8Array(value);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function toPublicKeyRequestOptions(options) {
  return {
    ...options,
    challenge: base64UrlToBuffer(options.challenge),
    allowCredentials: (options.allowCredentials || []).map(item => ({
      ...item,
      id: base64UrlToBuffer(item.id)
    }))
  };
}

function toPublicKeyCreationOptions(options) {
  return {
    ...options,
    challenge: base64UrlToBuffer(options.challenge),
    user: { ...options.user, id: base64UrlToBuffer(options.user.id) },
    excludeCredentials: (options.excludeCredentials || []).map(item => ({
      ...item,
      id: base64UrlToBuffer(item.id)
    }))
  };
}

function serializePasskeyCredential(credential, registration = false) {
  const response = credential.response;
  const serializedResponse = {
    clientDataJSON: bufferToBase64Url(response.clientDataJSON)
  };
  if (registration) {
    serializedResponse.attestationObject = bufferToBase64Url(response.attestationObject);
    if (typeof response.getTransports === 'function') {
      serializedResponse.transports = response.getTransports();
    }
  } else {
    serializedResponse.authenticatorData = bufferToBase64Url(response.authenticatorData);
    serializedResponse.signature = bufferToBase64Url(response.signature);
    serializedResponse.userHandle = response.userHandle
      ? bufferToBase64Url(response.userHandle)
      : null;
  }

  return {
    id: credential.id,
    rawId: bufferToBase64Url(credential.rawId),
    type: credential.type,
    response: serializedResponse,
    clientExtensionResults: credential.getClientExtensionResults?.() || {},
    authenticatorAttachment: credential.authenticatorAttachment || null
  };
}

async function readApiJson(response, fallbackMessage) {
  let result = {};
  try { result = await response.json(); } catch { /* use the fallback below */ }
  if (!response.ok) {
    throw new Error(result.message || fallbackMessage);
  }
  return result;
}

function installPasskeyApiClient() {
  const request = async (url, options = {}) => {
    const headers = new Headers(options.headers || {});
    if (!headers.has('Accept')) headers.set('Accept', 'application/json');
    const apiUrl = new URL(url, AUTH_CONFIG.apiBaseUrl).toString();
    return fetch(apiUrl, {
      ...options,
      headers,
      cache: 'no-store',
      credentials: 'include'
    });
  };

  window.laborNaploApiRequest = request;

  async function callLabApi(path, options = {}) {
    const response = await request(path, options);
    return readApiJson(response, 'A laboradatok feldolgozása nem sikerült.');
  }

  async function listHealthRecords(path) {
    const result = await callLabApi(path, { method: 'GET' });
    if (!Array.isArray(result.items)) throw new Error('Az API válaszának formátuma nem megfelelő.');
    return result.items;
  }

  const passkeyLogoutButton = document.getElementById('logoutButton');
  if (passkeyLogoutButton && !passkeyLogoutButton.dataset.passkeyBound) {
    passkeyLogoutButton.dataset.passkeyBound = 'true';
    passkeyLogoutButton.addEventListener('click', async () => {
      passkeyLogoutButton.disabled = true;
      try {
        const response = await request('/api/auth/logout', { method: 'POST' });
        await readApiJson(response, 'A kijelentkezés nem sikerült.');
        window.location.reload();
      } catch (error) {
        showAuthError(error.message || 'A kijelentkezés nem sikerült. Próbáld újra.');
        passkeyLogoutButton.disabled = false;
      }
    });
  }

  window.LABORNAPLO_AUTH = {
    async listReports() {
      const result = await readApiJson(await request('/api/reports'), 'A leletek betöltése nem sikerült.');
      if (!Array.isArray(result.reports)) throw new Error('A szerver válasza nem tartalmaz érvényes leletlistát.');
      return result.reports;
    },
    async getReportPdf(reportId) {
      if (typeof reportId !== 'string' || !/^[0-9a-f-]{36}$/i.test(reportId)) {
        throw new Error('Érvénytelen leletazonosító.');
      }
      const response = await request('/api/reports/' + encodeURIComponent(reportId) + '/pdf', {
        headers: { Accept: 'application/pdf' }
      });
      if (!response.ok) {
        const error = await readApiJson(response, 'A PDF megnyitása nem sikerült.');
        throw new Error(error.message || 'A PDF megnyitása nem sikerült.');
      }
      const blob = await response.blob();
      if (blob.type !== 'application/pdf' || blob.size === 0 || blob.size > 20 * 1024 * 1024) {
        throw new Error('A szerver nem érvényes PDF-dokumentumot küldött.');
      }
      return blob;
    },
    async deleteReport(reportId) {
      if (typeof reportId !== 'string' || !/^[0-9a-f-]{36}$/i.test(reportId)) {
        throw new Error('Érvénytelen leletazonosító.');
      }
      const result = await readApiJson(await request('/api/reports/' + encodeURIComponent(reportId), {
        method: 'DELETE'
      }), 'A lelet törlése nem sikerült.');
      if (result.deleted !== true) throw new Error('A szerver nem igazolta a lelet törlését.');
      return result;
    },
    async uploadPdf(file) {
      if (!(file instanceof File)) throw new Error('Nem sikerült beolvasni a kiválasztott fájlt.');
      const result = await readApiJson(await request('/api/reports', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/pdf',
          'X-File-Name': encodeURIComponent(file.name)
        },
        body: file
      }), 'A feltöltés nem sikerült.');
      if (result.uploaded !== true || !result.report?.reportId) {
        throw new Error('A szerver válasza nem igazolta a feltöltés sikerét.');
      }
      return result;
    },
    async getBootstrap() {
      const result = await callLabApi('/api/bootstrap', { method: 'GET' });
      if (!result.profile || !Array.isArray(result.labValues)) {
        throw new Error('A kezdőoldal adatai nem megfelelő formátumban érkeztek.');
      }
      return result;
    },
    listMedications: () => listHealthRecords('/api/medications'),
    listAllergies: () => listHealthRecords('/api/allergies'),
    async extractReportValues(reportId) {
      if (typeof reportId !== 'string' || !/^[0-9a-f-]{36}$/i.test(reportId)) {
        throw new Error('Érvénytelen leletazonosító.');
      }
      return callLabApi('/api/reports/' + encodeURIComponent(reportId) + '/extract', { method: 'POST' });
    },
    async listExtractedReportValues(reportId) {
      if (typeof reportId !== 'string' || !/^[0-9a-f-]{36}$/i.test(reportId)) {
        throw new Error('Érvénytelen leletazonosító.');
      }
      const result = await callLabApi('/api/reports/' + encodeURIComponent(reportId) + '/values');
      if (!Array.isArray(result.items)) throw new Error('A szerver nem érvényes értéklistát adott.');
      return result.items;
    },
    async approveReportValues(reportId, values) {
      if (typeof reportId !== 'string' || !/^[0-9a-f-]{36}$/i.test(reportId) || !Array.isArray(values)) {
        throw new Error('Érvénytelen mentési kérés.');
      }
      return callLabApi('/api/reports/' + encodeURIComponent(reportId) + '/approve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ values })
      });
    },
    async listLabValues() {
      const result = await callLabApi('/api/lab-values');
      if (!Array.isArray(result.items)) throw new Error('A szerver nem érvényes laboreredmény-listát adott.');
      return result.items;
    },
    async listLabFavorites() {
      const result = await callLabApi('/api/lab-favorites');
      if (!Array.isArray(result.items)) throw new Error('A szerver nem érvényes kedvenclistát adott.');
      return result.items;
    },
    async saveLabFavorite(parameterName) {
      if (typeof parameterName !== 'string' || !parameterName.trim() || parameterName.length > 200) {
        throw new Error('Érvénytelen vizsgálatnév.');
      }
      return callLabApi('/api/lab-favorites', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ parameterName })
      });
    },
    async deleteLabFavorite(normalizedName) {
      if (typeof normalizedName !== 'string' || !normalizedName.trim() || normalizedName.length > 150) {
        throw new Error('Érvénytelen kedvencazonosító.');
      }
      return callLabApi('/api/lab-favorites/' + encodeURIComponent(normalizedName), { method: 'DELETE' });
    },
    async listPasskeys() {
      const result = await readApiJson(await request('/api/passkeys'), 'A passkey-ek betöltése nem sikerült.');
      return Array.isArray(result.passkeys) ? result.passkeys : [];
    },
    async deletePasskey(id) {
      if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) throw new Error('Érvénytelen passkey-azonosító.');
      return readApiJson(await request('/api/passkeys/' + encodeURIComponent(id), { method: 'DELETE' }), 'A passkey törlése nem sikerült.');
    }
  };

  setupPasskeyManagement();
}

function setupPasskeyManagement() {
  const section = document.getElementById('passkeyManagement');
  const registerButton = document.getElementById('registerPasskeyButton');
  const status = document.getElementById('passkeyStatus');
  const list = document.getElementById('passkeyList');
  const nameInput = document.getElementById('passkeyNameInput');
  if (!section || !registerButton || !status || !list) return;

  const knownEmail = () =>
    getRememberedDisplayEmail() || normalizeDisplayEmail(authUserEmail?.textContent);

  section.hidden = false;
  const supported = Boolean(window.PublicKeyCredential && navigator.credentials);
  registerButton.disabled = !supported;
  if (!supported) {
    status.textContent = 'Ezen az eszközön a passkey nem támogatott. Az e-mailes belépés továbbra is használható.';
    return;
  }

  const setStatus = (message, isError = false) => {
    status.textContent = message;
    status.dataset.state = isError ? 'error' : 'success';
  };

  const refreshList = async () => {
    try {
      const passkeys = await window.LABORNAPLO_AUTH.listPasskeys();
      list.replaceChildren();
      if (!passkeys.length) {
        const empty = document.createElement('li');
        empty.className = 'passkey-empty';
        empty.textContent = 'Még nincs regisztrált passkey ehhez a fiókhoz.';
        list.append(empty);
        return;
      }
      for (const item of passkeys) {
        const row = document.createElement('li');
        row.className = 'passkey-item';
        const label = document.createElement('span');
        label.textContent = item.displayName || (item.deviceType === 'multiDevice' ? 'Szinkronizált passkey' : 'Eszköz passkey');
        const date = document.createElement('small');
        date.textContent = item.createdAt ? new Date(item.createdAt).toLocaleDateString('hu-HU') : '';
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'passkey-remove';
        remove.textContent = 'Törlés';
        remove.addEventListener('click', async () => {
          remove.disabled = true;
          try {
            await window.LABORNAPLO_AUTH.deletePasskey(item.id);
            setStatus('A passkey törölve.');
            await refreshList();
          } catch (error) {
            setStatus(error.message || 'A passkey törlése nem sikerült.', true);
            remove.disabled = false;
          }
        });
        const details = document.createElement('div');
        details.className = 'passkey-item-details';
        details.append(label, date);
        row.append(details, remove);
        list.append(row);
      }
    } catch (error) {
      setStatus(error.message || 'A passkey-ek betöltése nem sikerült.', true);
    }
  };

  if (!registerButton.dataset.bound) {
    registerButton.dataset.bound = 'true';
    registerButton.addEventListener('click', async () => {
      registerButton.disabled = true;
      setStatus('Passkey létrehozása…');
      try {
        const displayName = nameInput?.value.trim();
        if (!displayName) {
          nameInput?.focus();
          throw new Error('Adj nevet az eszköznek (pl. iPhone vagy Windows Hello), hogy később felismerd, melyik passkeyt törlöd.');
        }
        const email = knownEmail();
        const optionsResponse = await window.laborNaploApiRequest('/api/passkeys/register/options', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          // Email is optional display metadata. The API always derives account
          // ownership from the independently authenticated session.
          body: JSON.stringify(email ? { email } : {})
        });
        const options = await readApiJson(optionsResponse, 'A passkey-regisztráció indítása nem sikerült.');
        const credential = await navigator.credentials.create({
          publicKey: toPublicKeyCreationOptions(options)
        });
        if (!credential) throw new Error('A passkey létrehozása megszakadt.');
        const verifyResponse = await window.laborNaploApiRequest('/api/passkeys/register/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            response: serializePasskeyCredential(credential, true),
            displayName
          })
        });
        const result = await readApiJson(verifyResponse, 'A passkey mentése nem sikerült.');
        if (result.registered !== true) throw new Error('A szerver nem igazolta a passkey mentését.');
        if (nameInput) nameInput.value = '';
        setStatus('A passkey sikeresen hozzáadva ehhez a fiókhoz.');
        markPasskeyOfferHandled(knownEmail(), 'created');
        await refreshList();
      } catch (error) {
        const message = error?.name === 'NotAllowedError'
          ? 'A passkey létrehozása megszakadt vagy lejárt. Próbáld újra.'
          : (error.message || 'A passkey létrehozása nem sikerült.');
        setStatus(message, true);
      } finally {
        registerButton.disabled = false;
      }
    });
  }

  refreshList();
}


// Log only non-sensitive MSAL diagnostics. Never log tokens, authorization
// codes, account identifiers, email addresses, or complete redirect URLs.
function logAuthDiagnostic(phase, error = null, details = {}) {
  const diagnostic = { phase, ...details };
  if (error) {
    diagnostic.errorName = error.name || null;
    diagnostic.errorCode = error.errorCode || null;
    diagnostic.subError = error.subError || null;
    diagnostic.correlationId = error.correlationId || null;
  }
  console.info('[Leletke auth diagnostic]', diagnostic);
}

function isConfigured() {
  return Boolean(
    AUTH_CONFIG.clientId &&
    AUTH_CONFIG.tenantSubdomain &&
    AUTH_CONFIG.apiScope &&
    AUTH_CONFIG.apiBaseUrl &&
    !AUTH_CONFIG.clientId.includes('PASTE_') &&
    !AUTH_CONFIG.apiScope.includes('API_APP_CLIENT_ID')
  );
}

const PASSKEY_DISPLAY_EMAIL_KEY = 'leletke.passkeyDisplayEmail';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function normalizeDisplayEmail(value) {
  if (typeof value !== 'string') return null;
  const email = value.trim();
  return email.length <= 254 && EMAIL_RE.test(email) ? email : null;
}

function getRememberedDisplayEmail() {
  try {
    return normalizeDisplayEmail(window.localStorage.getItem(PASSKEY_DISPLAY_EMAIL_KEY));
  } catch {
    return null;
  }
}

function getPasskeyOfferKey(email) {
  const normalized = normalizeDisplayEmail(email);
  return normalized ? `leletke.passkeyOffer.v1:${normalized.toLocaleLowerCase('en-US')}` : null;
}

function markPasskeyOfferHandled(email, state = 'dismissed') {
  const key = getPasskeyOfferKey(email);
  if (!key) return;
  try {
    window.localStorage.setItem(key, state);
  } catch {
    // The offer can be shown again if browser storage is unavailable.
  }
}

async function setupFirstLoginPasskeyOffer(account) {
  if (!window.PublicKeyCredential || !navigator.credentials) return;
  const email = normalizeDisplayEmail(account?.username) ||
    normalizeDisplayEmail(account?.idTokenClaims?.email) ||
    normalizeDisplayEmail(account?.idTokenClaims?.preferred_username);
  const key = getPasskeyOfferKey(email);
  if (!key) return;

  try {
    if (window.localStorage.getItem(key)) return;
  } catch {
    // Continue without persistence; the prompt remains optional.
  }

  try {
    const existingPasskeys = await window.LABORNAPLO_AUTH.listPasskeys();
    if (existingPasskeys.length > 0) {
      markPasskeyOfferHandled(email, 'created');
      return;
    }
  } catch (error) {
    logAuthDiagnostic('first-login-passkey-check-failed', error);
    return;
  }

  const dialog = document.getElementById('passkeyOffer');
  const nameInput = document.getElementById('passkeyOfferNameInput');
  const status = document.getElementById('passkeyOfferStatus');
  const setupButton = document.getElementById('passkeyOfferSetupButton');
  const laterButton = document.getElementById('passkeyOfferLaterButton');
  const profileNameInput = document.getElementById('passkeyNameInput');
  const registerButton = document.getElementById('registerPasskeyButton');
  if (!dialog || !nameInput || !status || !setupButton || !laterButton || !profileNameInput || !registerButton) return;

  if (!dialog.dataset.bound) {
    dialog.dataset.bound = 'true';
    laterButton.addEventListener('click', () => {
      markPasskeyOfferHandled(email, 'dismissed');
      dialog.hidden = true;
    });
    setupButton.addEventListener('click', () => {
      const deviceName = nameInput.value.trim();
      if (!deviceName) {
        status.textContent = 'Add meg az eszköz nevét a folytatáshoz.';
        nameInput.focus();
        return;
      }
      profileNameInput.value = deviceName;
      dialog.hidden = true;
      document.querySelector('[data-page="profile"]')?.click();
      registerButton.click();
    });
  }

  nameInput.value = '';
  status.textContent = '';
  dialog.hidden = false;
  window.setTimeout(() => nameInput.focus(), 0);
}

function showSignedIn(account) {
  const accountEmail = normalizeDisplayEmail(account.username) ||
    normalizeDisplayEmail(account.idTokenClaims?.email) ||
    normalizeDisplayEmail(account.idTokenClaims?.preferred_username);

  if (accountEmail) {
    try {
      window.localStorage.setItem(PASSKEY_DISPLAY_EMAIL_KEY, accountEmail);
    } catch {
      // The email is display metadata only; registration still works without local storage.
    }
  }

  const email = accountEmail || getRememberedDisplayEmail() || 'Bejelentkezett felhasználó';
  authUserEmail.textContent = email;
  authAvatar.textContent = email.charAt(0).toLocaleUpperCase('hu-HU');
  authScreen.hidden = true;
  authenticatedApp.hidden = false;
}

function showSignedOut() {
  authenticatedApp.hidden = true;
  authScreen.hidden = false;
  window.dispatchEvent(new CustomEvent('labor-naplo-signed-out'));
}

async function startAuthentication() {
  if (!isConfigured()) {
    loginButton.hidden = true;
    authSetupNote.hidden = false;
    return;
  }

  authSetupNote.hidden = true;
  loginButton.hidden = false;
  if (passkeyLoginButton) {
    passkeyLoginButton.hidden = !(window.PublicKeyCredential && navigator.credentials);
  }

  // Restore a valid seven-day passkey session before initializing Entra,
  // except while Entra is returning from an interactive redirect.
  const redirectParameters = new URLSearchParams(window.location.search);
  const hasPendingEntraRedirect = ['code', 'state', 'error'].some(key => redirectParameters.has(key));
  if (!hasPendingEntraRedirect) {
    try {
      const sessionResponse = await fetch(new URL('/api/me', AUTH_CONFIG.apiBaseUrl), {
        method: 'GET',
        cache: 'no-store',
        credentials: 'include',
        headers: { Accept: 'application/json' }
      });
      if (sessionResponse.ok) {
        const session = await sessionResponse.json();
        if (session.authenticated === true) {
          installPasskeyApiClient();
          showSignedIn({ username: 'Passkeykel bejelentkezve' });
          if (loginButton) loginButton.hidden = false;
          window.dispatchEvent(new CustomEvent('labor-naplo-authenticated'));
          return;
        }
      }
    } catch (error) {
      logAuthDiagnostic('passkey-session-restore-unavailable', error);
    }
  }

  if (passkeyLoginButton && !passkeyLoginButton.dataset.bound) {
    passkeyLoginButton.dataset.bound = 'true';
    passkeyLoginButton.addEventListener('click', async () => {
      clearAuthError();
      passkeyLoginButton.disabled = true;
      passkeyLoginButton.textContent = 'Passkey ellenőrzése…';
      try {
        const optionsResponse = await fetch(new URL('/api/passkeys/authenticate/options', AUTH_CONFIG.apiBaseUrl), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: '{}',
          cache: 'no-store',
          credentials: 'include'
        });
        const optionsResult = await readApiJson(optionsResponse, 'A passkey-belépés indítása nem sikerült.');
        const credential = await navigator.credentials.get({
          publicKey: toPublicKeyRequestOptions(optionsResult.options)
        });
        if (!credential) throw new Error('A passkey-belépés megszakadt.');
        const verifyResponse = await fetch(new URL('/api/passkeys/authenticate/verify', AUTH_CONFIG.apiBaseUrl), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            challengeId: optionsResult.challengeId,
            response: serializePasskeyCredential(credential, false)
          }),
          cache: 'no-store',
          credentials: 'include'
        });
        const verified = await readApiJson(verifyResponse, 'A passkey ellenőrzése nem sikerült.');
        if (verified.authenticated !== true || verified.method !== 'passkey') {
          throw new Error('A szerver nem igazolta a passkey-belépést.');
        }
        window.location.reload();
      } catch (error) {
        const message = error?.name === 'NotAllowedError'
          ? 'A passkey-belépés megszakadt vagy lejárt. Próbáld újra, vagy lépj be e-maillel.'
          : (error.message || 'A passkey-belépés nem sikerült. Használd az e-mailes belépést.');
        showAuthError(message);
        passkeyLoginButton.disabled = false;
        passkeyLoginButton.textContent = 'Belépés passkeyjel';
      }
    });
  }
  loginButton.disabled = true;
  loginButton.textContent = 'Bejelentkezés betöltése…';

  try {
    // MSAL is bundled into the app and served from the same Azure Static Web App.
    const { PublicClientApplication, LogLevel, InteractionRequiredAuthError } = await import(
      './vendor/msal-browser.js'
    );

    const tenantHost = `${AUTH_CONFIG.tenantSubdomain}.ciamlogin.com`;
    const redirectUri = AUTH_CONFIG.redirectUri || `${window.location.origin}/`;
    const postLogoutRedirectUri = AUTH_CONFIG.postLogoutRedirectUri || `${window.location.origin}/`;

    const msalInstance = new PublicClientApplication({
      auth: {
        clientId: AUTH_CONFIG.clientId,
        authority: `https://${tenantHost}/`,
        knownAuthorities: [tenantHost],
        redirectUri,
        postLogoutRedirectUri,
        navigateToLoginRequestUrl: true
      },
      cache: {
        cacheLocation: 'sessionStorage'
      },
      system: {
        loggerOptions: {
          loggerCallback: (level, message, containsPii) => {
            if (!containsPii && level === LogLevel.Error) {
              console.error('[Leletke auth]', message);
            }
          },
          piiLoggingEnabled: false,
          logLevel: LogLevel.Error
        }
      }
    });

    logAuthDiagnostic('msal-initialize-start');
    await msalInstance.initialize();
    logAuthDiagnostic('msal-initialize-complete');

    // Expose only the authenticated PDF upload operation to the frontend UI.
    // The API independently validates the Entra access token before accepting data.
    window.LABORNAPLO_AUTH = {
      async listReports() {
        const currentAccount = msalInstance.getActiveAccount();
        if (!currentAccount) {
          throw new Error('A leletek megtekintéséhez előbb be kell jelentkezned.');
        }

        let accessToken;
        try {
          const tokenResult = await msalInstance.acquireTokenSilent({
            scopes: [AUTH_CONFIG.apiScope],
            account: currentAccount
          });
          accessToken = tokenResult.accessToken;
        } catch (error) {
          if (error instanceof InteractionRequiredAuthError ||
              error?.errorCode === 'interaction_required' ||
              error?.errorCode === 'consent_required') {
            const tokenResult = await msalInstance.acquireTokenPopup({
              scopes: [AUTH_CONFIG.apiScope],
              account: currentAccount
            });
            accessToken = tokenResult.accessToken;
          } else {
            throw error;
          }
        }

        const response = await fetch(`${AUTH_CONFIG.apiBaseUrl}/api/reports`, {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            Accept: 'application/json'
          },
          cache: 'no-store'
        });

        let result = {};
        try { result = await response.json(); } catch { /* use a safe generic message */ }
        if (!response.ok) {
          if (response.status === 401) {
            throw new Error('A munkamenet lejárt vagy az API nem fogadta el a bejelentkezést. Frissítsd az oldalt, majd próbáld újra.');
          }
          throw new Error(result.message || 'A leletek betöltése nem sikerült. Próbáld újra később.');
        }
        if (!Array.isArray(result.reports)) {
          throw new Error('A szerver válasza nem tartalmaz érvényes leletlistát.');
        }
        return result.reports;
      },

      async getReportPdf(reportId) {
        const currentAccount = msalInstance.getActiveAccount();
        if (!currentAccount) {
          throw new Error('A PDF megtekintéséhez előbb be kell jelentkezned.');
        }
        if (typeof reportId !== 'string' || !/^[0-9a-f-]{36}$/i.test(reportId)) {
          throw new Error('Érvénytelen leletazonosító.');
        }

        let accessToken;
        try {
          const tokenResult = await msalInstance.acquireTokenSilent({
            scopes: [AUTH_CONFIG.apiScope],
            account: currentAccount
          });
          accessToken = tokenResult.accessToken;
        } catch (error) {
          if (error instanceof InteractionRequiredAuthError ||
              error?.errorCode === 'interaction_required' ||
              error?.errorCode === 'consent_required') {
            const tokenResult = await msalInstance.acquireTokenPopup({
              scopes: [AUTH_CONFIG.apiScope],
              account: currentAccount
            });
            accessToken = tokenResult.accessToken;
          } else {
            throw error;
          }
        }

        const response = await fetch(
          `${AUTH_CONFIG.apiBaseUrl}/api/reports/${encodeURIComponent(reportId)}/pdf`,
          {
            method: 'GET',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              Accept: 'application/pdf'
            },
            cache: 'no-store'
          }
        );

        if (!response.ok) {
          let result = {};
          try { result = await response.json(); } catch { /* use a safe generic message */ }
          if (response.status === 401) {
            throw new Error('A munkamenet lejárt. Frissítsd az oldalt, majd próbáld újra.');
          }
          throw new Error(result.message || 'A PDF megnyitása nem sikerült. Próbáld újra később.');
        }

        const blob = await response.blob();
        if (blob.type !== 'application/pdf' || blob.size === 0 || blob.size > 20 * 1024 * 1024) {
          throw new Error('A szerver nem érvényes PDF-dokumentumot küldött.');
        }
        return blob;
      },

      async deleteReport(reportId) {
        const currentAccount = msalInstance.getActiveAccount();
        if (!currentAccount) {
          throw new Error('A törléshez előbb be kell jelentkezned.');
        }
        if (typeof reportId !== 'string' || !/^[0-9a-f-]{36}$/i.test(reportId)) {
          throw new Error('Érvénytelen leletazonosító.');
        }

        let accessToken;
        try {
          const tokenResult = await msalInstance.acquireTokenSilent({
            scopes: [AUTH_CONFIG.apiScope],
            account: currentAccount
          });
          accessToken = tokenResult.accessToken;
        } catch (error) {
          if (error instanceof InteractionRequiredAuthError ||
              error?.errorCode === 'interaction_required' ||
              error?.errorCode === 'consent_required') {
            const tokenResult = await msalInstance.acquireTokenPopup({
              scopes: [AUTH_CONFIG.apiScope],
              account: currentAccount
            });
            accessToken = tokenResult.accessToken;
          } else {
            throw error;
          }
        }

        const response = await fetch(
          `${AUTH_CONFIG.apiBaseUrl}/api/reports/${encodeURIComponent(reportId)}`,
          {
            method: 'DELETE',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              Accept: 'application/json'
            },
            cache: 'no-store'
          }
        );

        let result = {};
        try { result = await response.json(); } catch { /* use a safe generic message */ }
        if (!response.ok) {
          if (response.status === 401) {
            throw new Error('A munkamenet lejárt vagy az API nem fogadta el a bejelentkezést. Frissítsd az oldalt, majd próbáld újra.');
          }
          throw new Error(result.message || 'A lelet törlése nem sikerült. Próbáld újra később.');
        }
        if (result.deleted !== true) {
          throw new Error('A szerver nem igazolta a lelet törlését.');
        }
        return result;
      },

      async uploadPdf(file) {
        const currentAccount = msalInstance.getActiveAccount();
        if (!currentAccount) {
          throw new Error('A feltöltéshez előbb be kell jelentkezned.');
        }
        if (!(file instanceof File)) {
          throw new Error('Nem sikerült beolvasni a kiválasztott fájlt.');
        }

        let uploadToken;
        try {
          const tokenResult = await msalInstance.acquireTokenSilent({
            scopes: [AUTH_CONFIG.apiScope],
            account: currentAccount
          });
          uploadToken = tokenResult.accessToken;
        } catch (error) {
          if (error instanceof InteractionRequiredAuthError ||
              error?.errorCode === 'interaction_required' ||
              error?.errorCode === 'consent_required') {
            const tokenResult = await msalInstance.acquireTokenPopup({
              scopes: [AUTH_CONFIG.apiScope],
              account: currentAccount
            });
            uploadToken = tokenResult.accessToken;
          } else {
            throw error;
          }
        }

        const response = await fetch(`${AUTH_CONFIG.apiBaseUrl}/api/reports`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${uploadToken}`,
            'Content-Type': 'application/pdf',
            'X-File-Name': encodeURIComponent(file.name)
          },
          body: file,
          cache: 'no-store'
        });

        let result = {};
        try { result = await response.json(); } catch { /* use a safe generic message */ }
        if (!response.ok) {
          if (response.status === 401) {
            throw new Error('A munkamenet lejárt vagy az API nem fogadta el a bejelentkezést. Frissítsd az oldalt, majd próbáld újra.');
          }
          throw new Error(result.message || 'A feltöltés nem sikerült. Próbáld újra később.');
        }
        if (result.uploaded !== true || !result.report?.reportId) {
          throw new Error('A szerver válasza nem igazolta a feltöltés sikerét.');
        }
        return result;
      }
    };

    logAuthDiagnostic('redirect-processing-start');
    let redirectResult;
    try {
      redirectResult = await msalInstance.handleRedirectPromise();
      logAuthDiagnostic('redirect-processing-complete', null, {
        redirectAccountReturned: Boolean(redirectResult?.account),
        redirectErrorReturned: Boolean(redirectResult?.error)
      });
    } catch (error) {
      logAuthDiagnostic('redirect-processing-failed', error);
      throw error;
    }

    if (redirectResult?.account) {
      msalInstance.setActiveAccount(redirectResult.account);
      logAuthDiagnostic('active-account-set-from-redirect');
    }

    const cachedAccounts = msalInstance.getAllAccounts();
    const currentActiveAccount = msalInstance.getActiveAccount();
    let account = null;

    if (currentActiveAccount) {
      account = cachedAccounts.find(cached =>
        cached.homeAccountId === currentActiveAccount.homeAccountId
      ) || null;
      if (account) {
        msalInstance.setActiveAccount(account);
        logAuthDiagnostic('active-account-restored-from-cache');
      } else {
        msalInstance.setActiveAccount(null);
        logAuthDiagnostic('stale-active-account-cleared');
      }
    }

    if (!account && redirectResult?.account) {
      account = redirectResult.account;
      msalInstance.setActiveAccount(account);
    }

    if (!account && cachedAccounts.length === 1) {
      account = cachedAccounts[0];
      msalInstance.setActiveAccount(account);
      logAuthDiagnostic('single-cached-account-selected');
    }

    if (!account && cachedAccounts.length > 1) {
      logAuthDiagnostic('multiple-cached-accounts-no-active-selection', null, {
        cachedAccountCount: cachedAccounts.length
      });
      throw new Error('Több mentett Microsoft-fiók található. Jelentkezz ki, majd válaszd ki újra a használni kívánt fiókot.');
    }

    logAuthDiagnostic('account-resolution-complete', null, {
      accountAvailable: Boolean(account),
      cachedAccountCount: cachedAccounts.length
    });

    async function verifyApiAccess(currentAccount) {
      logAuthDiagnostic('api-access-verification-start');
      let tokenResponse;
      try {
        tokenResponse = await msalInstance.acquireTokenSilent({
          scopes: [AUTH_CONFIG.apiScope],
          account: currentAccount
        });
        logAuthDiagnostic('silent-api-token-acquired', null, {
          accessTokenAvailable: Boolean(tokenResponse?.accessToken)
        });
      } catch (error) {
        if (error instanceof InteractionRequiredAuthError ||
            error?.errorCode === 'interaction_required' ||
            error?.errorCode === 'consent_required') {
          // This redirect is only needed the first time the SPA obtains the
          // API-specific permission, or after the Microsoft session expires.
          logAuthDiagnostic('interactive-api-token-required', error);
          await msalInstance.acquireTokenRedirect({
            scopes: [AUTH_CONFIG.apiScope],
            account: currentAccount
          });
          return;
        }
        logAuthDiagnostic('silent-api-token-acquisition-failed', error);
        throw error;
      }
const parts = tokenResponse.accessToken.split('.');
const encodedHeader = parts[0]
  .replace(/-/g, '+')
  .replace(/_/g, '/');
const paddedHeader = encodedHeader.padEnd(
  Math.ceil(encodedHeader.length / 4) * 4,
  '='
);
const tokenHeader = JSON.parse(atob(paddedHeader));

console.log('Leletke token fejléc:', {
  alg: tokenHeader.alg,
  kid: tokenHeader.kid || null,
  typ: tokenHeader.typ || null
});
      logAuthDiagnostic('protected-api-request-start');
      const response = await fetch(AUTH_CONFIG.protectedApiEndpoint || '/api/me', {
        method: 'GET',
        headers: {
        'X-LaborNaplo-Authorization': `Bearer ${tokenResponse.accessToken}`,
          Accept: 'application/json'
        },
        cache: 'no-store',
        credentials: 'same-origin'
      });

      logAuthDiagnostic('protected-api-response', null, {
        status: response.status,
        ok: response.ok
      });

      if (response.status === 401) {
        let rejection = null;
        try { rejection = await response.json(); } catch { /* keep generic message */ }
        const code = typeof rejection?.diagnosticCode === 'string' ? rejection.diagnosticCode : null;
        const joseCode = typeof rejection?.joseCode === 'string' ? rejection.joseCode : null;
        const joseName = typeof rejection?.joseName === 'string' ? rejection.joseName : null;
        const algorithm = typeof rejection?.tokenAlgorithm === 'string' ? rejection.tokenAlgorithm : null;
        const hasKeyId = rejection?.tokenHasKeyId === true;
        if (code) console.info('[Leletke API diagnostic]', {
          diagnosticCode: code,
          joseCode,
          joseName,
          tokenAlgorithm: algorithm,
          tokenHasKeyId: hasKeyId
        });
        const details = [joseCode, joseName, algorithm ? `alg=${algorithm}` : null, `kid=${hasKeyId ? 'present' : 'missing'}`]
          .filter(Boolean).join(', ');
        throw new Error(code
          ? `Az API elutasította a tokent. Diagnosztikai kód: ${code}${details ? ` (${details})` : ''}`
          : 'A Microsoft-belépés sikerült, de az API nem fogadta el a hozzáférési tokent. Ellenőrizd az API-jogosultságot és az Azure környezeti beállításokat.');
      }
      if (!response.ok) {
        throw new Error('A biztonságos API-ellenőrzés jelenleg nem érhető el. Ellenőrizd az Azure API környezeti beállításait és a GitHub Actions telepítést.');
      }

      const result = await response.json();
      if (result.authenticated !== true) {
        throw new Error('Az API nem igazolta a bejelentkezést.');
      }

      // An OTP sign-in may switch accounts. Revoke any previous passkey
      // session so a stale cookie cannot restore a different account later.
      const sessionLogoutResponse = await fetch(new URL('/api/auth/logout', AUTH_CONFIG.apiBaseUrl), {
        method: 'POST',
        cache: 'no-store',
        credentials: 'include'
      });
      if (!sessionLogoutResponse.ok) {
        throw new Error('A korábbi biztonságos munkamenet lezárása nem sikerült. Próbáld újra a belépést.');
      }

      // Shared authenticated client for the standalone Functions API.
      // The user identity is derived only from the access token validated by the API.
      window.laborNaploApiRequest = async (url, options = {}) => {
        const freshToken = await msalInstance.acquireTokenSilent({
          scopes: [AUTH_CONFIG.apiScope],
          account: currentAccount
        });
        const headers = new Headers(options.headers || {});
        headers.set('X-LaborNaplo-Authorization', `Bearer ${freshToken.accessToken}`);
        if (!headers.has('Accept')) headers.set('Accept', 'application/json');
        const apiUrl = new URL(url, AUTH_CONFIG.apiBaseUrl).toString();
        return fetch(apiUrl, {
          ...options,
          headers,
          cache: 'no-store',
          credentials: 'include'
        });
      };

      async function listHealthRecords(path) {
        const response = await window.laborNaploApiRequest(path, { method: 'GET' });
        let result;
        try {
          result = await response.json();
        } catch {
          throw new Error('Az API érvénytelen választ adott.');
        }
        if (!response.ok) {
          throw new Error(result?.message || 'Az adatok lekérdezése nem sikerült.');
        }
        if (!result || !Array.isArray(result.items)) {
          throw new Error('Az API válaszának formátuma nem megfelelő.');
        }
        return result.items;
      }

      async function callLabApi(path, options = {}) {
        const response = await window.laborNaploApiRequest(path, options);
        let result = {};
        try { result = await response.json(); } catch { /* use the safe generic error below */ }
        if (!response.ok) {
          throw new Error(result?.message || 'A laboradatok feldolgozása nem sikerült.');
        }
        return result;
      }

      Object.assign(window.LABORNAPLO_AUTH, {
        async getBootstrap() {
          const result = await callLabApi('/api/bootstrap', { method: 'GET' });
          if (!result.profile || !Array.isArray(result.labValues)) {
            throw new Error('A kezdőoldal adatai nem megfelelő formátumban érkeztek.');
          }
          return result;
        },
        listMedications: () => listHealthRecords('/api/medications'),
        listAllergies: () => listHealthRecords('/api/allergies'),
        async extractReportValues(reportId) {
          if (typeof reportId !== 'string' || !/^[0-9a-f-]{36}$/i.test(reportId)) {
            throw new Error('Érvénytelen leletazonosító.');
          }
          return callLabApi('/api/reports/' + encodeURIComponent(reportId) + '/extract', {
            method: 'POST'
          });
        },
        async listExtractedReportValues(reportId) {
          if (typeof reportId !== 'string' || !/^[0-9a-f-]{36}$/i.test(reportId)) {
            throw new Error('Érvénytelen leletazonosító.');
          }
          const result = await callLabApi('/api/reports/' + encodeURIComponent(reportId) + '/values', {
            method: 'GET'
          });
          if (!Array.isArray(result.items)) throw new Error('A szerver nem érvényes értéklistát adott.');
          return result.items;
        },
        async approveReportValues(reportId, values) {
          if (typeof reportId !== 'string' || !/^[0-9a-f-]{36}$/i.test(reportId) || !Array.isArray(values)) {
            throw new Error('Érvénytelen mentési kérés.');
          }
          return callLabApi('/api/reports/' + encodeURIComponent(reportId) + '/approve', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ values })
          });
        },
        async listLabValues() {
          const result = await callLabApi('/api/lab-values', { method: 'GET' });
          if (!Array.isArray(result.items)) throw new Error('A szerver nem érvényes laboreredmény-listát adott.');
          return result.items;
        },
        async listLabFavorites() {
          const result = await callLabApi('/api/lab-favorites', { method: 'GET' });
          if (!Array.isArray(result.items)) throw new Error('A szerver nem érvényes kedvenclistát adott.');
          return result.items;
        },
        async saveLabFavorite(parameterName) {
          if (typeof parameterName !== 'string' || !parameterName.trim() || parameterName.length > 200) {
            throw new Error('Érvénytelen vizsgálatnév.');
          }
          return callLabApi('/api/lab-favorites', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ parameterName })
          });
        },
        async deleteLabFavorite(normalizedName) {
          if (typeof normalizedName !== 'string' || !normalizedName.trim() || normalizedName.length > 150) {
            throw new Error('Érvénytelen kedvencazonosító.');
          }
          return callLabApi('/api/lab-favorites/' + encodeURIComponent(normalizedName), { method: 'DELETE' });
        }
      });

      window.LABORNAPLO_AUTH.listPasskeys = async () => {
        const response = await window.laborNaploApiRequest('/api/passkeys', { method: 'GET' });
        const result = await readApiJson(response, 'A passkey-ek betöltése nem sikerült.');
        return Array.isArray(result.passkeys) ? result.passkeys : [];
      };
      window.LABORNAPLO_AUTH.deletePasskey = async (id) => {
        if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) {
          throw new Error('Érvénytelen passkey-azonosító.');
        }
        const response = await window.laborNaploApiRequest('/api/passkeys/' + encodeURIComponent(id), {
          method: 'DELETE'
        });
        return readApiJson(response, 'A passkey törlése nem sikerült.');
      };

      showSignedIn(currentAccount);
      setupPasskeyManagement();
      void setupFirstLoginPasskeyOffer(currentAccount);
      window.dispatchEvent(new CustomEvent('labor-naplo-authenticated'));
      logAuthDiagnostic('authentication-complete');
    }

    if (account) {
      await verifyApiAccess(account);
    } else {
      showSignedOut();
    }

    loginButton.addEventListener('click', async () => {
      clearAuthError();
      loginButton.disabled = true;
      loginButton.textContent = 'Átirányítás…';
      try {
        // Do not force a fresh credential prompt on every attempt. Entra
        // can reuse its existing session and only request OTP when necessary.
        logAuthDiagnostic('login-redirect-start');
        await msalInstance.loginRedirect({
          scopes: [AUTH_CONFIG.apiScope]
        });
      } catch (error) {
        console.error('[Leletke auth] Login failed:', error);
        showAuthError('A bejelentkezés most nem sikerült. Ellenőrizd az Entra-beállításokat, majd próbáld újra.');
        loginButton.disabled = false;
        loginButton.textContent = 'Belépés e-maillel';
      }
    });

    loginButton.disabled = false;
    loginButton.textContent = 'Belépés e-maillel';

    logoutButton.addEventListener('click', async () => {
      logoutButton.disabled = true;
      try {
        try {
          await fetch(new URL('/api/auth/logout', AUTH_CONFIG.apiBaseUrl), {
            method: 'POST',
            credentials: 'include',
            cache: 'no-store'
          });
        } catch (sessionLogoutError) {
          logAuthDiagnostic('passkey-session-revocation-unavailable-during-entra-logout', sessionLogoutError);
        }
        await msalInstance.logoutRedirect({
          account: msalInstance.getActiveAccount(),
          postLogoutRedirectUri
        });
      } catch (error) {
        console.error('[Leletke auth] Logout failed:', error);
        showAuthError('A kijelentkezés nem sikerült. Próbáld újra.');
        logoutButton.disabled = false;
      }
    });
  } catch (error) {
    logAuthDiagnostic('authentication-initialization-or-verification-failed', error);
    console.error('[Leletke auth] Initialization or API verification failed:', error);
    showSignedOut();
    showAuthError(error?.message || 'A bejelentkezés vagy a biztonságos API-ellenőrzés nem sikerült. Frissítsd az oldalt, és ellenőrizd az Entra-beállításokat.');
    loginButton.disabled = false;
    loginButton.textContent = 'Belépés e-maillel';
  }
}

startAuthentication();
