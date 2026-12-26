import {copyFile, mkdir, readFile, writeFile} from 'node:fs/promises'
import {join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {books, catalog, imageUrl, root, seeds, source} from '../mirror.js'

// Build into a fresh directory only. Never export the running server's
// library, which can include downloaded chapters and local history.
export async function buildPages(out) {
  await mkdir(out)
  const assets=join(out,'manga')
  await mkdir(assets)
  const base='/inkfold/'
  const html=(await readFile(join(source,'index.html'),'utf8'))
    .replace('<meta charset="UTF-8">','<meta charset="UTF-8"><meta name="referrer" content="no-referrer">')
    .replaceAll('/manga/',base+'manga/')
    .replace('<button id="recent"',
      '<a class="black" href="http://127.0.0.1:4177/manga" rel="noreferrer" style="padding:10px 15px;text-decoration:none;white-space:nowrap">Open local reader ↗</a><button hidden id="recent"')
    .replace(/<a href="\/downloads"[^>]*>Downloads<\/a>/,
      '<span style="margin-left:auto">Web catalog · Read in the local app</span>')
    .replace('<script src="/local/client.js"></script>',
      '<script src="'+base+'pages.js"></script><script src="'+base+'client.js"></script>')
  for(const name of ['index.html','manga/index.html'])await writeFile(join(out,name),html)
  for(const name of ['leaf.svg','spread.webp','geist.woff2','geist-title.woff2'])
    await copyFile(join(source,name),join(assets,name))
  for(const name of ['client.js','pages.js'])await copyFile(join(root,name),join(out,name))
  const rows=catalog.map(row=>{
    const [id]=row
    if(!/^[1-9]\d*$/.test(id))throw Error('Unexpected catalog ID')
    const output=[...row]
    output[2]=imageUrl(books.get(id).cover).href
    output[6]=seeds.get(id)?.B.nums.at(-1)||row[6]
    return output
  })
  await writeFile(join(assets,'catalog.json'),JSON.stringify(rows))
  await writeFile(join(out,'.nojekyll'),'')
  return rows.length
}

if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  if(!process.argv[2])throw Error('Pass a new output directory to npm run build:pages -- <directory>')
  const count=await buildPages(resolve(process.argv[2]))
  console.log('Built GitHub Pages catalog with',count,'titles.')
}
