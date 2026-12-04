const GITHUB = 'https://github.com';
const ASSET_PREFIX = '/_github/';
const ACCOUNT_PATH = /^\/(?:login|logout|signup|join|sessions?|password_reset|two-factor|account|settings)(?:\/|$)/i;
const STATIC_HOST = 'github.githubassets.com';
const ASSET_HOSTS = new Set([
  STATIC_HOST,
  'opengraph.githubassets.com',
  'api.github.com',
  'codeload.github.com',
  'identicons.github.com',
  'avatars.githubusercontent.com',
  'raw.githubusercontent.com',
  'media.githubusercontent.com',
  'camo.githubusercontent.com',
  'user-images.githubusercontent.com',
  'repository-images.githubusercontent.com',
  'objects.githubusercontent.com',
  'objects-origin.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'github-cloud.s3.amazonaws.com',
  'github-production-release-asset-2e65be.s3.amazonaws.com',
]);
const PUBLIC_CONNECT_SOURCES = new Set([
  "'self'", "'none'", 'api.github.com', 'raw.githubusercontent.com',
  STATIC_HOST, 'www.githubstatus.com', 'wss://alive.github.com',
]);
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const FORWARDED_REQUEST_HEADERS = [
  'accept', 'accept-language', 'range', 'if-range', 'if-match', 'if-none-match',
  'if-modified-since', 'if-unmodified-since', 'user-agent', 'x-requested-with',
  'x-pjax', 'x-pjax-container', 'turbo-frame', 'github-verified-fetch',
];
const HOP_BY_HOP_HEADERS = [
  'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization',
  'te', 'trailer', 'transfer-encoding', 'upgrade',
];
const URL_ATTRIBUTES = new Set(['href', 'src', 'action', 'poster', 'data-url', 'data-src', 'data-href', 'srcset']);
const HTML_ATTRIBUTE = /(\s+)([^\s"'<>/=]+)(\s*=\s*)("[^"]*"|'[^']*'|[^\s"'`=<>]+)/g;
// Match opening tags with quoted attributes, skipping comments and the contents of raw-text elements.
const HTML_TAG = /<!--[\s\S]*?-->|(<(script|style|textarea|title)(?=[\s/>])(?:[^"'<>]|"[^"]*"|'[^']*')*>)([\s\S]*?<\/\2\s*>|[\s\S]*$)|<[a-z][\w:-]*(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi;

function upstreamUrl(incoming) {
  const url = new URL(GITHUB);
  url.pathname = incoming.pathname;
  // Strip Makers preview parameters without re-encoding signed download queries.
  url.search = incoming.search.slice(1).split('&')
    .filter((part) => !/^(?:eo_token|eo_time)(?:=|$)/.test(part)).join('&');

  if (incoming.pathname.startsWith(ASSET_PREFIX)) {
    const assetPath = incoming.pathname.slice(ASSET_PREFIX.length);
    const separator = assetPath.indexOf('/');
    const host = assetPath.slice(0, separator);
    if (separator < 1 || !ASSET_HOSTS.has(host)) return null;
    url.hostname = host;
    url.pathname = assetPath.slice(separator);
  }

  return url;
}

function proxyLocation(target, origin) {
  const path = target.pathname + target.search + target.hash;
  if (target.origin === GITHUB && !ACCOUNT_PATH.test(target.pathname)) {
    return path.startsWith('//') ? origin + path : path;
  }
  if (ASSET_HOSTS.has(target.hostname)) return ASSET_PREFIX + target.hostname + path;
  return target.href;
}

function rewriteLocation(value, upstream, origin) {
  try {
    const target = new URL(value, upstream);
    if (target.protocol === 'https:' && !target.username && !target.password && !target.port) {
      return proxyLocation(target, origin);
    }
  } catch {
    // Invalid upstream redirect.
  }
  return null;
}

function rewriteHtmlUrl(value, origin) {
  // Leave relative links and HTML entity encoding in URLs intact.
  const match = /^((?:https:)?\/\/)([a-z0-9.-]+)(?=[/?#]|$)(.*)$/i.exec(value);
  if (!match) return value;
  const host = match[2].toLowerCase();
  const suffix = match[3];
  const path = suffix.startsWith('/') ? suffix : '/' + suffix;

  if (host === 'github.com') {
    if (ACCOUNT_PATH.test(path.split(/[?#]/, 1)[0])) return GITHUB + path;
    return path.startsWith('//') ? origin + path : path;
  }
  return ASSET_HOSTS.has(host) ? ASSET_PREFIX + host + path : value;
}

function rewriteHtml(html, origin) {
  return html.replace(HTML_TAG, (tag, opening, rawElement, tail) => {
    if (tag.startsWith('<!--')) return tag;
    const rewritten = (opening ?? tag).replace(HTML_ATTRIBUTE, (attribute, space, name, equals, token) => {
      const key = name.toLowerCase();
      if (!URL_ATTRIBUTES.has(key)) return attribute;
      const quoted = token.startsWith('"') || token.startsWith("'");
      const quote = quoted ? token[0] : '';
      const value = quoted ? token.slice(1, -1) : token;
      const rewrittenValue = key === 'srcset'
        ? value.replace(/(^\s*|,\s*)((?:https:)?\/\/[^\s,]+)/gi,
          (candidate, separator, url) => separator + rewriteHtmlUrl(url, origin))
        : rewriteHtmlUrl(value, origin);
      return space + name + equals + quote + rewrittenValue + quote;
    });
    return rewritten + (tail ?? '');
  });
}

function rewriteContentSecurityPolicy(policy, origin) {
  return policy.split(';').map((directive) => {
    const [name, ...sources] = directive.trim().split(/\s+/);
    if (!name || (name === 'upgrade-insecure-requests' && origin.startsWith('http:'))) return '';
    // Anonymous pages do not use the upstream policy's Actions, Copilot or upload endpoints.
    const allowed = name === 'connect-src' ? sources.filter((source) => PUBLIC_CONNECT_SOURCES.has(source)) : sources;
    if (name === 'connect-src' && allowed.length === 0) return "connect-src 'none'";
    if (allowed.includes("'self'")) return [name, ...allowed].join(' ');
    const localSources = allowed.flatMap((source) => {
      const match = /^(?:https:\/\/)?([a-z0-9.-]+)(\/[^ ]*)?$/i.exec(source);
      if (!match) return [];
      const [, host, path = '/'] = match;
      if (ASSET_HOSTS.has(host)) return [origin + ASSET_PREFIX + host + path];
      if (host === 'github.com' && path !== '/') return [origin + path];
      return [];
    });
    return [name, ...allowed, ...localSources].join(' ');
  }).filter(Boolean).join('; ');
}

function redirectResponse(status, location) {
  return new Response(null, {
    status,
    headers: { Location: location, 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' },
  });
}

function errorResponse(method, status, message, extraHeaders = {}) {
  return new Response(method === 'HEAD' ? null : message + '\n', {
    status,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

export async function onRequest({ request }) {
  const { method } = request;
  if (method !== 'GET' && method !== 'HEAD') {
    return errorResponse(method, 405, 'Method not allowed', { Allow: 'GET, HEAD' });
  }

  const incoming = new URL(request.url);
  const upstream = upstreamUrl(incoming);
  if (!upstream) return errorResponse(method, 404, 'Unknown GitHub asset host');
  const isGitHub = upstream.origin === GITHUB;
  if (isGitHub && ACCOUNT_PATH.test(upstream.pathname)) {
    return redirectResponse(302, upstream.href);
  }

  const requestHeaders = new Headers({ 'Accept-Encoding': 'identity' });
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const value = request.headers.get(name);
    if (value !== null) requestHeaders.set(name, value);
  }

  let response;
  try {
    response = await fetch(upstream.href, { method, headers: requestHeaders, redirect: 'manual' });
  } catch {
    return errorResponse(method, 502, 'Could not reach GitHub');
  }

  const location = response.headers.get('location');
  const redirect = location && REDIRECT_STATUSES.has(response.status);
  const rewrittenLocation = location && rewriteLocation(location, upstream, incoming.origin);
  if (redirect) {
    if (response.body) {
      try {
        await response.body.cancel();
      } catch {
        // The redirect only needs the status and destination.
      }
    }
    return rewrittenLocation
      ? redirectResponse(response.status, rewrittenLocation)
      : errorResponse(method, 502, 'Unsupported GitHub redirect');
  }

  const headers = new Headers(response.headers);
  for (const name of (headers.get('connection') ?? '').split(',')) {
    if (name.trim()) headers.delete(name.trim());
  }
  for (const name of HOP_BY_HOP_HEADERS) headers.delete(name);
  headers.delete('set-cookie');
  headers.delete('clear-site-data');
  headers.set('Cache-Control', 'private, no-store');
  headers.set('Referrer-Policy', 'no-referrer');

  if (location) {
    if (rewrittenLocation) headers.set('location', rewrittenLocation);
    else headers.delete('location');
  }

  const link = headers.get('link');
  if (link) {
    headers.set('link', link.replace(/<([^>]+)>/g, (entry, value) => {
      const rewritten = rewriteLocation(value, upstream, incoming.origin);
      return rewritten ? '<' + rewritten + '>' : entry;
    }));
  }

  const contentType = headers.get('content-type') ?? '';
  if (!isGitHub && upstream.hostname !== STATIC_HOST) {
    // User-controlled files share the proxy origin but must not run as documents or scripts.
    headers.set('Content-Security-Policy', "sandbox; default-src 'none'");
    headers.set('X-Content-Type-Options', 'nosniff');
    if (/^(?:text\/(?:html|css)|application\/xhtml\+xml|[^;]+\/(?:x-)?(?:java|ecma)script)(?:;|$)/i.test(contentType)) {
      headers.set('Content-Type', 'application/octet-stream');
      if (!headers.has('content-disposition')) headers.set('Content-Disposition', 'attachment');
    }
  }

  let body = method === 'HEAD' ? null : response.body;
  const rewritePage = isGitHub && /^text\/html\b/i.test(contentType) &&
    !headers.has('content-range') && !headers.has('content-disposition');
  if (rewritePage) {
    for (const name of ['content-length', 'content-encoding', 'content-digest', 'digest', 'etag', 'accept-ranges']) {
      headers.delete(name);
    }
    const policy = headers.get('content-security-policy');
    if (policy) headers.set('content-security-policy', rewriteContentSecurityPolicy(policy, incoming.origin));
    if (body) {
      try {
        body = rewriteHtml(await response.text(), incoming.origin);
      } catch {
        return errorResponse(method, 502, 'Could not read GitHub page');
      }
    }
  }

  return new Response(body, { status: response.status, headers });
}
