// Public MangaDex API. Only look up the selected catalog title and language.
// https://api.mangadex.org/docs/04-chapter/retrieving-chapter/
import {setTimeout as wait} from 'node:timers/promises'
import {books,imageType} from './mirror.js'

const agent={'User-Agent':'InkfoldLocal/1.0'}
const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
const number=/^\d+(?:\.\d+)?$/
const feeds=new Map()
let nextCall=0,nextChapter=0,blockedUntil=0

// Keep under 5 calls/sec and 40 delivery lookups/min. Stop on rate limits.
async function api(path) {
  const delivery=path.startsWith('/at-home/')
  const now=Date.now()
  const start=Math.max(now,nextCall,delivery?nextChapter:0)
  if(blockedUntil>now||start-now>5000)throw Error('Provider busy')
  nextCall=start+260
  if(delivery)nextChapter=start+1550
  if(start>now)await wait(start-now)
  if(Date.now()<blockedUntil)throw Error('Provider paused')
  const r=await fetch('https://api.mangadex.org'+path,{
    headers:agent,redirect:'error',signal:AbortSignal.timeout(12000)
  })
  if(!r.ok){
    if(r.status===429||r.status===403){
      const retry=Number(r.headers.get('Retry-After'))||0
      blockedUntil=Math.max(Date.now()+60000,retry>1e9?retry*1000:Date.now()+retry*1000)
    }
    await r.body?.cancel()
    throw Error('Provider unavailable')
  }
  const value=await r.json()
  if(value.result!=='ok')throw Error('Invalid provider response')
  return value
}

// Some catalog entries have only a title. Never choose a fuzzy match or
// switch languages when a provider lists a similarly named edition.
async function exactTitle(name,language) {
  const query=new URLSearchParams({title:name,'availableTranslatedLanguage[]':language,limit:'100'})
  const {data,total}=await api('/manga?'+query)
  if(!Array.isArray(data)||total>data.length)return
  const expected=name.normalize('NFC').trim().toLowerCase()
  const matches=data.filter(({attributes:a,id})=>uuid.test(id)&&a&&
    [a.title,...(a.altTitles||[])].some(names=>Object.values(names||{})
      .some(v=>typeof v==='string'&&v.normalize('NFC').trim().toLowerCase()===expected)))
  if(matches.length===1)return matches[0].id
}

async function loadFeed({dexId,language,name}) {
  const entries=new Map()
  dexId??=await exactTitle(name,language)
  if(!dexId)return entries
  const query=new URLSearchParams({
    'translatedLanguage[]':language,'order[chapter]':'asc','includes[]':'scanlation_group',
    includeExternalUrl:'0',includeEmptyPages:'0',limit:'500'
  })
  for(let offset=0;offset<10000;){
    query.set('offset',String(offset))
    const {data,total}=await api('/manga/'+dexId+'/feed?'+query)
    if(!Array.isArray(data)||!data.length)break
    for(const {id,attributes:a,relationships=[]} of data){
      if(!uuid.test(id)||a?.translatedLanguage!==language||a.isUnavailable||
         a.externalUrl||!(a.pages>0)||Date.parse(a.readableAt)>Date.now())continue
      const n=a.chapter||(total===1?'1':null)
      if(!number.test(n)||entries.has(n))continue
      const groups=relationships.filter(r=>r.type==='scanlation_group')
        .map(r=>r.attributes?.name).filter(Boolean)
      const label=a.chapter?(a.volume?'Vol. '+a.volume+' ':'')+'Ch. '+n:'One shot'
      entries.set(n,{id,label,by:groups.join(' · ')})
    }
    offset+=data.length
    if(offset>=total||!Number.isFinite(total))break
  }
  return entries
}

function feed(id) {
  const book=books.get(id)
  if(!book)return
  const cached=feeds.get(id)
  if(cached?.until>Date.now())return cached.value
  const value=loadFeed(book).catch(e=>{
    if(feeds.get(id)?.value===value)feeds.delete(id)
    throw e
  })
  feeds.delete(id)
  feeds.set(id,{value,until:Date.now()+300000})
  if(feeds.size>12)feeds.delete(feeds.keys().next().value)
  return value
}
export async function dexBook(id) {
  const entries=await feed(id)
  if(!entries?.size)return
  const nums=[...entries.keys()].sort((a,b)=>Number(a)-Number(b))
  const labels=Object.fromEntries(nums.map(n=>[n,entries.get(n).label]))
  return {id,B:{nums,labels,language:books.get(id).language,direct:'MangaDex'}}
}

// The network's delivery report is for volunteer nodes only. Send the
// provider's image URL and delivery stats, never local URLs or browser state.
async function report(info) {
  const r=await fetch('https://api.mangadex.network/report',{
    method:'POST',headers:{...agent,'Content-Type':'application/json'},
    body:JSON.stringify(info),redirect:'error',signal:AbortSignal.timeout(5000)
  })
  await r.body?.cancel()
}
async function image(url) {
  const node=new URL(url)
  const volunteer=/^[a-z0-9-]+\.mangadex\.network$/.test(node.hostname)
  if(node.protocol!=='https:'||node.port||node.username||node.password||
     (!volunteer&&node.hostname!=='uploads.mangadex.org'))throw Error('Unknown delivery node')
  const started=performance.now()
  let cached=false,bytes=0,success=false
  try{
    const response=await fetch(url,{headers:agent,redirect:'error',signal:AbortSignal.timeout(30000)})
    cached=response.headers.get('X-Cache')?.startsWith('HIT')||false
    if(!response.ok){await response.body?.cancel();throw Error('Image unavailable')}
    const data=Buffer.from(await response.arrayBuffer())
    bytes=data.length
    if(!imageType(data))throw Error('Invalid image')
    success=true
    return data
  }finally{
    if(volunteer)void report({url,success,cached,bytes,duration:Math.round(performance.now()-started)}).catch(()=>{})
  }
}

// Keep the provider's temporary URLs private. Never reuse a partial local page
// from another translation, even if its chapter and page numbers coincide.
export async function dexChapter(id,n) {
  const release=(await feed(id))?.get(n)
  if(!release)return
  const {baseUrl,chapter}=await api('/at-home/server/'+release.id+'?forcePort443=true')
  const files=chapter?.data
  if(!Array.isArray(files)||!files.length||files.length>2000||
      !/^[a-f0-9]+$/i.test(chapter.hash)||files.some(f=>!/^[\w-]+\.\w+$/.test(f)))throw Error('Invalid chapter')
  const urls=files.map((_,i)=>'/local/page/'+id+'B/'+n+'/'+(i+1))
  const index={urls,source:'MangaDex',by:release.by}
  return {index,count:files.length,get(i){
    if(!files[i-1])throw Error('Missing image')
    return image(baseUrl+'/data/'+chapter.hash+'/'+files[i-1])
  }}
}
