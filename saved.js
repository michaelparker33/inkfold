// The same checks drive the local reader, the downloads view and the planner.
import {stat} from 'node:fs/promises'
import {join} from 'node:path'
import {bookPath,cache,chapterPattern,imageUrl,manifestPath,pagePath,read,seeds} from './mirror.js'

export async function savedBook(id) {
  const original=seeds.get(id)
  const fresh=await read(bookPath(id))
  if(!fresh)return original
  const book=JSON.parse(fresh)
  if(!original)return book
  const merged={...original,...book}
  for(const k of ['A','B']) {
    if(!original[k]||!book[k])continue
    // Keep a full provider list as-is. A partial refresh needs to retain
    // the seed's chapters between the supplied numbers, including decimals.
    const received=new Set(book[k].nums)
    const full=original[k].nums.every(n=>received.has(n))
    const nums=full?book[k].nums:[...new Set([...original[k].nums,...received])].sort((a,b)=>Number(a)-Number(b))
    merged[k]={...original[k],...book[k],nums}
  }
  return merged
}
// Reuse an existing direct-image list in place. Never consume a queue entry
// or expose the upstream addresses to the browser.
export async function stagedPages(key) {
  const match=key.match(chapterPattern)
  if(!match||match[2]!=='B')return
  const [,id,,number]=match
  const bytes=await read(join(cache,'.incoming','pages',id+'B--'+number+'.json'))
  if(!bytes||!(await savedBook(id))?.B?.nums?.includes(number))return
  try {
    const urls=JSON.parse(bytes)
    if(!Array.isArray(urls)||!urls.length||urls.length>2000)return
    for(const raw of urls){
      if(typeof raw!=='string'||raw.length>4096)return
      const url=imageUrl(raw)
      if(!/^[a-z0-9-]+\.mangakatana\.com$/.test(url.hostname)||url.search||url.hash)return
    }
    return urls
  }catch{return}
}
export async function completeIndex(key) {
  if(!chapterPattern.test(key))return
  const bytes=await read(manifestPath(key))
  if(!bytes)return
  let data
  try{data=JSON.parse(bytes)}catch{return}
  const urls=data?.urls||data
  if(!Array.isArray(urls)||!urls.length)return
  for(let start=0;start<urls.length;start+=32){
    const valid=await Promise.all(urls.slice(start,start+32).map(async(url,index)=>{
      const n=start+index+1
      if(url!=='/local/page/'+key+'/'+n)return false
      const file=await stat(pagePath(key,n)).catch(()=>null)
      return file?.isFile() && file.size>=32
    }))
    if(!valid.every(Boolean))return
  }
  return bytes
}
