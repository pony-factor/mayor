"use strict";
const fs = require("node:fs");
const { parseCommand, readGroup, summarize, render } = require("./governance");

function github(token, apiUrl) {
  async function request(path, method = "GET", body) {
    const response = await fetch(apiUrl + path, {
      method,
      headers: {
        ...(token ? {Authorization: "Bearer " + token} : {}),
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "mayor-governance",
        ...(body ? {"Content-Type": "application/json"} : {})
      },
      ...(body ? {body: JSON.stringify(body)} : {}),
      signal: AbortSignal.timeout(30000),
      redirect: "error"
    });
    if (!response.ok) throw new Error(method + " " + path.split("?")[0] + " returned " + response.status);
    return response.json();
  }
  async function list(path) {
    const result = [];
    for (let page = 1; page <= 100; page++) {
      const batch = await request(path + (path.includes("?") ? "&" : "?") + "per_page=100&page=" + page);
      if (!Array.isArray(batch)) throw new Error("Expected paginated GitHub response");
      result.push(...batch);
      if (batch.length < 100) return result;
    }
    throw new Error("Pagination safety limit reached; refusing incomplete tally");
  }
  return {request, list};
}

async function run(event, api, settings) {
  if (event.action !== "created" || !event.issue || !event.comment || event.issue.state !== "open" || event.sender?.type !== "User") return;
  const command = parseCommand(event.comment.body);
  if (!command || command.action === "vote") return;
  const repo = event.repository.full_name;
  const actor = event.sender.login;
  const permission = await api.request("/repos/" + repo + "/collaborators/" + encodeURIComponent(actor) + "/permission");
  if (!["admin", "maintain", "write"].includes(permission.permission)) return;
  const registryRepo = settings.registryRepo || repo;
  const registryPath = settings.registryPath || ".github/mayor.json";
  if (!/^[\w.-]+\/[\w.-]+$/.test(registryRepo) || !/^[\w./-]+$/.test(registryPath) || registryPath.split("/").some(part=>!part || part==="." || part==="..")) throw new Error("Invalid registry location");
  const registryApi = registryRepo.toLowerCase() === repo.toLowerCase() ? api : (settings.publicApi || api);
  const registryMetadata = await registryApi.request("/repos/" + registryRepo);
  if (registryMetadata.private || registryMetadata.visibility !== "public") throw new Error("Mayor requires a public registry repository");
  const path = registryPath.split("/").map(encodeURIComponent).join("/");
  const registryFile = await registryApi.request("/repos/" + registryRepo + "/contents/" + path + "?ref=" + encodeURIComponent(registryMetadata.default_branch));
  if (registryFile.type !== "file" || registryFile.encoding !== "base64" || registryFile.size > 65536) throw new Error("Registry must be a small JSON file");
  const roster = readGroup(JSON.parse(Buffer.from(registryFile.content,"base64").toString("utf8")),command.group);
  const number = event.issue.number;
  const issuePath = "/repos/" + repo + "/issues/" + number;
  const issue = await api.request(issuePath);
  if (issue.state !== "open") return;
  const comments = await api.list(issuePath + "/comments");
  if (settings.requireCurrentComment && !comments.some(comment=>comment.id===event.comment.id && comment.body===event.comment.body && comment.user?.login?.toLowerCase()===actor.toLowerCase())) return;
  const marker = command.group + ":" + event.comment.id;
  const previous = new Set();
  for (const comment of comments) {
    if (comment.user?.login !== (settings.botLogin || "github-actions[bot]") || comment.user?.type !== "Bot") continue;
    const match = /<!-- mayor:([a-z][a-z0-9-]{0,39}):(\d+):([a-z0-9,-]*) -->\s*$/.exec(comment.body);
    if (!match || match[1] !== command.group) continue;
    if (match[2] === String(event.comment.id)) return;
    for (const name of match[3].split(",")) if (name) previous.add(name);
  }
  let headSha, reviews = [], reviewComments = [];
  if (issue.pull_request) {
    const prPath = "/repos/" + repo + "/pulls/" + number;
    const pr = await api.request(prPath);
    if (pr.state !== "open") return;
    headSha = pr.head.sha;
    [reviews, reviewComments] = await Promise.all([api.list(prPath + "/reviews"), api.list(prPath + "/comments")]);
    const latest = await api.request(prPath);
    if (latest.head.sha !== headSha || latest.state !== "open") throw new Error("PR changed during tally; rerun the command");
  }
  const reactions = await api.list(issuePath + "/reactions");
  const summary = summarize({group:command.group, roster, issue, comments, reviews, reviewComments, reactions, headSha, priorMentions:[...previous], required:command.required});
  const source = "[public registry](https://github.com/" + registryRepo + "/blob/" + encodeURIComponent(registryMetadata.default_branch) + "/" + path + ") (blob `" + registryFile.sha + "`)";
  const body = render({group:command.group, action:command.action, summary, source, marker, headSha});
  await api.request(issuePath + "/comments","POST",{body});
}

if (require.main === module) {
  const event = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
  const token = process.env.INPUT_TOKEN;
  if (!token) throw new Error("Missing GitHub token");
  run(event, github(token, process.env.GITHUB_API_URL || "https://api.github.com"), {
    registryRepo: process.env["INPUT_REGISTRY-REPOSITORY"],
    registryPath: process.env["INPUT_REGISTRY-PATH"]
  }).catch(error=>{ console.error(error.message); process.exitCode=1; });
}
module.exports = {github, run};
