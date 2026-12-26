// Local transfer worker. It consumes reader-supplied lists, never a browser session.
import {mkdir,readFile,readdir,statfs,stat,rm,open,appendFile} from 'node:fs/promises'
import {spawn} from 'node:child_process'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {setTimeout as pause} from 'node:timers/promises'
import {cache,books,coverPath,pagePath,manifestPath,read,write,imageType,imageUrl,chapter} from './mirror.js'

import {completeIndex,savedBook} from './saved.js'
const incoming=join(cache,'.incoming','pages')
const report=join(cache,'archive-state.json')
const lock=join(cache,'.archive.pid')
const GiB=1024**3
const reserve=50*GiB
const index=new Map([...books.keys()].map((id,i)=>[id,i]))
const workers=8
const maxBytes=48*1024*1024
const state={started:new Date().toISOString(),pid:process.pid,phase:'starting',current:null,
  coversAdded:0,chaptersAdded:0,pagesAdded:0,errors:0,reserveGiB:reserve/GiB}
const skipped=new Map(),unavailableHosts=new Set()
let stop=false

export function parseName(name) {
  const m=/^(\d+)B--(\d+(?:\.\d+)?)\.json$/.exec(name)
  if(!m||!books.has(m[1]))return
  return {id:m[1],number:m[2],key:m[1]+'B/'+m[2],file:join(incoming,name)}
}
export function room(bytes){return bytes>=reserve+(workers+2)*maxBytes}
async function space(){
  const s=await statfs(cache)
  const bytes=s.bavail*s.bsize
  state.freeGiB=Number((bytes/GiB).toFixed(2))
  if(!room(bytes))stop='disk reserve reached'
  return !stop
}
async function checkpoint(){
  await write(report,JSON.stringify({...state,updated:new Date().toISOString()},null,2))
}
async function failure(key,reason){
  state.errors++
  await appendFile(join(cache,'archive-errors.jsonl'),JSON.stringify({time:new Date().toISOString(),key,reason})+'\n',{mode:0o600})
}
// The macOS transfer client gets only a validated image URL via stdin.
// Skip user curl settings, credentials and redirects. Bound each response.
async function fetchPage(u){
  const child=spawn('/usr/bin/curl',['-q','--silent','--globoff','--proto','=https',
    '--connect-timeout','12','--max-time','60','--max-filesize',String(maxBytes),
    '--write-out','%{response_code}','--config','-'],{stdio:['pipe','pipe','ignore']})
  const result=new Promise((resolve,reject)=>{
    child.on('error',reject)
    child.on('close',resolve)
  })
  child.stdin.on('error',()=>{})
  child.stdin.end('url = '+JSON.stringify(u.href)+'\n')
  const chunks=[]
  let size=0
  for await(const part of child.stdout) {
    size+=part.length
    if(size>maxBytes+3){child.kill();break}
    chunks.push(part)
  }
  const exit=await result
  if(size>maxBytes+3||exit===63)return {code:413}
  if(exit||size<3)return {code:0}
  const raw=Buffer.concat(chunks)
  return {code:Number(raw.subarray(-3).toString()),bytes:raw.subarray(0,-3)}
}
async function fetchCover(u){
  const res=await fetch(u,{redirect:'error',signal:AbortSignal.timeout(30000)})
  if(!res.ok||Number(res.headers.get('content-length'))>maxBytes){
    await res.body?.cancel()
    return {code:res.ok?413:res.status}
  }
  const chunks=[]
  let size=0
  for await(const part of res.body) {
    size+=part.length
    if(size>maxBytes)return {code:413}
    chunks.push(part)
  }
  return {code:res.status,bytes:Buffer.concat(chunks)}
}
export async function download(raw,file,fetcher=fetchPage) {
  if(imageType(await read(file)))return 'cached'
  const u=imageUrl(raw)
  for(let n=0;n<3;n++){
    if(unavailableHosts.has(u.host))return 'source paused'
    if(!await space())return 'paused'
    const {code,bytes}=await fetcher(u).catch(()=>({code:0}))
    if([401,403,429,503].includes(code))unavailableHosts.add(u.host)
    if([0,408,500,502,504].includes(code)&&n<2){
      await pause(1500*3**n)
      continue
    }
    if(code!==200)return code?'HTTP '+code:'transfer failed'
    if(!imageType(bytes))return 'invalid image'
    try{await write(file,bytes)}catch(e){
      stop=e.code==='ENOSPC'?'disk full':'file write failed'
      return 'paused'
    }
    return 'saved'
  }
}
async function revision(job){
  const file=await stat(job.file).catch(()=>null)
  return file && [file.ino,file.mtimeMs,file.size].join('-')
}
export async function availableJobs(){
  const jobs=[]
  for(const file of await readdir(incoming)){
    const job=parseName(file)
    if(!job)continue
    if(skipped.has(job.key)){
      if(await revision(job)===skipped.get(job.key))continue
      skipped.delete(job.key)
    }
    jobs.push(job)
  }
  return jobs
}
export async function transfer(job){
  const {file,id,key,number}=job
  const version=await revision(job)
  if(await completeIndex(key)) {await rm(file,{force:true});return}
  const data=JSON.parse(await readFile(file))
  const b=await savedBook(id)
  if(!b.B.nums.includes(number))throw Error('no matching chapter')
  if(!Array.isArray(data)||!data.length||data.length>2000)throw Error('invalid input')
  for(const raw of data)imageUrl(raw)
  const cur={id,title:books.get(id).name,chapter:number,pages:data.length,saved:0}
  state.current=cur
  const items=data.entries()
  let reason
  await Promise.all(Array.from({length:workers},async()=>{
    for(const [i,url] of items){
      if(stop||reason)break
      const result=await download(url,pagePath(key,i+1))
      if(!['cached','saved'].includes(result)){reason=result;break}
      cur.saved++
      if(result==='saved'){state.pagesAdded++;await pause(250)}
    }
  }))
  if(cur.saved!==data.length) {
    if(!stop)await failure(key,reason||'incomplete')
    skipped.set(key,version)
    return
  }
  await write(manifestPath(key),JSON.stringify(chapter(key,data).index))
  await rm(file,{force:true})
  console.log(new Date().toISOString(),key,cur.saved)
  state.chaptersAdded++
}
async function covers(){
  const existing=new Set(await readdir(join(cache,'covers')))
  for(const [id,book] of books){
    if(stop)break
    if(existing.has(id))continue
    let host
    try{host=imageUrl(book.cover).host}catch{continue}
    if(unavailableHosts.has(host))continue
    const outcome=await download(book.cover,coverPath(id),fetchCover)
    if(outcome==='saved')state.coversAdded++
    else if(outcome!=='cached'&&!stop)await failure('cover/'+id,outcome)
    await pause(1500)
  }
}
async function chapters(){
  while(!stop){
    const jobs=await availableJobs()
    // Start new series, then advance through existing ones in catalog order.
    jobs.sort((a,b)=>Number(a.number)-Number(b.number)||index.get(a.id)-index.get(b.id))
    const partial=new Set(await readdir(join(cache,'chapters')))
    const job=jobs.find(j=>j.number==='1'&&partial.has(j.id+'B'))||jobs[0]
    state.inQueue=jobs.length
    state.deferred=skipped.size
    if(!job){
      state.current=null
      if(state.coversDone)break
      await pause(3000)
      continue
    }
    if(!await space())break
    const version=await revision(job)
    try{await transfer(job)}catch{await failure(job.key,'unusable input');skipped.set(job.key,version)}
    state.current=null
  }
}
async function acquire(){
  try{await (await open(lock,'wx',0o600)).close()}
  catch(e){
    if(e.code!=='EEXIST')throw e
    const pid=Number(await readFile(lock,'utf8'))
    if(!Number.isSafeInteger(pid)||pid<1)throw Error('Check the running archive process')
    try{process.kill(pid,0);throw Error('Already running')}catch(err){if(err.code!=='ESRCH')throw err}
    await rm(lock)
    await (await open(lock,'wx',0o600)).close()
  }
  await write(lock,String(process.pid))
}
async function main(){
  await mkdir(incoming,{recursive:true,mode:0o700})
  await mkdir(join(cache,'covers'),{recursive:true,mode:0o700})
  await mkdir(join(cache,'chapters'),{recursive:true,mode:0o700})
  await acquire()
  for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>{stop='stopped'})
  const timer=setInterval(async()=>{
    state.pausedHosts=[...unavailableHosts]
    try{await checkpoint()}catch{stop='status write failed'}
  },3000)
  try{
    state.phase='running'
    await space()
    await checkpoint()
    await Promise.all([chapters(),covers().finally(()=>{state.coversDone=true})])
    state.phase=stop||'idle'
  }finally{
    clearInterval(timer)
    await checkpoint().finally(()=>rm(lock,{force:true}))
  }
}
if(process.argv[1]===fileURLToPath(import.meta.url))main().catch(e=>{console.error('Worker stopped',e.code||'Check archive state');process.exitCode=1})
