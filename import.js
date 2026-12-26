// Prime the shelf from saved reader responses. No login information is needed or stored.
import {readdir} from 'node:fs/promises'
import {join} from 'node:path'
import {root,read,write,books,bookPath,cover,chapter,chapterPattern,manifestPath,pagePath,imageType} from './mirror.js'

async function pool(items,limit,run) {
  const iter=items.values()
  await Promise.all(Array.from({length:limit},async()=>{
    for(const item of iter) {
      await run(item)
      await new Promise(done=>setTimeout(done,130))
    }
  }))
}
const input=join(root,'.inspect/incoming')
let errors=0
if(process.argv[2]==='covers') {
  const n=Number(process.argv[3]||36)
  let ok=0
  await pool([...books.keys()].slice(0,n),4,async id=>{
    try {await cover(id,{persist:true}); ok++} catch(e){errors++;console.error('cover',id,e.message)}
  })
  console.log('Saved covers',ok)
} else {
  for(const id of await readdir(join(input,'book'))) {
    if(!books.has(id)) continue
    const b=await read(join(input,'book',id))
    if(JSON.parse(b).B?.nums?.length)await write(bookPath(id),b)
  }
  const chapters=join(input,'pages')
  const dirs=await readdir(chapters)
  if(process.argv.includes('--reverse'))dirs.reverse()
  for(const dir of dirs) {
    if(!/^\d+[AB]$/.test(dir))continue
    for(const num of await readdir(join(chapters,dir))) {
      const key=dir+'/'+num
      if(!chapterPattern.test(key)||await read(manifestPath(key)))continue
      const data=JSON.parse(await read(join(chapters,key)))
      const ch=chapter(key,data,{persist:true})
      if(data.urls?.[0]?.startsWith('/manga/sheet/')) {
        let n=0
        for(let i=1;i<=ch.count;i++) if(imageType(await read(pagePath(key,i))))n++
        if(n===ch.count)await write(manifestPath(key),JSON.stringify(ch.index))
        console.log(key,n+'/'+ch.count,'reader pages')
        continue
      }
      if(process.argv.includes('--index-only'))continue
      let ok=0
      await pool(Array.from({length:ch.count},(_,i)=>i+1),4,async n=>{
        try {await ch.get(n);ok++}catch(e){if(!errors++)console.error(key,n,e.message)}
      })
      console.log(key,ok+'/'+ch.count)
    }
  }
}
if(errors)process.exitCode=1
