// Syncs the "Latest writing" and "Where I'm speaking next" README sections
// with https://iobert.me/latest.json. Dependency-free; requires Node 22+.
// Exits non-zero (without touching the README) on any fetch, schema or marker problem.
import { readFile, writeFile } from "node:fs/promises";

const FEED_URL = "https://iobert.me/latest.json";
const README_PATH = new URL("../../README.md", import.meta.url);
const WRITING_COUNT = 3;
const NO_TALK_TEXT =
  "Nothing scheduled right now. [Invite me to speak](https://iobert.me/speaking).";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function parseDate(value) {
  if (typeof value !== "string" || !DATE_RE.test(value)) {
    throw new Error(`Invalid date: ${JSON.stringify(value)}`);
  }
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) throw new Error(`Invalid date: ${value}`);
  return date;
}

const fmt = (options) =>
  new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...options });
const monthYear = fmt({ month: "short", year: "numeric" }); // "Oct 2026"
const fullDate = fmt({ month: "long", day: "numeric", year: "numeric" }); // "April 28, 2027"

const escapeLinkText = (text) => text.replace(/([\[\]])/g, "\\$1");

function requireString(obj, key, where) {
  if (typeof obj[key] !== "string" || obj[key] === "") {
    throw new Error(`${where}: "${key}" must be a non-empty string`);
  }
  return obj[key];
}

function renderWriting(items) {
  if (!Array.isArray(items)) throw new Error('"latestWriting" must be an array');
  if (items.length === 0) throw new Error('"latestWriting" is empty');
  return items
    .slice(0, WRITING_COUNT)
    .map((item, i) => {
      const where = `latestWriting[${i}]`;
      const title = requireString(item, "title", where);
      const url = requireString(item, "url", where);
      const date = monthYear.format(parseDate(item.date));
      if (item.publication != null && typeof item.publication !== "string") {
        throw new Error(`${where}: "publication" must be a string or null`);
      }
      const source = item.publication ? `${item.publication}, ${date}` : date;
      return `- [${escapeLinkText(title)}](${url}) · ${source}`;
    })
    .join("\n");
}

function renderSpeaking(talks) {
  if (!Array.isArray(talks)) throw new Error('"upcomingTalks" must be an array');
  const today = new Date().toISOString().slice(0, 10);
  // Validate dates first, then drop past talks in case the feed is stale.
  const upcoming = talks.filter((talk) => {
    parseDate(talk.date);
    return talk.date >= today;
  });
  if (upcoming.length === 0) return NO_TALK_TEXT;

  const talk = upcoming[0];
  const title = requireString(talk, "title", "upcomingTalks[0]");
  const event = requireString(talk, "event", "upcomingTalks[0]");
  const location = requireString(talk, "location", "upcomingTalks[0]");
  const lang = talk.language === "de" ? " (German)" : "";
  const eventText = talk.eventUrl
    ? `[${escapeLinkText(event)}](${talk.eventUrl})`
    : event;
  return `- **${title}**${lang} at ${eventText}, ${location} · ${fullDate.format(parseDate(talk.date))}`;
}

function replaceBetween(text, name, content) {
  const start = `<!-- ${name}:start -->`;
  const end = `<!-- ${name}:end -->`;
  const startIdx = text.indexOf(start);
  const endIdx = text.indexOf(end);
  if (startIdx === -1 || endIdx === -1) throw new Error(`Missing ${name} markers in README`);
  if (endIdx < startIdx) throw new Error(`${name} markers are in the wrong order`);
  if (text.indexOf(start, startIdx + 1) !== -1 || text.indexOf(end, endIdx + 1) !== -1) {
    throw new Error(`Duplicate ${name} markers in README`);
  }
  return `${text.slice(0, startIdx + start.length)}\n${content}\n${text.slice(endIdx)}`;
}

async function main() {
  const res = await fetch(FEED_URL, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`Fetching ${FEED_URL} failed: HTTP ${res.status}`);
  const data = await res.json();
  if (data === null || typeof data !== "object") throw new Error("Feed is not a JSON object");
  if (data.version !== 1) throw new Error(`Unsupported feed version: ${JSON.stringify(data.version)}`);

  const writing = renderWriting(data.latestWriting);
  const speaking = renderSpeaking(data.upcomingTalks);

  const original = await readFile(README_PATH, "utf8");
  let updated = replaceBetween(original, "writing", writing);
  updated = replaceBetween(updated, "speaking", speaking);

  if (updated === original) {
    console.log("README already up to date.");
    return;
  }
  await writeFile(README_PATH, updated);
  console.log("README updated.");
}

main().catch((err) => {
  console.error(`update-readme: ${err.message}`);
  process.exit(1);
});
