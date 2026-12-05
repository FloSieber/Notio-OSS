import {readFile,writeFile,readdir,mkdir} from "node:fs/promises";
import path from "node:path";
const lock=JSON.parse(await readFile("package-lock.json","utf8"));
const entries=[];
await mkdir("LICENSES",{recursive:true});
for(const [location,pkg] of Object.entries(lock.packages)){
 if(!location)continue;
 const name=location.split("node_modules/").at(-1);
 const entry={name,version:pkg.version,license:pkg.license??null,location,
  resolved:pkg.resolved,integrity:pkg.integrity,development:!!pkg.dev,optional:!!pkg.optional};
 try{
  const metadata=JSON.parse(await readFile(path.join(location,"package.json"),"utf8"));
  entry.repository=typeof metadata.repository==="string"?metadata.repository:metadata.repository?.url;
  const docs=(await readdir(location)).filter(file=>/^(?:licen[cs]e|copying|notice|copyright)(?:[._-].*)?$/i.test(file));
  entry.noticeFiles=[];
  const content=[];
  for(const file of docs){
   try { const text=await readFile(path.join(location,file),"utf8"); content.push(`--- ${file} ---\n${text}`);entry.noticeFiles.push(file); }catch{ /* Directories are handled by the package's own notices. */ }
  }
  if(content.length){
   const filename=`${name.replaceAll("/","__").replaceAll("@","")}--${pkg.version}.txt`;
   await writeFile(path.join("LICENSES",filename),content.join("\n\n")+"\n");
   entry.bundledNotice=`LICENSES/${filename}`;
  }
 }catch{entry.notInstalledOnThisPlatform=true;}
 entries.push(entry);
}
entries.sort((a,b)=>a.location.localeCompare(b.location,"en"));
const counts={};for(const e of entries)counts[e.license??"MISSING"]=(counts[e.license??"MISSING"]??0)+1;
await mkdir("docs",{recursive:true});
await writeFile("docs/DEPENDENCIES.json",JSON.stringify({lockfileVersion:lock.lockfileVersion,packages:entries.length,licenses:counts,entries},null,2)+"\n");
console.log(JSON.stringify({packages:entries.length,missingLicense:entries.filter(e=>!e.license).length,notices:entries.filter(e=>e.bundledNotice).length,licenses:counts}));
