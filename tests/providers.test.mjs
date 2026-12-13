import test from "node:test";
import assert from "node:assert/strict";
import {parse} from "../src/lib/parse.ts";
import {lookup} from "../src/lib/status.ts";

test("directory keeps SRV names and custom ports", () => {
  const [server] = parse("## Premium\n| play.example.com:24444<br>alt.example.com:32123<br>srv.example.com | SG | - | - | - |");
  assert.equal(server.ip, "play.example.com:24444");
  assert.deepEqual(server.routes.map(r => r.ip), ["alt.example.com:32123", "srv.example.com"]);
});

const observed = offset => new Date(Date.now()+offset).toISOString();
const fallback = (n=7) => Response.json({online:true,players:{online:n},expires_at:Date.now()+60000,retrieved_at:Date.now()-2000});

for(const newer of [true,false]){
  test("fallback is immediate and a "+(newer?"newer":"older")+" primary count is handled",async t=>{
    let finish;
    const delay = new Promise(resolve=>{finish=resolve});
    const calls = t.mock.method(globalThis,"fetch",async (url,opts)=>{
      if(url.includes("api.mcstatus.io")) return fallback();
      if(url.includes("mcapi.tr")) return new Response(null,{status:404});
      await delay;
      return Response.json({verdict:"online",players:{online:0},observedAt:observed(newer?-100:-10000),validUntil:observed(30000)});
    });
    const updates=[];
    const result=await lookup("play.example.com:24444",{update:r=>updates.push(r.players)});
    assert.equal(result.players,7);
    assert.equal(calls.mock.callCount(),3);
    const [url,options]=calls.mock.calls.find(c=>c.arguments[0].includes("mcapi.tr")).arguments;
    assert.equal(options.method,"HEAD");
    assert.equal(url,"https://mcapi.tr/api/v1/simple/play.example.com%3A24444?edition=java");
    finish();
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(updates,newer?[7,0]:[7]);
  });
}

test("a fast online response shows before a count and icon arrive",async t=>{
  let release;
  const gate=new Promise(resolve=>{release=resolve});
  const urls=[];
  t.mock.method(globalThis,"fetch",async url=>{
    urls.push(url);
    if(url.includes("/simple/"))return new Response(null);
    await gate;
    if(url.includes("api.mcstatus.io"))return fallback();
    if(url.includes("dynamic"))return new Response("icon",{headers:{"Content-Type":"image/webp"}});
    return Response.json({verdict:"online",players:{online:25},validUntil:observed(-500)});
  });
  let loaded;
  const icon=new Promise(resolve=>{loaded=resolve});
  const values=[];
  const result=await lookup("example.com",{update:r=>values.push(r.players),onIcon:loaded});
  assert.equal(result.online,true);
  assert.equal(result.players,null);
  assert.equal(urls.length,4);
  assert.ok(urls.includes("https://mcapi.tr/api/v1/icon/dynamic?address=example.com&size=64&format=webp"));
  release();
  await icon;
  assert.deepEqual(values,[null,7]);
});

test("routes only query status providers, with offline and unavailable distinguished",async t=>{
  const calls=t.mock.method(globalThis,"fetch",async url=>new Response(null,{status:url.includes("/simple/")?404:503}));
  assert.equal((await lookup("route.example.com",{route:true})).online,false);
  assert.equal(calls.mock.callCount(),2);
  calls.mock.mockImplementation(async()=>new Response(null,{status:503}));
  assert.equal(await lookup("route.example.com",{route:true}),null);
});
