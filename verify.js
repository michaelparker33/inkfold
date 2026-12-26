import assert from 'node:assert/strict'
import {listCache} from './library.js'
import {books,read,coverPath,manifestPath,pagePath,chapterPattern,imageType} from './mirror.js'

import {savedBook} from './saved.js'
const count={titles:books.size,covers:0,series:0,chapters:0,pages:0,pageBytes:0}
const series=new Set(),complete=new Set()
for(const id of await listCache('covers')) {
  if(!books.has(id))continue
  assert(imageType(await read(coverPath(id))), 'Invalid cover '+id)
  count.covers++
}
for(const dir of await listCache('chapters')) {
  for(const n of await listCache('chapters/'+dir)) {
    const key=dir+'/'+n
    if(!chapterPattern.test(key))continue
    const file=await read(manifestPath(key))
    if(!file)continue
    const data=JSON.parse(file)
    const urls=data.urls||data
    assert(urls.length,key)
    for(let i=1;i<=urls.length;i++) {
      assert.equal(urls[i-1],'/local/page/'+key+'/'+i)
      const img=await read(pagePath(key,i))
      assert(imageType(img), 'Invalid page '+key+'/'+i)
      count.pages++
      count.pageBytes+=img.length
    }
    series.add(dir.slice(0,-1))
    complete.add(key)
    count.chapters++
  }
}
count.series=series.size
const missing=[]
for(const id of [...books.keys()].slice(0,36)) {
  const b=await savedBook(id)||{}
  const nums=b.B?.nums||[]
  const first=nums.includes('1')?'1':nums[0]
  if(!complete.has(id+'B/'+first))missing.push(id)
}
console.log(JSON.stringify({...count,missingFromFirstShelf:missing},null,2))
if(process.argv.includes('--shelf'))assert.equal(missing.length,0)
