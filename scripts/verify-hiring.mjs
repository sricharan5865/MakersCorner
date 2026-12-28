// Run with node scripts/verify-hiring.mjs. Uses a fresh PostgreSQL schema
// and a private loopback server so the developer's sessions and data stay intact.
import { spawn } from "node:child_process"
import { randomUUID } from "node:crypto"
import { once } from "node:events"
import { mkdtemp, rm } from "node:fs/promises"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

process.chdir(fileURLToPath(new URL("../", import.meta.url)))
const server = createRequire(resolve("server/package.json"))
server("dotenv").config({path:resolve("server/.env")})
const connection = new URL(process.env.DATABASE_URL || "")
if (!["localhost","127.0.0.1"].includes(connection.hostname) || !["postgres:","postgresql:"].includes(connection.protocol)) {
  throw Error("Hiring fixtures require local PostgreSQL")
}
const name = "hiring_test_"+randomUUID().replaceAll("-","")
connection.searchParams.set("schema",name)
const root=await mkdtemp(join(tmpdir(),"mc-hiring-"))
const assets=join(root,"dist")
const db = new (server("@prisma/client").PrismaClient)()
const run=async (...args)=>{
  const child=spawn(process.execPath,args,{stdio:"inherit",windowsHide:true})
  const [code]=await once(child,"exit")
  if(code!==0)throw Error("Verification failed at "+args[0])
}
let listener,created=false
try{
  await db.$executeRawUnsafe('CREATE SCHEMA "' + name + '"')
  created=true
  Object.assign(process.env,{
    DATABASE_URL:connection.href,DATABASE_READ_URL:connection.href,
    SERVE_STATIC:"true",STATIC_DIR:assets,FIGMA_PUBLIC_URL:"",VITE_BASE_PATH:"/",
    JWT_SECRET:randomUUID()+randomUUID(),MC_TEST_SCHEMA:name
  })
  await run("server/node_modules/prisma/build/index.js","db","push","--schema","server/prisma/schema.prisma","--skip-generate")
  await run("node_modules/vite/bin/vite.js","build","--base","/","--outDir",assets,"--logLevel","warn")
  process.env.NODE_ENV="test"
  server("tsx/cjs")
  const {app}=server("./src/index.ts")
  listener=app.listen(0,"127.0.0.1")
  await once(listener,"listening")
  process.env.E2E_BASE_URL="http://127.0.0.1:"+listener.address().port
  await run("node_modules/@playwright/test/cli.js","test","e2e/public-hiring.spec.ts","e2e/network-programs.spec.ts","--workers=1","--reporter=list","--output="+join(root,"results"),...process.argv.slice(2))
}finally{
  listener?.close()
  await globalThis.prisma?.$disconnect()
  if(created)await db.$executeRawUnsafe('DROP SCHEMA "' + name + '" CASCADE')
  await db.$disconnect()
  await rm(assets,{recursive:true,force:true})
  console.log("Temporary database removed. Playwright results in",join(root,"results"))
}
