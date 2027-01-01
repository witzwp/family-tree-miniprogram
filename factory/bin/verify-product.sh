#!/usr/bin/env bash
# 本地 v2 基线的真实验证：原生小程序 + Express/SQLite + Jest/Supertest。
# 用法: bash factory/bin/verify-product.sh [产品 worktree 绝对路径]
set -uo pipefail
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
TARGET="${1:-$(cd -- "$SCRIPT_DIR/../.." && pwd)}"
if [[ "$TARGET" != /* || ! -d "$TARGET" ]]; then
  printf '目标必须是存在的产品 worktree 绝对路径\n' >&2
  exit 2
fi
TARGET="$(cd -- "$TARGET" && pwd)"
EVIDENCE_ROOT="${FACTORY_EVIDENCE_DIR:-$SCRIPT_DIR/../artifacts/product-checks}"
RUN_ID="$(date -u +%Y-%m-%dT%H-%M-%SZ)-$$"
RUN_DIR="$EVIDENCE_ROOT/$RUN_ID"
mkdir -p -- "$RUN_DIR"
printf '目标: %s\n证据: %s\n' "$TARGET" "$RUN_DIR"
failures=0
checks=0
run_check() {
  local name="$1"
  shift
  checks=$((checks + 1))
  printf '\n[%s] ' "$name"
  printf '%q ' "$@"
  printf '\n'
  "$@" >"$RUN_DIR/$name.log" 2>&1
  local code=$?
  printf 'exit=%s；日志=%s\n' "$code" "$RUN_DIR/$name.log"
  if ((code != 0)); then failures=$((failures + 1)); fi
  return 0
}

# 使用已存在 package scripts；安装不会改 manifest 或执行产品构建。
run_check root-package-scripts node -e 'const p=require(process.argv[1]);if(!p.scripts||!p.scripts.test||!p.scripts["test:server"])throw new Error("根 package scripts 缺少 test/test:server");console.log(JSON.stringify(p.scripts,null,2))' "$TARGET/package.json"
run_check server-package-scripts node -e 'const p=require(process.argv[1]);if(!p.scripts||!p.scripts.test||!p.dependencies.express||!p.dependencies["better-sqlite3"])throw new Error("缺少 Express/SQLite 或 server test script");console.log(JSON.stringify({scripts:p.scripts,dependencies:p.dependencies},null,2))' "$TARGET/server/package.json"
run_check root-dependencies node -e 'const fs=require("node:fs");const p=process.argv[1];if(!fs.existsSync(p+"/node_modules/jest/package.json")){console.error("缺少根 Jest；审计 lockfile 后 npm ci --ignore-scripts --offline");process.exit(2)}' "$TARGET"
run_check frontend-test npm --prefix "$TARGET" test
run_check server-dependencies node -e 'const fs=require("node:fs");const p=process.argv[1];if(!fs.existsSync(p+"/server/node_modules/express/package.json")||!fs.existsSync(p+"/server/node_modules/better-sqlite3/package.json")){console.error("后端依赖未安装");process.exit(2)}' "$TARGET"
run_check server-test npm --prefix "$TARGET" run test:server

# 旧 cloud 目录已经移除，不再断言其存在或调用云函数。
run_check javascript-syntax node -e 'const{execFileSync}=require("node:child_process");const fs=require("node:fs");const path=require("node:path");const root=process.argv[1];for(const dir of ["miniprogram","server/src","server/test"]){const walk=(p)=>{for(const e of fs.readdirSync(p,{withFileTypes:true})){if(e.name==="node_modules"||e.name==="libs")continue;const f=path.join(p,e.name);if(e.isDirectory())walk(f);else if(e.name.endsWith(".js")){process.stdout.write(f+"\n");execFileSync(process.execPath,["--check",f],{stdio:"inherit"});}}};walk(path.join(root,dir));}' "$TARGET"
run_check json-validation node -e 'const fs=require("node:fs");const path=require("node:path");const root=process.argv[1];const walk=(dir)=>fs.readdirSync(dir,{withFileTypes:true}).flatMap(d=>{const f=path.join(dir,d.name);return d.isDirectory()?walk(f):d.name.endsWith(".json")?[f]:[]});const files=[path.join(root,"project.config.json"),...walk(path.join(root,"miniprogram"))].filter(f=>!f.includes("node_modules")&&!f.endsWith("package-lock.json"));for(const f of files){JSON.parse(fs.readFileSync(f,"utf8"));console.log(path.relative(root,f))}' "$TARGET"
run_check required-v2-files node -e 'const fs=require("node:fs");const path=require("node:path");const root=process.argv[1];for(const f of ["miniprogram/app.js","miniprogram/app.json","miniprogram/app.wxss","miniprogram/services/auth.js","miniprogram/libs/f6.js","project.config.json","server/src/index.js","server/src/app.js","server/src/db/schema.sql"]){if(!fs.existsSync(path.join(root,f)))throw new Error("缺少 "+f);console.log(f)}const app=require(path.join(root,"project.config.json"));if(app.miniprogramRoot!=="miniprogram/")throw new Error("miniprogramRoot 不匹配");' "$TARGET"
run_check sqlite-binding node -e 'const path=require("node:path");const Database=require(path.join(process.argv[1],"server/node_modules/better-sqlite3"));const db=new Database(":memory:");db.exec("CREATE TABLE factory_probe (id INTEGER PRIMARY KEY)");db.close();console.log("better-sqlite3 原生绑定可用")' "$TARGET"

if command -v shasum >/dev/null 2>&1; then
  (cd -- "$RUN_DIR" && shasum -a 256 -- ./*.log) >"$RUN_DIR/manifest.sha256"
fi
printf '\n检查=%s 失败=%s\n' "$checks" "$failures"
printf '这是机器闸门，不代替独立验证者、微信 DevTools UI 验收或主人审批。\n'
exit "$((failures > 0))"
