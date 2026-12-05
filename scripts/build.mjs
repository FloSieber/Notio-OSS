import {spawn} from "node:child_process";
import {randomBytes} from "node:crypto";

// Build with a deliberately unreachable synthetic database configuration.
// Never load an existing installation's credentials just to compile code.
const child=spawn(process.execPath,["node_modules/next/dist/bin/next","build"],{
 stdio:["inherit","pipe","pipe"],
 env:{...process.env,NEXT_TELEMETRY_DISABLED:"1",
  DATABASE_URL:"postgresql://notio_build@127.0.0.1:1/notio_oss_build",
  BETTER_AUTH_URL:"https://notio-build.invalid",
  BETTER_AUTH_SECRET:randomBytes(32).toString("base64"),
  BETTER_AUTH_TRUSTED_PROXIES:""},
});
let recentOutput="";
let duplicateCrdt=false;
function observe(chunk,stream){
 stream.write(chunk);
 recentOutput=(recentOutput+chunk.toString()).slice(-8192);
 if(recentOutput.includes("Yjs was already imported"))duplicateCrdt=true;
}
child.stdout.on("data",chunk=>observe(chunk,process.stdout));
child.stderr.on("data",chunk=>observe(chunk,process.stderr));
const status=await new Promise((resolve,reject)=>{
 child.once("error",()=>reject(new Error("Unable to start the production build.")));
 child.once("close",code=>resolve(code??1));
});
if(duplicateCrdt){
 console.error("Build rejected: multiple server CRDT module instances must be resolved.");
 process.exitCode=1;
}else process.exitCode=status;
