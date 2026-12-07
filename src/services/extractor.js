const { URL } = require("node:url");

const MAX_LINKS = 200;
const FETCH_TIMEOUT_MS = 20000;
const REQUEST_HEADERS = { 'User-Agent': 'LinkQueue/0.1 (personal download organiser)' };
const CHALLENGE_STATUSES = new Set([403, 429, 503]);
const CHALLENGE_PATTERNS = [
  /cf-browser-verification/i,
  /cf_chl_opt/i,
  /challenge-platform/i,
  /just a moment\.\.\./i,
  /verify you are human/i,
  /are you a robot/i,
  /g-recaptcha/i,
  /h-captcha/i,
  /cf-turnstile/i,
  /attention required!\s*\|\s*cloudflare/i,
];

function textFromHtml(value) {
  return value
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#(?:39|x27);/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeKeywords(keywords) {
  return String(keywords || "")
    .split(/[\n,]/)
    .map((word) => word.trim().toLowerCase())
    .filter(Boolean);
}

function isExcluded(url, text, keywords) {
  const candidate = `${url} ${text}`.toLowerCase();
  return keywords.find((keyword) => candidate.includes(keyword));
}

function findAnchors(html, domainHostname) {
  const matches = [];
  const anchorPattern = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  for (const match of html.matchAll(anchorPattern)) {
    const hrefMatch = match[1].match(/\bhref\s*=\s*["']([^"']+)["']/i);
    if (!hrefMatch) continue;
    try {
      // No base URL is supplied: relative and protocol-relative hrefs are ignored.
      const url = new URL(hrefMatch[1]);
      if (!['http:', 'https:'].includes(url.protocol)) continue;
      if (domainHostname && url.hostname.toLowerCase() !== domainHostname) continue;
      matches.push({
        url: url.toString(),
        text: textFromHtml(match[2]),
        attributes: match[1],
      });
    } catch {
      /* Ignore invalid URLs. */
    }
  }
  return matches;
}

function isVerificationChallenge(html, status) {
  if (CHALLENGE_STATUSES.has(status)) return true;
  if (!html) return false;
  return CHALLENGE_PATTERNS.some((pattern) => pattern.test(html));
}

function formatBlockReason(status, isChallenge, error) {
  if (error) return `Site not reachable (${error.message || 'network error'}).`;
  if (status && CHALLENGE_STATUSES.has(status)) return `Human verification or access check (HTTP ${status}).`;
  if (isChallenge) return 'Human verification challenge detected.';
  if (status) return `Page request failed (HTTP ${status}).`;
  return 'Site could not be reached.';
}

async function getHtml(url) {
  let response;
  try {
    response = await fetch(url, {
      redirect: "follow",
      headers: REQUEST_HEADERS,
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch (error) {
    return { ok: false, blocked: { url, text: 'Main page', reason: formatBlockReason(null, false, error), isMainPage: true } };
  }
  const type = response.headers.get("content-type") || "";
  if (!response.ok) {
    return { ok: false, blocked: { url, text: 'Main page', reason: formatBlockReason(response.status, false), isMainPage: true } };
  }
  if (!type.includes("text/html")) throw new Error("The URL did not return an HTML page.");
  const html = await response.text();
  if (isVerificationChallenge(html, response.status)) {
    return { ok: false, blocked: { url: response.url || url, text: 'Main page', reason: formatBlockReason(response.status, true), isMainPage: true } };
  }
  return { ok: true, html, finalUrl: response.url };
}

function normalizeDomain(domain) {
  if (!domain) return null;
  let url;
  try {
    url = new URL(domain.includes('://') ? domain : `https://${domain}`);
  } catch {
    throw new Error('Enter a valid http(s) domain URL.');
  }
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error('Enter a valid http(s) domain URL.');
  }
  return url.hostname.toLowerCase();
}

function formatExtractedLinks(links, finalUrl, keywords) {
  const unique = new Map();
  for (const link of links) if (!unique.has(link.url)) unique.set(link.url, link);

  return [...unique.values()].slice(0, MAX_LINKS).map((link) => {
    const excludedBy = isExcluded(link.url, link.text, keywords);
    return {
      ...link,
      sourceUrl: link.sourceUrl || finalUrl,
      type: link.type || "Download-page link",
      excluded: Boolean(excludedBy),
      excludedBy: excludedBy || null,
    };
  });
}

async function extractFromMainHtml(html, finalUrl, excludedKeywords, domainHostname) {
  const mainLinks = findAnchors(html, domainHostname);
  const links = mainLinks.map((link) => ({
    ...link,
    sourceUrl: finalUrl,
    type: "Page link",
  }));
  return {
    links: formatExtractedLinks(links, finalUrl, excludedKeywords),
    blockedPages: [],
    mainPageBlocked: false,
  };
}

async function extractLinks(pageUrl, excludedKeywords, domain) {
  let source;
  try {
    source = new URL(pageUrl).toString();
  } catch {
    throw new Error("Enter a valid http(s) page URL.");
  }
  if (!['http:', 'https:'].includes(new URL(source).protocol)) {
    throw new Error("Enter a valid http(s) page URL.");
  }

  const keywords = normalizeKeywords(excludedKeywords);
  const domainHostname = normalizeDomain(domain);
  const pageResult = await getHtml(source);
  if (!pageResult.ok) {
    return {
      links: [],
      blockedPages: [pageResult.blocked],
      mainPageBlocked: true,
    };
  }
  return extractFromMainHtml(pageResult.html, pageResult.finalUrl, keywords, domainHostname);
}

async function extractLinksFromHtml({ html, pageUrl, excludedKeywords, domain, isMainPage }) {
  const keywords = normalizeKeywords(excludedKeywords);
  const domainHostname = normalizeDomain(domain);
  if (isMainPage) {
    return extractFromMainHtml(html, pageUrl, keywords, domainHostname);
  }
  const links = findAnchors(html, domainHostname);
  const candidates = links.map((link) => ({
    ...link,
    sourceUrl: pageUrl,
    type: "Download-page link",
  }));
  return {
    links: formatExtractedLinks(candidates, pageUrl, keywords),
    blockedPages: [],
    mainPageBlocked: false,
  };
}

function buildDirectFileResult({ url, text, sourceUrl, excludedKeywords, domain }) {
  const domainHostname = normalizeDomain(domain);
  if (domainHostname && new URL(url).hostname.toLowerCase() !== domainHostname) {
    return [];
  }
  return formatExtractedLinks(
    [{ url, text: text || "Direct download", sourceUrl: sourceUrl || url, type: "Direct file" }],
    sourceUrl || url,
    normalizeKeywords(excludedKeywords),
  );
}

module.exports = {
  extractLinks,
  extractLinksFromHtml,
  buildDirectFileResult,
  isVerificationChallenge,
  CHALLENGE_STATUSES,
};
