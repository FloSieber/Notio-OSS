import {execFileSync} from "node:child_process";
import {readFile,lstat} from "node:fs/promises";
import path from "node:path";

const root=process.cwd();
const files=execFileSync("git",["ls-files","-z"],{encoding:"utf8"}).split("\0").filter(Boolean);
if(!files.length) throw new Error("Stage the complete candidate before checking publication.");
const findings=[];
const productionNames=["viral"+"you","nova"+"mira"];
const token=/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[A-Z0-9]{16}|sk-(?:ant-)?[A-Za-z0-9_-]{24,})\b/;
const allowedHost=(host)=>["localhost","127.0.0.1","[::1]","example.com","example.org","www.w3.org"].includes(host)||/\.(?:test|invalid|example)$/.test(host);
for(const file of files){
 const absolute=path.resolve(root,file);
 if(!absolute.startsWith(root+path.sep))throw new Error("Path outside candidate.");
 const stat=await lstat(absolute);
 const fail=(reason)=>findings.push({file,reason});
 if(stat.isSymbolicLink()){fail("symbolic link");continue;}
 if(/(?:^|\/)(?:\.env(?:\..*)?|secrets|credentials|\.gitmodules)$/.test(file)&&file!==".env.example")fail("environment/credential/submodule path");
 if(/\.(?:pem|key|p12|pfx|db|sqlite3?|dump|bak|zip|tar|gz|png|jpe?g|ico|webp)$/i.test(file))fail("private material or unreviewed binary/archive");
 const bytes=await readFile(absolute);
 if(bytes.includes(0)){fail("binary content");continue;}
 const text=bytes.toString("utf8");
 if(token.test(text)||/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/.test(text))fail("credential pattern");
 // Public upstream notices can contain contributor contacts and historical paths.
 // They are retained intact for attribution, not treated as application config.
 if(file.startsWith("LICENSES/"))continue;
 if(productionNames.some(name=>text.toLowerCase().includes(name)))fail("production reference");
 if(/(?:[A-Z]:[\\/]Users[\\/]|\/(?:Users|home)\/)[^\s"'<>]+/.test(text))fail("personal filesystem path");
 if(!file.startsWith("docs/")&&!file.endsWith(".md")){
  for(const match of text.matchAll(/[\w.+-]+@([\w.-]+\.[A-Za-z]{2,})/g)){
   if(!allowedHost(match[1]))fail("non-example contact in source/config");
  }
 }
 if(/\.(?:tsx?|mts|mjs|json|yml)$/.test(file)&&file!=="package-lock.json"&&file!=="package.json"&&file!=="docs/DEPENDENCIES.json"){
  for(const match of text.matchAll(/\b(?:https?|wss?):\/\/([A-Za-z0-9_.[\]:-]+)/g)){
   const host=match[1].replace(/:\d*$/,"");
   if(file==="components.json"&&host==="ui.shadcn.com")continue;
   if(file===".github/workflows/quality.yml"&&host==="github.com")continue;
   if(!allowedHost(host))fail("non-example network destination requires review");
  }
 }
}
if(findings.length){console.error(JSON.stringify(findings,null,2));process.exitCode=1;}
else console.log(`Publication check passed for ${files.length} tracked text files. Pattern checks supplement manual review; they are not a security guarantee.`);
