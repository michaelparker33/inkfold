import {test,after} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {once} from 'node:events'
import vm from 'node:vm'

const dir=await mkdtemp(join(tmpdir(),'inkfold-test-'))
process.env.INKFOLD_CACHE=dir
const {createServer}=await import('../server.js')
const {books,imageUrl,source,manifestPath,read,write,pagePath,coverPath,upstream,chapter,cover}=await import('../mirror.js')
const localFetch=globalThis.fetch
const bytes=await readFile(join(source,'spread.webp'))
const server=createServer()
const offline=createServer({offline:true})
for(const s of [server,offline]) {
  s.listen(0,'127.0.0.1')
  await once(s,'listening')
}
after(async()=>{
  globalThis.fetch=localFetch
  for(const s of [server,offline])s.close()
  await rm(dir,{recursive:true,force:true})
})
const request=(path,init={},s=server)=>localFetch('http://127.0.0.1:'+s.address().port+path,init)
const disconnected=path=>request(path,{},offline)
const remoteCalls=[]
globalThis.fetch=async (input,opts)=>{
  const url=new URL(input)
  remoteCalls.push(url.pathname)
  assert.equal(new Headers(opts.headers).has('cookie'),false)
  if(url.href===books.get('10001087').cover)return new Response(bytes)
  if(url.origin==='https://mangakatana.com' && url.pathname==='/')return new Response('No matching titles')
  if(url.origin==='https://api.mangadex.org'&&url.pathname==='/manga')return Response.json({result:'ok',data:[],total:0})
  if(url.origin===upstream) {
    if(url.pathname==='/manga/pages/10001087B/2')return Response.json({error:'locked'},{status:403})
    if(url.pathname==='/manga/pages/11B/4')return Response.json(['https://i1.mangakatana.com/alternate'])
    if(url.pathname==='/manga/book/10001087')return Response.json({B:{nums:['1','2']}})
    if(url.pathname==='/manga/pages/10001087B/1')return Response.json({urls:['/manga/sheet/test','https://i1.mangakatana.com/second'],fallback:[null,'https://i1.mangakatana.com/alternate']})
    if(url.pathname==='/manga/sheet/test')return new Response(bytes)
  }
  if(url.hostname==='i1.mangakatana.com') {
    if(url.pathname==='/second')return new Response('Bad gateway')
    if(url.pathname==='/alternate')return new Response(bytes)
  }
  throw Error('Unexpected request')
}

test('the local reader launches directly with its full catalog and static assets offline',async()=>{
  const html=await(await disconnected('/manga')).text()
  assert.match(html,/\/local\/client.js/)
  const client=await(await disconnected('/local/client.js')).text()
  assert.match(client,/\/local\/cover\//)
  assert.match(html,/>Browse →<\/button>/)
  assert.doesNotMatch(html+client,/unlock|id="gate"|mnilax|x\.com\/intent|\/manga\/pass\/|24-hour access|checkPost/i)
  assert.doesNotMatch(html+client,/https?:\/\/|<iframe|createElement\(['"](?:a|iframe)['"]\)|\/local\/source\/|\/manga\/link\/|type="password"/i)
  new vm.Script(client)
  for(const m of html.matchAll(/<script>([\s\S]*?)<\/script>/g))new vm.Script(m[1])
  for(const name of ['leaf.svg','geist.woff2','geist-title.woff2','spread.webp','library','catalog']) {
    const r=await disconnected('/manga/'+name)
    assert.equal(r.status,200)
    assert.equal(r.headers.get('cache-control'),'no-store')
    assert.deepEqual(Buffer.from(await r.arrayBuffer()),await readFile(join(source,name)))
  }
  assert.equal(books.size,76559)
  assert.equal((await disconnected('/local/cover/11')).status,404)
  assert.equal(remoteCalls.length,0)
})
test('no local pass routes or session cookie, including when the source denies access',async()=>{
  const before=remoteCalls.length
  assert.equal((await request('/manga/pass/state')).status,404)
  for(const path of ['post','visit','return']){
    assert.equal((await request('/manga/pass/'+path,{method:'POST'})).status,405)
  }
  assert.equal(remoteCalls.length,before)
  const blocked=await request('/manga/pages/10001087B/2')
  assert.equal(blocked.status,403)
  assert.equal(blocked.headers.get('set-cookie'),null)
  assert.deepEqual(await blocked.json(),{error:'Unavailable'})
  assert.equal(await read(manifestPath('10001087B/2')),undefined)
})
test('reading a book, cover and full chapter leaves no files, even after a reload',async()=>{
  const headers={cookie:'example=unrelated'}
  const book=await request('/manga/book/10001087',{headers})
  assert.equal(book.status,200)
  assert.equal(book.headers.get('set-cookie'),null)
  assert.equal(book.headers.get('cache-control'),'no-store')
  const img=await request('/local/cover/10001087')
  assert.equal(img.headers.get('cache-control'),'no-store')
  assert.deepEqual(Buffer.from(await img.arrayBuffer()),bytes)
  const key='10001087B/1'
  const path='/manga/pages/'+key
  const data=await(await request(path,{headers})).json()
  assert.deepEqual(data.urls,['/local/page/'+key+'/1','/local/page/'+key+'/2'])
  const first=await request(data.urls[0])
  assert.equal(first.headers.get('cache-control'),'no-store')
  assert.deepEqual(Buffer.from(await first.arrayBuffer()),bytes)
  assert.equal(await read(manifestPath(key)),undefined)
  // Reload midway, then load the second page through its alternate source.
  assert.deepEqual(await(await request(path,{headers})).json(),data)
  assert.equal(await read(manifestPath(key)),undefined)
  assert.equal((await request(data.urls[1],{headers})).status,200)
  assert(remoteCalls.includes('/alternate'))
  const before=remoteCalls.length
  assert.equal(await(await disconnected('/local/ready/'+key)).json(),false)
  assert.equal((await disconnected(path)).status,503)
  assert.equal((await disconnected('/manga/book/10001087')).status,503)
  assert.equal((await disconnected('/local/cover/10001087')).status,404)
  for(const image of data.urls)assert.equal((await disconnected(image)).status,404)
  assert.equal(before,remoteCalls.length)
  assert.deepEqual(await readdir(dir),[])
})
test('a supplied page list streams missing pages without changing partial downloads or exposing the list',async()=>{
  const key='11B/3',path='/manga/pages/'+key
  const file=join(dir,'.incoming/pages/11B--3.json')
  const list=JSON.stringify(['https://i1.mangakatana.com/saved','https://i1.mangakatana.com/alternate'])
  await write(file,list)
  await write(pagePath(key,1),bytes)
  const before=remoteCalls.length
  assert.equal((await disconnected(path)).status,503)
  const urls=await(await request(path)).json()
  assert.deepEqual(urls,['/local/page/'+key+'/1','/local/page/'+key+'/2'])
  for(const url of urls){
    const r=await request(url)
    assert.equal(r.headers.get('cache-control'),'no-store')
    assert.deepEqual(Buffer.from(await r.arrayBuffer()),bytes)
  }
  assert.deepEqual(remoteCalls.slice(before),['/alternate'])
  assert.equal(String(await read(file)),list)
  assert.deepEqual(await read(pagePath(key,1)),bytes)
  assert.equal(await read(pagePath(key,2)),undefined)
  assert.equal(await read(manifestPath(key)),undefined)
})
test('retry can get fresh links after a supplied image expires without saving them',async()=>{
  const file=join(dir,'.incoming/pages/11B--4.json')
  const list=JSON.stringify(['https://i1.mangakatana.com/second'])
  await write(file,list)
  const path='/manga/pages/11B/4'
  const [page]=await(await request(path)).json()
  assert.equal((await request(page)).status,502)
  const before=remoteCalls.length
  assert.deepEqual(await(await request(path)).json(),[page])
  assert.deepEqual(Buffer.from(await(await request(page)).arrayBuffer()),bytes)
  // No exact provider match, so retry the original public endpoint.
  assert.deepEqual(remoteCalls.slice(before),['/','/manga',path,'/alternate'])
  assert.equal(String(await read(file)),list)
  assert.equal(await read(pagePath('11B/4',1)),undefined)
})
test('explicit imports still save files independently of ordinary reads',async()=>{
  const key='10001087B/1'
  const ch=chapter(key,['/manga/sheet/test'],{persist:true})
  await ch.get(1)
  await cover('10001087',{persist:true})
  assert.deepEqual(await read(coverPath('10001087')),bytes)
  assert.deepEqual(await(await disconnected('/manga/pages/'+key)).json(),ch.index)
  assert.deepEqual(Buffer.from(await(await disconnected(ch.index[0])).arrayBuffer()),bytes)
})
test('invalid media sources, unknown titles and unrelated web origins are rejected',async()=>{
  for(const url of ['http://127.0.0.1','https://example.org/','https://localhost/','https://mnim.app/manga/pass/state'])assert.throws(()=>imageUrl(url))
  assert.equal((await request('/manga/book/0')).status,404)
  assert.equal((await request('/manga/catalog',{headers:{origin:'https://example.org'}})).status,403)
  assert.equal((await request('/local/page/11B/1/0')).status,404)
})
