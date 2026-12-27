#!/bin/sh
set -eu
cd -P "$(dirname "$0")"
root=$PWD
claude=no agents=no copy=no action=install
for arg do
 case "$arg" in
  --all) claude=yes agents=yes ;;
  --claude) claude=yes ;;
  --agents) agents=yes ;;
  --copy) copy=yes ;;
  --check) action=check ;;
  --uninstall) action=remove ;;
  *) echo "Unknown option $arg" >&2; exit 2 ;;
 esac
done
if [ "$claude$agents" = nono ]; then
 if [ "$action" = install ]; then
  command -v claude >/dev/null && claude=yes
  for tool in codex gemini opencode copilot; do
   command -v "$tool" >/dev/null && agents=yes
  done
  if [ "$claude$agents" = nono ]; then echo 'No agent found. Choose --claude, --agents or --all.'; exit 1; fi
 else claude=yes agents=yes
 fi
fi
set --
[ "$claude" = no ] || set -- "$@" "$HOME/.claude/skills/repo-lens"
[ "$agents" = no ] || set -- "$@" "$HOME/.agents/skills/repo-lens"
if ! node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||a===22&&b>=18?0:1)'; then
 echo 'Node 22.18 or later required.' >&2; exit 1
fi
echo "Node $(node -v)"
targets(){
 mode=$1
 shift
 node --input-type=module - "$mode" "$copy" "$root" "$@" <<'JS'
import * as fs from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
function inventory(dir){
 const hash=createHash('sha256');
 function visit(base){
  for(const name of fs.readdirSync(base).sort()){
   const file=join(base,name),s=fs.lstatSync(file);
   hash.update(JSON.stringify([file,s.mode,s.size]));
   if(s.isDirectory())visit(file);
   else if(s.isSymbolicLink())hash.update(fs.readlinkSync(file));
   else if(s.isFile())hash.update(createHash('sha256').update(fs.readFileSync(file)).digest());
   else throw Error('Unexpected file '+file);
  }
 }
 visit(dir);
 return hash.digest('hex');
}
const [mode,copy,root,...paths]=process.argv.slice(2);
for(const path of paths){
 const receipt=path+'.owner';
 const stat=fs.lstatSync(path,{throwIfNoEntry:false});
 const record=fs.lstatSync(receipt,{throwIfNoEntry:false});
 const id=s=>JSON.stringify([root,String(s.dev),String(s.ino),s.birthtimeMs,s.isDirectory()?inventory(path):null]);
 const owned=stat&&record?.isFile()&&fs.readFileSync(receipt,'utf8')===id(stat)&&
  (stat.isSymbolicLink()?fs.readlinkSync(path)===root:stat.isDirectory());
 if(mode==='check'){console.log(path,owned?'installed':stat?'foreign':'missing');continue}
 if(!owned&&(stat||record)){
  console.error('Existing '+(stat?.isSymbolicLink()?'link to '+fs.readlinkSync(path):stat?.isDirectory()?'folder':'file or receipt')+' at '+path);
  if(mode==='remove')continue;
  process.exit(1);
 }
 if(mode==='preflight')continue;
 if(owned){
  if(mode==='install'&&copy==='no'&&stat.isSymbolicLink())continue;
  fs.rmSync(path,{recursive:true});fs.unlinkSync(receipt);
 }
 if(mode==='remove')continue;
 fs.mkdirSync(join(path,'..'),{recursive:true});
 if(copy==='yes'){
  fs.mkdirSync(path);
  for(const name of ['SKILL.md','assets','scripts','references','package.json','package-lock.json','node_modules','bin','bflog.json','LICENSE','licenses','THIRD_PARTY.md','README.md']){
   if(fs.existsSync(join(root,name)))fs.cpSync(join(root,name),join(path,name),{recursive:true,verbatimSymlinks:true});
  }
 }else fs.symlinkSync(root,path);
 fs.writeFileSync(receipt,id(fs.lstatSync(path)),{flag:'wx'});
 console.log('Installed '+path);
}
JS
}
if [ "$action" = remove ]; then targets remove "$@"; exit; fi
if [ "$action" = check ]; then targets check "$@"; else targets preflight "$@"; fi
probe(){
 git init -q "$1" &&
 cd "$1" && echo sample > sample && git add sample &&
 git -c user.name=Probe -c user.email=test@example.invalid -c commit.gpgsign=false -c core.hooksPath=/dev/null commit -qm probe &&
 git blame --contents - HEAD -- sample < sample
}
if [ "$action" = install ]; then
 tmp=$(mktemp -d)
 trap 'rm -rf "$tmp"' EXIT
 if (probe "$tmp") >/dev/null 2>&1; then echo 'Git working-tree blame works.'
 else echo 'Warning: Git cannot blame changed files. Their lines stay unmeasured.'; fi
else
 git --version || echo 'Git missing'
 echo 'Working-tree blame probe runs at install time.'
fi
node --input-type=module <<'JS'
import {bundled} from './scripts/bundled.mts';
import {spawnSync} from 'node:child_process';
const file=bundled();
if(file){
 const result=spawnSync(file,['--help'],{encoding:'utf8'});
 if(![0,2].includes(result.status)||!(result.stderr+result.stdout).includes('usage: bflog'))throw Error('Cannot start '+file);
 console.log(file+' verified and started');
}else console.log('Bundled bflog unavailable. Complexity, duplicates and architecture stay unmeasured. In bflog run blood build --release -o bflog and set bflog in the audit config to its absolute path.');
JS
if [ "$action" = check ]; then
 node -e 'process.exit(Object.keys(require("./package.json").dependencies).every(name=>require("node:fs").existsSync("node_modules/"+name+"/package.json"))?0:1)' && echo 'Dependencies found' || echo 'Dependencies missing'
 exit
fi
npm ci --omit=dev --ignore-scripts --no-audit --no-fund
targets install "$@"
