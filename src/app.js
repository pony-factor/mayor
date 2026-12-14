"use strict";
const {createHmac, timingSafeEqual, sign} = require("node:crypto");
const {github, run} = require("./index");
const {parseCommand} = require("./governance");

const apiUrl = "https://api.github.com";
const maxBody = 1024 * 1024;

function verifySignature(raw, signature, secret) {
  if (!secret || typeof signature !== "string" || !/^sha256=[a-f0-9]{64}$/i.test(signature)) return false;
  const expected = createHmac("sha256", secret).update(raw).digest();
  return timingSafeEqual(expected, Buffer.from(signature.slice(7), "hex"));
}

function appJwt(appId, privateKey, now = Math.floor(Date.now()/1000)) {
  if (!appId || !privateKey) throw new Error("App authentication is not configured");
  const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
  const input = encode({alg:"RS256",typ:"JWT"}) + "." + encode({iat:now-60,exp:now+540,iss:String(appId)});
  return input + "." + sign("RSA-SHA256", Buffer.from(input), privateKey.replace(/\\n/g,"\n")).toString("base64url");
}

async function installationToken(event, settings, makeApi = github) {
  const installation = event.installation?.id;
  const repository = event.repository?.id;
  if (!Number.isSafeInteger(installation) || installation<1 || !Number.isSafeInteger(repository) || repository<1) throw new Error("Invalid installation or repository ID");
  const jwt = appJwt(settings.appId,settings.privateKey);
  const result = await makeApi(jwt,apiUrl).request("/app/installations/"+installation+"/access_tokens","POST",{
    repository_ids:[repository],
    permissions:{issues:"write",pull_requests:"read",contents:"read",metadata:"read"}
  });
  if (typeof result.token!=="string" || !result.token) throw new Error("GitHub did not return an installation token");
  return result.token;
}

function isCommand(event) {
  const command = parseCommand(event.comment?.body);
  return event.action==="created" && event.issue?.state==="open" && event.sender?.type==="User" &&
    event.comment?.user?.login===event.sender.login && !!command && command.action!=="vote" &&
    /^[a-z0-9_.-]+\/[a-z0-9_.-]+$/i.test(event.repository?.full_name || "") &&
    Number.isSafeInteger(event.issue.number) && event.issue.number>0 &&
    Number.isSafeInteger(event.comment.id) && event.comment.id>0;
}

async function processDelivery({raw,signature,eventType},settings,dependencies={}) {
  if (!settings.webhookSecret) return {status:503,message:"Webhook not configured"};
  if (!verifySignature(raw,signature,settings.webhookSecret)) return {status:401,message:"Invalid signature"};
  if (eventType!=="issue_comment") return {status:200,message:"Ignored"};
  let event;
  try {event=JSON.parse(raw.toString("utf8"));} catch {return {status:400,message:"Invalid JSON"};}
  if (!event || !isCommand(event)) return {status:200,message:"Ignored"};
  if (!settings.appId || !settings.privateKey) return {status:503,message:"App credentials not configured"};
  const makeApi=dependencies.makeApi || github;
  const token=await (dependencies.getToken || installationToken)(event,settings,makeApi);
  await (dependencies.run || run)(event,makeApi(token,apiUrl),{
    botLogin:settings.botLogin || "mayor-pony[bot]",
    registryRepo:settings.registryRepo,
    registryPath:settings.registryPath,
    publicApi:makeApi(null,apiUrl),
    requireCurrentComment:true
  });
  return {status:200,message:"Processed"};
}

async function readBody(req) {
  const chunks=[];
  let length=0;
  for await (const chunk of req) {
    const bytes=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk);
    length+=bytes.length;
    if(length>maxBody) throw Object.assign(new Error("Payload too large"),{status:413});
    chunks.push(bytes);
  }
  return Buffer.concat(chunks);
}

function configuration(env=process.env) {
  return {appId:env.GITHUB_APP_ID,privateKey:env.GITHUB_APP_PRIVATE_KEY,webhookSecret:env.GITHUB_WEBHOOK_SECRET,
    botLogin:env.MAYOR_BOT_LOGIN,registryRepo:env.MAYOR_REGISTRY_REPOSITORY,registryPath:env.MAYOR_REGISTRY_PATH};
}

async function webhook(req,res) {
  res.setHeader("Content-Type","text/plain; charset=utf-8");
  res.setHeader("Cache-Control","no-store");
  if(req.method!=="POST") {res.setHeader("Allow","POST");res.statusCode=405;res.end("Method not allowed");return;}
  try {
    const raw=await readBody(req);
    const result=await processDelivery({raw,signature:req.headers["x-hub-signature-256"],eventType:req.headers["x-github-event"]},configuration());
    res.statusCode=result.status;res.end(result.message);
  } catch(error) {
    // Never log payloads, credentials, headers, or upstream error bodies.
    console.error("Mayor webhook processing failed");
    res.statusCode=error.status===413?413:500;
    res.end(res.statusCode===413?"Payload too large":"Processing failed");
  }
}

module.exports={verifySignature,appJwt,installationToken,isCommand,processDelivery,readBody,configuration,webhook};
