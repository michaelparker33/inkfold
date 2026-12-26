import {test,after} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {once} from 'node:events'

const dir=await mkdtemp(join(tmpdir(),'inkfold-direct-'))
process.env.INKFOLD_CACHE=dir
const {createServer}=await import('../server.js')
const {books,source,bookPath,pagePath,write,read}=await import('../mirror.js')
const original=globalThis.fetch
const sample=await readFile(join(source,'spread.webp'))
const online=createServer(),offline=createServer({offline:true})
for(const server of [online,offline]){
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
}
after(async()=>{
  globalThis.fetch=original
  for(const server of [online,offline])server.close()
  await rm(dir,{recursive:true,force:true})
})
const get=(path,server=online)=>original('http://127.0.0.1:'+server.address().port+path,{
  redirect:'manual',headers:{cookie:'browser=private',authorization:'unused'}
})
const id='1545778136044',dex=books.get(id).dexId,key=id+'B/2'
const release='11111111-2222-3333-4444-555555555555'
const entry={id:release,attributes:{chapter:'2',volume:'1',translatedLanguage:'en',pages:1},
  relationships:[{type:'scanlation_group',attributes:{name:'Test Group'}}]}
const requests=[],reports=[]
let node='https://test.mangadex.network/delivery'
globalThis.fetch=async(input,options)=>{
  const url=new URL(input)
  requests.push({url,options})
  if(url.origin==='https://api.mangadex.org'){
    if(url.pathname==='/manga'&&url.searchParams.get('title')==='Berserk'){
      return Response.json({result:'ok',total:1,data:[{id:'22222222-2222-2222-2222-222222222222',attributes:{title:{en:'Berserk'}}}]})
    }
    if(url.pathname==='/manga/22222222-2222-2222-2222-222222222222/feed')
      return Response.json({result:'ok',data:[entry],total:1})
    if(url.pathname==='/manga/'+dex+'/feed'){
      const data=[entry,entry,...[
        {chapter:'3',translatedLanguage:'fr'},{chapter:'4',isUnavailable:true},
        {chapter:'5',externalUrl:'https://example.com'},{chapter:'6',pages:0}
      ].map(a=>({...entry,attributes:{...entry.attributes,...a}}))]
      return Response.json({result:'ok',data,total:data.length})
    }
    if(url.pathname==='/at-home/server/'+release){
      return Response.json({result:'ok',baseUrl:node,chapter:{hash:'abc',data:['1-f.jpg']}})
    }
  }
  if(url.href==='https://test.mangadex.network/delivery/data/abc/1-f.jpg')
    return new Response(sample,{headers:{'X-Cache':'HIT'}})
  if(url.href==='https://api.mangadex.network/report'){
    reports.push(JSON.parse(options.body))
    return new Response(null,{status:204})
  }
  if(url.origin==='https://mangakatana.com')return new Response('No exact match')
  throw Error('Unexpected request')
}

test('offline mode and unknown titles never contact providers',async()=>{
  assert.equal((await get('/local/source/'+id,offline)).status,404)
  assert.equal((await get('/manga/book/'+id,offline)).status,503)
  assert.equal((await get('/manga/pages/'+key,offline)).status,503)
  assert.equal((await get('/local/source/0')).status,404)
  assert.equal(requests.length,0)
})
test('the direct provider supplies matching chapters, credits and images without a session or disk writes',async()=>{
  const book=await(await get('/manga/book/'+id)).json()
  assert.deepEqual(book.B.nums,['2'])
  assert.equal(book.B.direct,'MangaDex')
  assert.equal(requests.find(r=>r.url.pathname.endsWith('/feed')).url.searchParams.get('translatedLanguage[]'),'en')
  const page=await(await get('/manga/pages/'+key)).json()
  assert.deepEqual(page,{urls:['/local/page/'+key+'/1'],source:'MangaDex',by:'Test Group'})
  assert.equal((await get('/local/page/'+key+'/2')).status,404)
  const r=await get(page.urls[0])
  assert.equal(r.headers.get('cache-control'),'no-store')
  assert.deepEqual(Buffer.from(await r.arrayBuffer()),sample)
  assert.equal(requests.filter(req=>req.url.pathname.endsWith('/feed')).length,1)
  assert.equal(reports.length,1)
  assert.deepEqual(reports[0],{url:node+'/data/abc/1-f.jpg',success:true,cached:true,bytes:sample.length,duration:reports[0].duration})
  assert.equal((await get('/local/source/'+id+'/2')).status,404)
  for(const {url,options} of requests){
    assert.notEqual(url.hostname,'mnim.app')
    const headers=new Headers(options.headers)
    assert.equal(headers.get('cookie'),null)
    assert.equal(headers.get('authorization'),null)
  }
  assert.deepEqual(await readdir(dir),[])
})
test('a newer chapter stays selectable alongside saved-only chapters without changing offline data',async()=>{
  const saved={id,B:{nums:['1'],labels:{'1':'Saved opening'}},A:{nums:['1']}}
  await write(bookPath(id),JSON.stringify(saved))
  const path='/manga/book/'+id
  const book=await(await get(path)).json()
  assert.deepEqual(book.B.nums,['1','2'])
  assert.deepEqual(book.B.savedOnly,['1'])
  assert.deepEqual(book.B.labels,{'1':'Saved opening','2':'Vol. 1 Ch. 2'})
  assert.deepEqual(book.A,saved.A)
  assert.deepEqual(await(await get(path,offline)).json(),saved)
  assert.deepEqual(JSON.parse(await read(bookPath(id))),saved)
})
test('a foreign delivery host cannot fetch or substitute a partial page',async()=>{
  await write(pagePath(key,1),sample)
  node='https://test.mangadex.network.example.com'
  const page=await(await get('/manga/pages/'+key)).json()
  assert.equal((await get(page.urls[0])).status,502)
  assert.equal(requests.some(req=>req.url.hostname.endsWith('example.com')),false)
  assert.equal(reports.length,1)
  assert.deepEqual(await read(pagePath(key,1)),sample)
})
test('legacy outbound and embed routes cannot redirect the browser',async()=>{
  const before=requests.length
  for(const path of ['/local/source/10001087/6','/manga/link/10001087A/6']){
    const r=await get(path)
    assert.equal(r.status,404)
    assert.equal(r.headers.get('location'),null)
  }
  assert.equal(requests.length,before)
})
test('a saved listing without a provider ID still includes chapters found by exact title',async()=>{
  const id='10001087'
  await write(bookPath(id),JSON.stringify({id,B:{nums:['1']}}))
  const book=await(await get('/manga/book/'+id)).json()
  assert.deepEqual(book.B.nums,['1','2'])
  assert.deepEqual(book.B.savedOnly,['1'])
  assert.equal(book.B.direct,'MangaDex')
})
