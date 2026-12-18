const KEY='messageLinitHide';
const ctx=()=>SillyTavern.getContext();
const defaults={limitEnabled:false,limitCount:10,limitQuiet:false,hideEnabled:false,hideCount:20,hideQuiet:false,hideInterval:50};
let busy=false, generating=false, pending=null, currentGenerationType='', patched=false;
const commandPatches=[];
const owned=new WeakSet();
const completed=new WeakMap();
let nativeBatch=null;
async function loadBatch(){try{const m=await import('/script.js');if(typeof m.saveChatConditional==='function'&&typeof m.refreshSwipeButtons==='function')nativeBatch=m;}catch(e){console.warn('message linit-hide: batch API unavailable',e);}}
function settings(){
 const c=ctx();const s=c.extensionSettings[KEY]??={};
 if(s.limitEnabled===undefined&&s.hideEnabled===undefined&&('enabled' in s||'mode' in s)){
  const prefix=s.mode==='limit'?'limit':'hide';
  s[prefix+'Enabled']=!!s.enabled;s[prefix+'Count']=normalizeCount(s.limit,20,1);s[prefix+'Quiet']=!!s.quiet;
 }
 for(const [k,v] of Object.entries(defaults))if(s[k]===undefined)s[k]=v;
 return s;
}
function normalizeCount(value,fallback,min=0){if(value===''||value==null)return fallback;const n=Number(value);return Number.isFinite(n)?Math.min(100000,Math.max(min,Math.round(n))):fallback;}
function hideLimit(){return normalizeCount(settings().hideCount,20,1);}
function hideInterval(){return normalizeCount(settings().hideInterval,50,1);}
function contextLimit(){return normalizeCount(settings().limitCount,10,0);}
function ranges(indices){const out=[];for(const i of indices){const p=out.at(-1);if(p&&p[1]+1===i)p[1]=i;else out.push([i,i]);}return out;}
function identity(c){return JSON.stringify([c.groupId||'',c.characterId??'',c.getCurrentChatId()]);}
function same(c,id,chat){return identity(c)===id&&c.chat===chat;}
function parseRange(raw,length){
 const value=String(raw??'').trim();
 if(!length)throw Error('当前没有聊天消息');
 if(!value)return [length-1,length-1];
 const m=/^(\d+)(?:\s*-\s*(\d+))?$/.exec(value);
 if(!m)throw Error('楼层格式错误，请使用整数或范围，例如 /hide 0-20');
 const a=Number(m[1]),b=Number(m[2]??m[1]);
 if(!Number.isSafeInteger(a)||!Number.isSafeInteger(b)||a>b||a<0||b>=length)throw Error('楼层范围超出当前聊天');
 return [a,b];
}
async function patchNative(){
 if(patched)return;
 try{
  const {SlashCommandParser}=await import('/scripts/slash-commands/SlashCommandParser.js');
  for(const name of ['hide','unhide']){
   const cmd=SlashCommandParser.commands[name];
   if(!cmd||typeof cmd.callback!=='function'||commandPatches.some(p=>p.cmd===cmd))continue;
   const original=cmd.callback;
   const wrapper=async function(args,value){
    const c=ctx(),chat=c.chat,id=identity(c);
    if(c.getCurrentChatId()==null){toastr.warning('请先打开聊天');return '';}
    let a,b;
    try{[a,b]=parseRange(value,chat.length);}catch(e){toastr.warning(e.message);return '';}
    const filter=String(args?.name??'').trim();
    const targets=chat.slice(a,b+1).filter(m=>m&&(!filter||m.name===filter));
    const result=await original.call(this,args,a===b?String(a):a+'-'+b);
    if(same(ctx(),id,chat)&&targets.some(m=>!!m.is_system!==(name==='hide')))toastr.warning('部分楼层状态未更新，请检查其他隐藏扩展');
    return result;
   };
   cmd.callback=wrapper;commandPatches.push({cmd,original,wrapper});
  }
  patched=commandPatches.length===2;
 }catch(e){console.warn('message linit-hide: native range patch unavailable',e);}
}
function apply(restore=false,automatic=false){
 const c=ctx(),chat=c.chat,s=settings();
 if(c.getCurrentChatId()==null||!Array.isArray(chat)||(!restore&&!s.hideEnabled))return Promise.resolve();
 const id=identity(c),floor=chat.length-1,cut=Math.max(0,chat.length-hideLimit()),interval=hideInterval();
 const stamp=JSON.stringify([id,Math.floor(floor/interval),interval,hideLimit()]);
 if(automatic&&(floor<interval||floor<=hideLimit()||completed.get(chat)?.stamp===stamp))return Promise.resolve();
 if(pending)return automatic?pending:pending.then(()=>same(ctx(),id,chat)?apply(restore,false):undefined);
 busy=true;
 const task=async()=>{
  try{
   const indices=[];
   for(let i=restore?0:1;i<(restore?chat.length:cut);i++){
    const m=chat[i];if(m&&(restore?owned.has(m)&&m.is_system:!m.is_system&&!Array.isArray(m.extra?.tool_invocations)))indices.push(i);
   }
   if(!same(ctx(),id,chat))return;
   if(indices.length&&nativeBatch){
    // Match native hide semantics, but update only changed messages and save once.
    const changed=new Set(indices);
    for(const i of indices){const m=chat[i];m.is_system=!restore;if(restore)owned.delete(m);else owned.add(m);}
    for(const node of document.querySelectorAll('#chat .mes[mesid]')){
     if(changed.has(Number(node.getAttribute('mesid'))))node.setAttribute('is_system',String(!restore));
    }
    try{nativeBatch.refreshSwipeButtons(false,false);}finally{await nativeBatch.saveChatConditional();}
   }else if(indices.length){
    // Older clients: retain the original slash-command compatibility path.
    for(const [a,b] of ranges(indices)){
     if(!same(ctx(),id,chat))return;
     const targets=chat.slice(a,b+1);
     if(targets.some(m=>restore?(!owned.has(m)||!m.is_system):m.is_system||Array.isArray(m.extra?.tool_invocations)))continue;
     await c.executeSlashCommandsWithOptions('/'+(restore?'unhide':'hide')+' '+(a===b?String(a):a+'-'+b),{handleParserErrors:false,handleExecutionErrors:false});
     if(!same(ctx(),id,chat))return;
     for(const m of targets){if(restore&&!m.is_system)owned.delete(m);else if(!restore&&m.is_system)owned.add(m);}
     if(targets.some(m=>!!m.is_system===restore))throw Error('原生指令未更新全部目标楼层');
    }
   }
   if(same(ctx(),id,chat)){if(restore)completed.delete(chat);else completed.set(chat,{stamp});}
  }catch(e){console.error('message linit-hide',e);toastr.error('隐藏操作失败，请检查酒馆连接及楼层状态');}
 };
 pending=Promise.resolve().then(task).finally(()=>{busy=false;pending=null;});
 return pending;
}
globalThis.MessageLinitHide_interceptGeneration=function(chat,_size,_abort,type){const s=settings();if(!s.limitEnabled||(type==='quiet'&&!s.limitQuiet))return;const n=contextLimit();if(chat.length>n)chat.splice(0,chat.length-n);};
function syncSettings(){const s=settings();for(const n of document.querySelectorAll('#mlh-settings [data-key]')){if(n.type==='checkbox')n.checked=!!s[n.dataset.key];else n.value=String(s[n.dataset.key]);}}
function updateSetting(key,value){settings()[key]=value;ctx().saveSettingsDebounced();syncSettings();}
async function registerLimitCommands(){
 try{
  const {SlashCommandParser}=await import('/scripts/slash-commands/SlashCommandParser.js');
  const {SlashCommand}=await import('/scripts/slash-commands/SlashCommand.js');
  const {ARGUMENT_TYPE,SlashCommandArgument}=await import('/scripts/slash-commands/SlashCommandArgument.js');
  const {commonEnumProviders}=await import('/scripts/slash-commands/SlashCommandCommonEnumsProvider.js');
  function register(name,key,number=false){
   if(SlashCommandParser.commands[name]){console.warn('message linit-hide: command already registered',name);return;}
   SlashCommandParser.addCommandObject(SlashCommand.fromProps({
    name,returns:number?'number':'boolean',helpString:number?'设置或查询临时上下文的最大消息数。':'设置或查询临时上下文限制开关（on/off/toggle）。',
    unnamedArgumentList:[SlashCommandArgument.fromProps({description:number?'消息数（0 或正整数）':'on / off / toggle',typeList:[number?ARGUMENT_TYPE.NUMBER:ARGUMENT_TYPE.STRING],isRequired:false,acceptsMultiple:false,...(!number?{enumProvider:commonEnumProviders.boolean('onOffToggle')}:{})})],
    callback:(_,value)=>{const v=String(value??'').trim().toLowerCase();if(v!==''){
      if(number){if(!Number.isFinite(Number(v)))throw Error('消息数必须为有限数值');updateSetting(key,normalizeCount(v,10,0));}
      else if(['toggle','t'].includes(v))updateSetting(key,!settings()[key]);
      else if(['on','true','1','yes'].includes(v))updateSetting(key,true);
      else if(['off','false','0','no'].includes(v))updateSetting(key,false);
      else throw Error('请使用 on、off 或 toggle');
     }return String(settings()[key]);}
   }));
  }
  register('ml-state','limitEnabled');register('ml-limit','limitCount',true);register('ml-quiet','limitQuiet');
 }catch(e){console.warn('message linit-hide: command registration failed',e);}
}
function init(){
 const c=ctx(),s=settings();c.saveSettingsDebounced();void loadBatch();void patchNative();void registerLimitCommands();
 const host=document.querySelector('#extensions_settings2,#extensions_settings');if(!host||document.getElementById('mlh-settings'))return;
 const box=document.createElement('div');box.id='mlh-settings';box.className='inline-drawer';
 box.innerHTML='<div class="inline-drawer-toggle inline-drawer-header"><b>message linit-hide</b><div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div></div><div class="inline-drawer-content" style="display:none"><div class="mlh-section"><b>Message Limit · 原版上下文限制</b><small>仅限制发送给 AI 的可见历史消息，不改变聊天存档。</small><label class="checkbox_label"><input type="checkbox" data-key="limitEnabled">启用 Message Limit</label><label>最大发送消息数<input class="text_pole" data-key="limitCount" type="number" min="0" max="100000" step="1"></label><label class="checkbox_label"><input type="checkbox" data-key="limitQuiet">应用于后台生成</label></div><div class="mlh-section"><b>/hide · 原生楼层隐藏</b><small>实际改变旧楼层的隐藏状态并请求保存聊天。</small><label class="checkbox_label"><input type="checkbox" data-key="hideEnabled">启用自动隐藏</label><label>保留最近消息数<input class="text_pole" data-key="hideCount" type="number" min="1" max="100000" step="1"></label><label>自动隐藏间隔（楼）<input class="text_pole" data-key="hideInterval" type="number" min="1" max="100000" step="1"></label><small>默认每50楼批量隐藏一次，保留第0楼；优先使用静默批处理，仅刷新和保存一次。</small><label class="checkbox_label"><input type="checkbox" data-key="hideQuiet">应用于后台生成</label><button type="button" class="menu_button mlh-action" data-action="apply">立即隐藏旧楼层</button><button type="button" class="menu_button mlh-action" data-action="restore">恢复本次页面自动隐藏的楼层</button><small>关闭或增加保留数不会自动恢复旧楼层。恢复仅追踪本页面仍可识别的消息。刷新后请谨慎使用 /unhide。原生保存失败可能导致刷新后恢复。</small></div><small>两个功能可独立启用，也可同时使用：先隐藏旧楼层，再限制发送给 AI 的消息数。不要同时安装其他同类限制扩展。</small></div>';
 host.append(box);syncSettings();
 for(const n of box.querySelectorAll('[data-key]')){const k=n.dataset.key;n.addEventListener('change',()=>updateSetting(k,n.type==='checkbox'?n.checked:normalizeCount(n.value,k==='limitCount'?10:k==='hideInterval'?50:20,k==='limitCount'?0:1)));}
 box.querySelector('[data-action=apply]').onclick=()=>{if(generating||busy)return toastr.warning('请等待生成结束');if(!s.hideEnabled)return toastr.warning('请先启用自动隐藏');if(confirm('隐藏当前聊天超过保留范围的旧消息？'))void apply();};
 box.querySelector('[data-action=restore]').onclick=()=>{if(generating||busy)return toastr.warning('请等待生成结束');if(confirm('恢复本页面记录的自动隐藏消息？'))void apply(true);};
 const on=(name,fn)=>{if(c.eventTypes[name])c.eventSource.on(c.eventTypes[name],fn);};
 on('GENERATION_STARTED',(type,_opts,dry)=>{if(!dry){generating=true;currentGenerationType=type||'normal';}});
 on('GENERATION_ENDED',()=>{generating=false;currentGenerationType='';});on('GENERATION_STOPPED',()=>{generating=false;currentGenerationType='';});on('CHAT_CHANGED',()=>{generating=false;currentGenerationType='';});
 on('MESSAGE_DELETED',()=>{if(Array.isArray(ctx().chat))completed.delete(ctx().chat);});
 on('GENERATION_AFTER_COMMANDS',async(type,_opts,dry)=>{if(dry||type==='quiet'&&!s.hideQuiet||type==='impersonate')return;await apply(false,true);});
 
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
