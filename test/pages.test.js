import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import vm from 'node:vm'
import {buildPages} from '../scripts/build-pages.js'
import {catalog} from '../mirror.js'

test('Pages publishes only web assets and catalog metadata under the project URL',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'inkfold-test-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const out=join(dir,'inkfold')
  assert.equal(await buildPages(out),catalog.length)
  await assert.rejects(buildPages(out),{code:'EEXIST'})
  assert.deepEqual((await readdir(out,{recursive:true})).sort(),[
    '.nojekyll','client.js','index.html','manga','manga/catalog.json',
    'manga/geist-title.woff2','manga/geist.woff2','manga/index.html',
    'manga/leaf.svg','manga/spread.webp','pages.js'
  ])
  const html=await readFile(join(out,'index.html'),'utf8')
  assert.equal(html,await readFile(join(out,'manga/index.html'),'utf8'))
  assert.match(html,/<nav>.*<a [^>]*href="http:\/\/127\.0\.0\.1:4177\/manga"[^>]*>Open local reader ↗<\/a>.*<\/nav>/)
  assert.doesNotMatch(html,/\/local\/|\/downloads|(?:href="|src="|url\()\/(?!inkfold\/)/)
  assert.match(html,/<script src="\/inkfold\/pages.js"><\/script><script src="\/inkfold\/client.js">/)
  const data=JSON.parse(await readFile(join(out,'manga/catalog.json'),'utf8'))
  assert.equal(data.length,catalog.length)
  assert.ok(data.every(row=>row[2].startsWith('https://')))
  assert.equal(data.find(row=>row[0]==='121496')[1],'Solo Leveling')
  const sandbox={fetch:async url=>{assert.equal(url,'/inkfold/manga/catalog.json');return {ok:true,json:()=>data}}}
  vm.runInNewContext(await readFile(join(out,'pages.js'),'utf8'),sandbox)
  assert.equal(await sandbox.inkfoldCatalog.load(),data)
  const {chapterNumber}=sandbox.inkfoldCatalog
  assert.equal(chapterNumber('033'),'33')
  assert.equal(chapterNumber('33.0'),'33')
  assert.equal(chapterNumber('315.10'),'315.10')
  assert.equal(chapterNumber('0'),'0')
  assert.equal(chapterNumber('33/other'),'')
})
