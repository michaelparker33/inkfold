import {readFile, mkdir, writeFile, rename, rm} from 'node:fs/promises'
import {join, dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {randomUUID} from 'node:crypto'

export const root = fileURLToPath(new URL('.',import.meta.url))
export const source = join(root, 'public/manga')
export const cache = process.env.INKFOLD_CACHE || join(root, 'cache')
export const upstream = 'https://mnim.app'
export const catalog = JSON.parse(await readFile(join(source,'catalog'),'utf8'))
export const seeds = new Map(JSON.parse(await readFile(join(source,'library'),'utf8')).map(b=>[b.id,b]))
export const books = new Map(catalog.map(([id,name,path,,,,,,aliases,provider,language='en'])=>[id,{
  name, cover:provider?path:seeds.get(id)?.B.cover || 'https://mangakatana.com/imgs/'+path,
  language, aliases, provider, dexId:path.match(/^\/manga\/covers\/([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})\//)?.[1]
}]))
export const chapterPattern = /^(\d+)([AB])\/(\d+(?:\.\d+)?)$/
export const bookPath = id=>join(cache,'books',id+'.json')
export const coverPath = id=>join(cache,'covers',id)
export const chapterPath = key=>join(cache,'chapters',key)
export const manifestPath = key=>join(chapterPath(key),'index.json')
export const pagePath = (key,n)=>join(chapterPath(key),String(n).padStart(4,'0'))
export async function read(file) {
  try {return await readFile(file)} catch(e) {if(e.code!=='ENOENT') throw e}
}
export async function write(file,data) {
  await mkdir(dirname(file),{recursive:true,mode:0o700})
  const tmp=file+'.'+randomUUID()+'.tmp'
  try {
    await writeFile(tmp,data,{mode:0o600})
    await rename(tmp,file)
  } finally {await rm(tmp,{force:true})}
}
export function imageType(buf) {
  if(!buf || buf.length < 32) return
  if(buf[0]===255 && buf[1]===216 && buf[2]===255 && buf.lastIndexOf(Buffer.from([255,217]))>1) return 'image/jpeg'
  if(buf.toString('ascii',1,4)==='PNG' && buf.indexOf('IEND')>0) return 'image/png'
  if(buf.toString('ascii',0,4)==='RIFF' && buf.toString('ascii',8,12)==='WEBP') return 'image/webp'
  if(buf.toString('ascii',0,3)==='GIF') return 'image/gif'
  if(['ftypavif','ftypavis'].includes(buf.toString('ascii',4,12))) return 'image/avif'
}
export function imageUrl(raw) {
  const u=new URL(raw,upstream)
  if (u.protocol!=='https:' || u.port || u.username || u.password) throw Error('Unsafe media URL')
  if ((u.origin===upstream && /^\/manga\/(?:sheet|covers)\//.test(u.pathname)) ||
      /^(?:[a-z\d-]+\.)?mangakatana\.com$/.test(u.hostname) ||
      ['rx.comizy.io','cdn.mangaupdates.com','cdn.myanimelist.net','uploads.mangadex.org'].includes(u.hostname)) return u
  throw Error('Unknown media source')
}
// Only an explicit import opts into writing files. A reader request can
// reuse existing bytes or share a fetch with another reader.
const streaming = new Map(), importing = new Map()
async function image(file,urls,persist) {
  const pending=persist?importing:streaming
  const key=file||urls[0]
  if(pending.has(key)) return pending.get(key)
  const task=(async()=>{
    const buf=file&&await read(file)
    if(imageType(buf)) return buf
    let reason='Missing page'
    for(const raw of urls.filter(Boolean)) {
      try {
        let url=imageUrl(raw)
        for(let redirects=0;redirects<=3;redirects++) {
          const res=await fetch(url,{redirect:'manual',signal:AbortSignal.timeout(30000)})
          if(!res.ok) {
            await res.body?.cancel()
            if(res.status>=300 && res.status<400 && res.headers.has('location')) {
              url=imageUrl(new URL(res.headers.get('location'),url))
              continue
            }
            throw Error('Image HTTP '+res.status)
          }
          const bytes=Buffer.from(await res.arrayBuffer())
          if(!imageType(bytes)) throw Error('Invalid image data')
          if(persist)await write(file,bytes)
          return bytes
        }
      } catch(e) {reason=e.message.startsWith('Image HTTP ')?e.message:'Image unavailable'}
    }
    throw Error(reason)
  })()
  pending.set(key,task)
  try {return await task} finally {pending.delete(key)}
}
export function cover(id,{offline=false,persist=false}={}) {
  if(offline)return read(coverPath(id))
  return image(coverPath(id),[books.get(id).cover],persist)
}
// The reader sees only stable local paths, even for streamed images.
export function chapter(key,data,{persist=false,live=false}={}) {
  const match=key.match(chapterPattern)
  if(!match || !books.has(match[1])) throw Error('Unknown chapter')
  const urls=Array.isArray(data)?data:data.urls
  if(!Array.isArray(urls) || !urls.length || urls.some(u=>typeof u!=='string')) throw Error('Bad chapter')
  const local=urls.map((_,i)=>'/local/page/'+key+'/'+(i+1))
  const index=Array.isArray(data)?local:{urls:local,by:data.by,source:data.source}
  const completed=persist?new Set():null
  return {index,count:urls.length,async get(n) {
    if(!local[n-1]) throw Error('Missing page')
    const file=live&&!persist?null:pagePath(key,n)
    const bytes=await image(file,[urls[n-1],data.fallback?.[n-1]],persist)
    if(persist) {
      completed.add(n)
      if(completed.size===urls.length)await write(manifestPath(key),JSON.stringify(index))
    }
    return bytes
  }}
}
