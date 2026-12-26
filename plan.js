// Stable relative paths for the next batch. A path is a request, never evidence
// that a title or chapter is available to download.
import {readdir} from 'node:fs/promises'
import {join} from 'node:path'
import {cache,seeds,catalog} from './mirror.js'

import {savedBook,completeIndex} from './saved.js'
const limit=Number(process.argv[2]||50)
if(!Number.isInteger(limit)||limit<1||limit>1000)throw Error('Choose 1–1000 requests')
const list=async dir=>readdir(dir).catch(e=>{if(e.code==='ENOENT')return [];throw e})
const queued=new Set(await list(join(cache,'.incoming/pages')))
const titles=new Set(await list(join(cache,'books')))
const known=[],missing=[]
for(const [id,,,,,,,,,provider] of catalog){
  // Embedded and browser-served providers have their own chapter formats.
  if(provider && !process.argv.includes('--all-providers'))continue
  if(!seeds.has(id)&&!titles.has(id+'.json')){missing.push('book/'+id);continue}
  if(process.argv.includes('--books'))continue
  const book=await savedBook(id)
  const nums=book.B.nums.slice()
  if(nums.includes('1'))nums.unshift(...nums.splice(nums.indexOf('1'),1))
  const folder=join(cache,'chapters',id+'B')
  const local=new Set(await list(folder))
  const needed=[]
  for(const n of nums){
    if(queued.has(id+'B--'+n+'.json'))continue
    if(local.has(n)&&await completeIndex(id+'B/'+n))continue
    needed.push('pages/'+id+'B/'+n)
  }
  if(needed.length)known.push({needed,count:nums.length})
}
const wanted=[]
// Fill the first readable chapter of each new series, then finish short books
// and add chapters to longer series in catalog order.
for(const b of known)if(b.count===b.needed.length)wanted.push(b.needed.shift())
for(const b of known)if(b.count<=25)wanted.push(...b.needed.splice(0))
for(let i=0;wanted.length<limit&&known.some(b=>b.needed[i]);i++){
  for(const b of known)if(b.needed[i])wanted.push(b.needed[i])
}
console.log(JSON.stringify([...new Set(process.argv.includes('--books')?missing:wanted)].slice(0,limit)))
