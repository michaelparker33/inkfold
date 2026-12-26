import {completeIndex,savedBook,stagedPages} from './saved.js'
import {dexBook,dexChapter} from './mangadex.js'
import {katanaBook,katanaPages} from './mangakatana.js'
import http from 'node:http'
import {liveInventory} from './library.js'
import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {root,source,seeds,books,pagePath,chapterPattern,
  read,imageType,cover,chapter,upstream} from './mirror.js'

const assets = new Map([
  ['catalog','application/json'],['library','application/json'],['leaf.svg','image/svg+xml'],
  ['spread.webp','image/webp'],['geist.woff2','font/woff2'],['geist-title.woff2','font/woff2']
])
const documentPaths = new Set(['/','/manga','/manga/','/manga/index.html'])
const policy = "default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; frame-src 'none'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; form-action 'self'"

// Only the selected title is looked up. Preserve saved-only chapters and
// merge public listings by number so either source can fill a gap.
async function details(id,offline) {
  const saved=await savedBook(id)
  if(offline)return saved
  const {dexId,language}=books.get(id)
  const [katana,dex]=await Promise.all([
    language==='en'?katanaBook(id).catch(()=>null):null,
    dexBook(id).catch(()=>null)
  ])
  const live=dexId?dex||katana:katana||dex
  if(!live)return saved
  const numbers=new Set([...(dex?.B.nums||[]),...(katana?.B.nums||[])])
  const savedOnly=(saved?.B?.nums||[]).filter(n=>!numbers.has(n))
  const nums=[...numbers,...savedOnly].sort((a,b)=>Number(a)-Number(b))
  const labels={...saved?.B?.labels,...live.B.labels}
  return {...saved,id,B:{...saved?.B,...live.B,nums,labels,savedOnly}}
}

// A failed image should not trap Retry on the same broken release. Keep
// releases separate so page numbers from two translations never get mixed.
async function publicChapter(id,n,key,failed) {
  const {dexId,language}=books.get(id)
  const dexFirst=failed?failed==='MangaKatana':Boolean(dexId)
  const dex=()=>dexChapter(id,n).catch(()=>null)
  const katana=async()=>{
    if(language!=='en')return
    const data=await katanaPages(id,n).catch(()=>null)
    if(data)return chapter(key,data,{live:true})
  }
  return dexFirst?(await dex()||await katana()):(await katana()||await dex())
}

async function ready(key) {
  const m=key.match(chapterPattern)
  if(!m || !books.has(m[1]))return false
  const b=await savedBook(m[1])
  if(!b)return false
  // Match the site's fallback when chapter 1 doesn't exist.
  const actual=b[m[2]]?.nums.includes(m[3]) ? key :
    m[1]+'B/'+(b.B.nums.includes(m[3])?m[3]:b.B.nums.includes('1')?'1':b.B.nums[0])
  return Boolean(await completeIndex(actual))
}
function send(res,code,type,data) {
  res.writeHead(code,{'Content-Type':type})
  res.end(data)
}
function json(res,value,code=200){ send(res,code,'application/json',JSON.stringify(value)) }
function media(res,bytes) {
  const mime=imageType(bytes)
  if(!mime)return json(res,{error:'Unavailable'},404)
  send(res,200,mime,bytes)
}

// Only use publicly accessible resources. No browser state is forwarded.
async function remote(res,path,offline) {
  if(offline)return json(res,{error:'Offline'},503)
  const r=await fetch(upstream+path,{
    headers:{Accept:'application/json'},signal:AbortSignal.timeout(15000),redirect:'error'
  })
  if(!r.ok) {
    await r.body?.cancel()
    return json(res,{error:'Unavailable'},r.status)
  }
  return r.json()
}
export function createServer({offline=false}={}) {
  // Keep a bounded list of in-flight image sources for local tabs.
  const chapters=new Map()
  return http.createServer(async (req,res)=>{
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Cache-Control','no-store')
    res.setHeader('Referrer-Policy','no-referrer')
    res.setHeader('Content-Security-Policy',policy)
    res.setHeader('Cross-Origin-Resource-Policy','same-origin')
    try {
      const port=req.socket.localPort
      const host=req.headers.host
      if(!['127.0.0.1:'+port,'localhost:'+port].includes(host) ||
         (req.headers.origin && req.headers.origin!=='http://'+host) ||
         req.headers['sec-fetch-site']==='cross-site' && !documentPaths.has(req.url) && req.url!=='/downloads')
        return json(res,{error:'Local only'},403)
      const path=req.url.split('?')[0]
      if(req.method!=='GET'&&req.method!=='HEAD')return json(res,{},405)
      if(path==='/downloads')return send(res,200,'text/html; charset=utf-8',await readFile(join(root,'public/downloads.html')))
      if(path==='/local/archive.json')return json(res,await liveInventory())
      if(documentPaths.has(path))return send(res,200,'text/html; charset=utf-8',await readFile(join(source,'index.html')))
      if(path==='/local/client.js')return send(res,200,'text/javascript; charset=utf-8',await readFile(join(root,'client.js')))
      const name=path.slice('/manga/'.length)
      if(path==='/manga/library'){
        const items=await Promise.all([...seeds.keys()].map(savedBook))
        if(items.some(item=>item!==seeds.get(item.id)))return json(res,items)
      }
      if(path.startsWith('/manga/') && assets.has(name)) {
        return send(res,200,assets.get(name),await readFile(join(source,name)))
      }
      const coverMatch=/^\/local\/cover\/(\d+)$/.exec(path)
      if(coverMatch && books.has(coverMatch[1]))return media(res,await cover(coverMatch[1],{offline}))
      if(path.startsWith('/local/ready/'))return json(res,await ready(path.slice('/local/ready/'.length)))
      const book=/^\/manga\/book\/(\d+)$/.exec(path)
      if(book && books.has(book[1])) {
        const b=await details(book[1],offline)
        if(b)return json(res,b)
        const value=await remote(res,path,offline)
        if(value?.B?.nums?.length)return json(res,{id:book[1],B:{nums:value.B.nums,language:value.B.language,labels:value.B.labels}})
        if(value!==undefined)return json(res,{error:'Unavailable'},404)
        return
      }
      const manifest=/^\/manga\/pages\/(.+)$/.exec(path)
      if(manifest) {
        const key=manifest[1],match=key.match(chapterPattern)
        if(!match||!books.has(match[1]))return json(res,{},404)
        const local=await completeIndex(key)
        if(local){
          const saved=JSON.parse(local)
          if(!Array.isArray(saved))delete saved.link
          return json(res,saved)
        }
        if(offline)return json(res,{error:'Offline'},503)
        const previous=chapters.get(key)
        const staged=previous?.failed?null:await stagedPages(key)
        let entry=staged?chapter(key,staged):null
        if(!entry&&match[2]==='B'){
          entry=await publicChapter(match[1],match[3],key,previous?.failed?previous.index.source:null)
        }
        if(!entry){
          const data=await remote(res,path,offline)
          if(data===undefined)return
          if(!(data?.urls||data)?.length)return json(res,{error:'Unavailable'},404)
          entry=chapter(key,data)
        }
        chapters.delete(key)
        chapters.set(key,entry)
        if(chapters.size>10)chapters.delete(chapters.keys().next().value)
        return json(res,entry.index)
      }
      const page=/^\/local\/page\/(.+)\/([1-9]\d{0,4})$/.exec(path)
      if(page && chapterPattern.test(page[1])) {
        const key=page[1],n=Number(page[2])
        const pending=chapters.get(key)
        if(pending && !offline) {
          if(n>pending.count)return json(res,{},404)
          try{return media(res,await pending.get(n))}
          catch(error){pending.failed=true;throw error}
        }
        return media(res,await read(pagePath(key,n)))
      }
      json(res,{error:'Not found'},404)
    } catch(e) {
      if(!res.headersSent)json(res,{error:'Unavailable'},502)
      else res.end()
    }
  })
}
if(process.argv[1]===fileURLToPath(import.meta.url)) {
  const port=Number(process.env.PORT||4177)
  createServer({offline:process.env.OFFLINE==='1'}).listen(port,'127.0.0.1',()=>{
    console.log('Inkfold is running at http://127.0.0.1:'+port+'/manga#')
  })
}
