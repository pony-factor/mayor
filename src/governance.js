function parseCommand(body) {
  const match = /^\/mayor (ping|request|status|vote) ([a-z][a-z0-9-]{0,39})(?: ([a-z0-9]+))?$/i.exec(String(body).trim());
  if (!match) return null;
  const [,rawAction,rawGroup,arg] = match, action=rawAction.toLowerCase(), group=rawGroup.toLowerCase();
  if (action==="vote") return ["approve","against","abstain"].includes(arg?.toLowerCase()) ? {action,group,vote:arg.toLowerCase()} : null;
  if (action==="ping" && arg!==undefined) return null;
  if (arg!==undefined && !/^[1-9]\d{0,2}$/.test(arg)) return null;
  return {action,group,required:arg===undefined?undefined:Number(arg)};
}

function readGroup(registry, group) {
  const entry=registry?.groups && Object.hasOwn(registry.groups,group) ? registry.groups[group] : null;
  if (!entry || !Array.isArray(entry.members) || !entry.members.length || entry.members.length>50) throw new Error("Unknown group or invalid roster (1–50 members required)");
  const members=entry.members.map(name=>{
    if (typeof name!=="string" || !/^[a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38}$/i.test(name)) throw new Error("Invalid GitHub login in registry");
    return name.toLowerCase();
  });
  if (new Set(members).size!==members.length) throw new Error("Duplicate registry login");
  const required=entry.requiredApprovals ?? members.length;
  if (!Number.isInteger(required)||required<1||required>members.length) throw new Error("Invalid registry approval threshold");
  return {members,required};
}

function summarize({group,roster,issue,comments=[],reviews=[],reviewComments=[],reactions=[],headSha,priorMentions=[],required}) {
  const login=user=>user?.login?.toLowerCase();
  const author=login(issue.user);
  const eligible=roster.members.filter(name=>!headSha||name!==author);
  const threshold=required ?? roster.required;
  if (!Number.isInteger(threshold)||threshold<1||threshold>roster.members.length) throw new Error("Threshold exceeds the registered group size");
  const interacted=new Set([author,...[...comments,...reviews,...reviewComments,...reactions].map(item=>login(item.user))]);
  const decisions=new Map();
  if (headSha) {
    for (const review of [...reviews].sort((a,b)=>String(a.submitted_at??"").localeCompare(String(b.submitted_at??""))||a.id-b.id)) {
      const name=login(review.user);
      if (!eligible.includes(name)) continue;
      if (review.state==="APPROVED") decisions.set(name,review.commit_id===headSha?"approved":"stale approval");
      if (review.state==="CHANGES_REQUESTED") decisions.set(name,"changes requested");
      if (review.state==="DISMISSED") decisions.set(name,"dismissed");
    }
  } else {
    for (const comment of [...comments].sort((a,b)=>String(a.created_at).localeCompare(String(b.created_at))||a.id-b.id)) {
      const name=login(comment.user), command=parseCommand(comment.body);
      if (eligible.includes(name)&&command?.action==="vote"&&command.group===group) decisions.set(name,({approve:"approved",against:"against",abstain:"abstained"})[command.vote]);
    }
  }
  const rows=roster.members.map(name=>({name,eligible:eligible.includes(name),status:!eligible.includes(name)?"PR author (ineligible)":decisions.get(name)??(interacted.has(name)?"participated; no vote":"no participation"),interacted:interacted.has(name)}));
  return {rows,threshold,eligibleCount:eligible.length,approved:rows.filter(row=>row.status==="approved").length,notify:rows.filter(row=>row.eligible&&!row.interacted&&!priorMentions.includes(row.name)).map(row=>row.name)};
}

function render({group,action,summary,source,marker,headSha}) {
  const notify=action==="status"?[]:summary.notify;
  const lines=[`### Mayor: ${group}`,`Registry: ${source}`,`Eligible approvals: **${summary.approved}/${summary.threshold} required** (${summary.approved>=summary.threshold?"threshold met":"threshold not met"}; ${summary.eligibleCount} eligible).`,headSha?`Reviews counted for current head \`${headSha}\`.`:`Issue votes: \`/mayor vote ${group} approve\`, \`against\`, or \`abstain\` (repeat the full command to change your vote).`,...(summary.threshold>summary.eligibleCount?["The configured threshold exceeds the eligible roster; a maintainer must adjust it."]:[]),"", "Authorized roster and participation:",...summary.rows.map(row=>`- \`${row.name}\` — ${row.status}`),"",notify.length?`Requested to participate: ${notify.map(name=>"@"+name).join(" ")}`:action==="status"?"Status only; no notifications sent.":"No new mentions; eligible members have participated or were already notified.","","This is a registry-based tally, not a GitHub merge rule.",`<!-- mayor:${marker}:${notify.join(",")} -->`];
  return lines.join("\n");
}

module.exports = { parseCommand, readGroup, summarize, render };
