"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {createHmac,generateKeyPairSync,verify} = require("node:crypto");
const {Readable} = require("node:stream");
const {verifySignature,appJwt,installationToken,processDelivery,readBody} = require("../src/app");

const secret="synthetic-secret";
const {privateKey,publicKey}=generateKeyPairSync("rsa",{modulusLength:2048});
const settings={appId:"123",privateKey:privateKey.export({type:"pkcs8",format:"pem"}),webhookSecret:secret};
const user={type:"User",login:"maintainer"};
const event={action:"created",sender:user,comment:{id:99,user,body:"/mayor status stewards"},issue:{number:7,state:"open"},repository:{id:10,full_name:"example/project"},installation:{id:20}};
function delivery(eventType="issue_comment",payload=event) {
  const raw=Buffer.from(JSON.stringify(payload));
  return {raw,eventType,signature:"sha256="+createHmac("sha256",secret).update(raw).digest("hex")};
}
test("HMAC verifies exact bytes and rejects tampering or malformed signatures",()=>{
  const {raw,signature}=delivery();
  assert.equal(verifySignature(raw,signature,secret),true);
  assert.equal(verifySignature(Buffer.concat([raw,Buffer.from(" ")]),signature,secret),false);
  assert.equal(verifySignature(raw,"sha256=00",secret),false);
  assert.equal(verifySignature(raw,signature,"wrong"),false);
});
test("JWT is signed with RSA and expires within ten minutes",()=>{
  const token=appJwt("123",settings.privateKey,1000);
  const [header,payload,signature]=token.split(".");
  assert.deepEqual(JSON.parse(Buffer.from(payload,"base64url")),{iat:940,exp:1540,iss:"123"});
  assert.equal(verify("RSA-SHA256",Buffer.from(header+"."+payload),publicKey,Buffer.from(signature,"base64url")),true);
});
test("installation token request scopes repository and write access",async()=>{
  const token=await installationToken(event,settings,(jwt,url)=>({
    async request(path,method,body) {
      assert.equal(url,"https://api.github.com");
      assert.equal(jwt.split(".").length,3);
      assert.equal(path,"/app/installations/20/access_tokens");
      assert.equal(method,"POST");
      assert.deepEqual(body.repository_ids,[10]);
      assert.deepEqual(body.permissions,{issues:"write",pull_requests:"read",contents:"read",metadata:"read"});
      return {token:"fake-token"};
    }
  }));
  assert.equal(token,"fake-token");
  await assert.rejects(installationToken({...event,installation:{id:0}},settings),/Invalid installation/);
});
test("only a verified human command reaches the runner",async()=>{
  let calls=0;
  const deps={getToken:async()=> "fake-token",makeApi:token=>({token}),run:async(e,api,opts)=>{
    calls++;
    assert.equal(e.comment.id,99);
    assert.equal(api.token,"fake-token");
    assert.equal(opts.botLogin,"mayor-pony[bot]");
    assert.equal(opts.requireCurrentComment,true);
    assert.equal(opts.publicApi.token,null);
  }};
  assert.equal((await processDelivery(delivery(),settings,deps)).status,200);
  assert.equal(calls,1);
  assert.equal((await processDelivery({...delivery(),signature:"invalid"},settings,deps)).status,401);
  assert.equal((await processDelivery(delivery("pull_request_review"),settings,deps)).message,"Ignored");
  assert.equal((await processDelivery(delivery("issue_comment",{...event,sender:{...user,type:"Bot"}}),settings,deps)).message,"Ignored");
  assert.equal((await processDelivery(delivery("issue_comment",{...event,comment:{...event.comment,body:"/mayor vote stewards approve"}}),settings,deps)).message,"Ignored");
  assert.equal((await processDelivery(delivery(),{},deps)).status,503);
  assert.equal(calls,1);
});
test("raw request body is preserved and bounded",async()=>{
  const body=await readBody(Readable.from([Buffer.from("{ "),Buffer.from("}")]));
  assert.equal(body.toString(),"{ }");
  await assert.rejects(readBody(Readable.from([Buffer.alloc(1024*1024+1)])),/Payload too large/);
});
