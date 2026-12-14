"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {parseCommand, readGroup, summarize, render} = require("../src/governance");
const {run} = require("../src/index");

const registry = {groups:{stewards:{members:["Alice","Bob","Carol"],requiredApprovals:2}}};
const roster = readGroup(registry,"stewards");
const user = login => ({login,type:"User"});
const issue = {number:7,state:"open",user:user("author")};
const comment = (login,body,id) => ({user:user(login),body,id,created_at:"2026-01-01T00:00:00Z"});
test("strict commands and roster validation",()=>{
  assert.deepEqual(parseCommand("/mayor request Stewards 2"),{action:"request",group:"stewards",required:2});
  assert.equal(parseCommand("quoted /mayor ping stewards"),null);
  assert.equal(parseCommand("/mayor ping stewards 2"),null);
  assert.equal(parseCommand("/mayor vote stewards maybe"),null);
  assert.throws(()=>readGroup({groups:{stewards:{members:["alice","ALICE"]}}},"stewards"));
  assert.throws(()=>readGroup({groups:{stewards:{members:["@everyone"]}}},"stewards"));
  assert.throws(()=>readGroup(registry,"constructor"));
});
test("issue votes use latest explicit vote; participation and notifications differ",()=>{
  const summary = summarize({group:"stewards",roster,issue,comments:[
    comment("Alice","/mayor vote stewards approve",1),
    comment("Alice","/mayor vote stewards abstain",2),
    comment("outsider","/mayor vote stewards approve",3),
    comment("Bob","discussion",4)
  ],priorMentions:["carol"]});
  assert.equal(summary.approved,0);
  assert.deepEqual(summary.notify,[]);
  assert.equal(summary.rows[0].status,"abstained");
  assert.equal(summary.rows[1].status,"participated; no vote");
});
test("PR decisions are current-head, latest decisive review, and exclude author",()=>{
  const summary = summarize({group:"stewards",roster,issue:{...issue,user:user("Carol")},headSha:"current",reviews:[
    {user:user("Alice"),state:"APPROVED",commit_id:"old",id:1},
    {user:user("Bob"),state:"APPROVED",commit_id:"current",id:2},
    {user:user("Bob"),state:"COMMENTED",commit_id:"current",id:3},
    {user:user("Carol"),state:"APPROVED",commit_id:"current",id:4}
  ]});
  assert.equal(summary.approved,1);
  assert.equal(summary.rows[0].status,"stale approval");
  assert.equal(summary.rows[2].eligible,false);
  assert.deepEqual(summary.notify,[]);
});
test("status never mentions; issue reactions suppress notification, not count as votes",()=>{
  const summary = summarize({group:"stewards",roster,issue,reactions:[{user:user("Alice")}],priorMentions:["bob"]});
  assert.deepEqual(summary.notify,["carol"]);
  assert.equal(summary.approved,0);
  assert.ok(!render({group:"stewards",action:"status",summary,source:"registry",marker:"stewards:1"}).includes("@carol"));
  assert.ok(render({group:"stewards",action:"request",summary,source:"registry",marker:"stewards:1"}).includes("@carol"));
});
function fakeApi({permission="write",comments=[],registryVisibility="public"}={}) {
  const posts=[];
  const calls=[];
  const api={
    async request(path,method="GET",body) {
      calls.push(path);
      if(path.endsWith("/permission")) return {permission};
      if(path==="/repos/example/project") return {visibility:registryVisibility,default_branch:"main"};
      if(path.includes("/contents/")) return {type:"file",encoding:"base64",size:100,sha:"abc",content:Buffer.from(JSON.stringify(registry)).toString("base64")};
      if(path==="/repos/example/project/issues/7") return issue;
      if(method==="POST"&&path.endsWith("/comments")) {posts.push(body.body);return {id:8};}
      throw Error("Unexpected path "+path);
    },
    async list(path) {
      if(path.endsWith("/comments")) return comments;
      if(path.endsWith("/reactions")) return [];
      throw Error("Unexpected list "+path);
    }
  };
  return {api,posts,calls};
}
const event={action:"created",issue,comment:comment("maintainer","/mayor request stewards 2",9),sender:user("maintainer"),repository:{full_name:"example/project"}};
test("handler checks access and posts only nonparticipating members",async()=>{
  const {api,posts}=fakeApi({comments:[comment("Alice","comment",1)]});
  await run(event,api,{});
  assert.equal(posts.length,1);
  assert.match(posts[0],/@bob @carol/);
  assert.doesNotMatch(posts[0],/@alice/);
});
test("handler rejects unauthorized, ignores retries and fails closed for private registry",async()=>{
  const denied=fakeApi({permission:"read"});
  await run(event,denied.api,{});
  assert.equal(denied.calls.length,1);
  assert.equal(denied.posts.length,0);
  const repeated=fakeApi({comments:[{user:{login:"github-actions[bot]",type:"Bot"},body:"<!-- mayor:stewards:9:bob -->"}]});
  await run(event,repeated.api,{});
  assert.equal(repeated.posts.length,0);
  const privateRepo=fakeApi({registryVisibility:"private"});
  await assert.rejects(run(event,privateRepo.api,{}),/public registry/);
  assert.equal(privateRepo.posts.length,0);
});

test("app checks that the command is still present and skips its own prior reply",async()=>{
  const settings={botLogin:"mayor-pony[bot]",requireCurrentComment:true};
  const removed=fakeApi();
  await run(event,removed.api,settings);
  assert.equal(removed.posts.length,0);
  const current=fakeApi({comments:[event.comment]});
  await run(event,current.api,settings);
  assert.equal(current.posts.length,1);
  const repeated=fakeApi({comments:[event.comment,{user:{login:"mayor-pony[bot]",type:"Bot"},body:"<!-- mayor:stewards:9:bob -->"}]});
  await run(event,repeated.api,settings);
  assert.equal(repeated.posts.length,0);
});
