import {completeIndex} from './saved.js'
import {readdir,statfs} from 'node:fs/promises'
import {join} from 'node:path'
import {books,cache,read,chapterPattern} from './mirror.js'

export const listCache=async folder=>readdir(join(cache,folder)).catch(error=>{
  if(error.code==='ENOENT')return []
  throw error
})
const rank=new Map([...books.keys()].map((id,i)=>[id,i]))
// Never expose page URLs, private queue files or other process details.
export async function inventory(){
  const [dirs,files,covers,space]=await Promise.all([
    listCache('chapters'),listCache('.incoming/pages'),listCache('covers'),statfs(cache).catch(error=>{
      if(error.code==='ENOENT')return null
      throw error
    })
  ])
  const series=[]
  let pages=0,chapters=0
  for(const dir of dirs){
    if(!/^\d+B$/.test(dir))continue
    const id=dir.slice(0,-1)
    if(!books.has(id))continue
    const nums=[]
    for(const n of await listCache('chapters/'+dir)){
      const key=dir+'/'+n
      if(!chapterPattern.test(key))continue
      const record=await completeIndex(key)
      if(!record)continue
      const index=JSON.parse(record)
      const count=(index.urls||index).length
      if(!count)continue
      nums.push(n)
      chapters++
      pages+=count
    }
    if(nums.length)series.push({id,name:books.get(id).name,nums:nums.sort((a,b)=>Number(a)-Number(b))})
  }
  series.sort((a,b)=>rank.get(a.id)-rank.get(b.id))
  const snapshot=JSON.parse(await read(join(cache,'archive-state.json'))||'{}')
  const alive=snapshot.phase==='running' && Date.now()-Date.parse(snapshot.updated)<30000
  const queued=files.filter(f=>/^\d+B--\d+(?:\.\d+)?\.json$/.test(f)).length
  const work=snapshot.current
  return {
    series,chapters,pages,queued,catalog:books.size,covers:covers.filter(id=>books.has(id)).length,
    freeGiB:space?Math.floor(space.bavail*space.bsize/1024**3):null,reserveGiB:snapshot.reserveGiB,
    updated:snapshot.updated,phase:alive?'running':snapshot.phase==='running'?'stopped':snapshot.phase||'idle',
    pausedSources:snapshot.pausedHosts?.length||0,
    failed:snapshot.errors||0,deferred:snapshot.deferred||0,
    current:alive&&work?{title:work.title,chapter:work.chapter,pages:work.pages,saved:work.saved}:null
  }
}
let snapshot,expires=0
export function liveInventory(){
  if(!snapshot||Date.now()>expires){
    expires=Date.now()+4500
    snapshot=inventory()
  }
  return snapshot
}
