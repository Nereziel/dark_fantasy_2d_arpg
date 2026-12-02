// MIT — check the exact production build, never serve the dev HTML there.
import assert from 'node:assert/strict';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';

const root=resolve(process.argv[2]??'dist');
assert((await stat(join(root,'index.html'))).isFile(),'Missing production game entry');
const forbiddenName=/region[-_]?preview/i;
const forbiddenStrings=['Region geometry — development preview','Region preview is development-only',
  'Town fixture','Generate / restart','regionPreview.worker'];
let files=0,bytes=0;
async function walk(dir){
  for(const entry of await readdir(dir,{withFileTypes:true})){
    const path=join(dir,entry.name),rel=relative(root,path);
    assert(!forbiddenName.test(rel),'Development preview included in production: '+rel);
    if(entry.isDirectory()){await walk(path);continue;}
    if(!entry.isFile())continue;
    if(/\.(?:html?|js|mjs|css|json|map)$/i.test(rel)){
      const buffer=await readFile(path);files++;bytes+=buffer.byteLength;
      const text=buffer.toString('utf8');
      for(const token of forbiddenStrings)assert(!text.includes(token),'Preview marker in '+rel+': '+token);
    }
  }
}
await walk(root);
assert(files>0,'No production text assets checked');
console.log('Production preview exclusion: '+files+' text files / '+bytes+' bytes checked.');
