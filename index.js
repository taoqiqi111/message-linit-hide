const KEY='messageLinitHide';
const ctx=()=>SillyTavern.getContext();
const defaults={enabled:false,mode:'hide',limit:20,quiet:false};
let busy=false, generating=false;
const owned=new WeakSet();
function settings(){const c=ctx();return c.extensionSettings[KEY]??=structuredClone(defaults);}
function limit(){const n=Number(settings().limit);return Number.isFinite(n)?Math.min(100000,Math.max(1,Math.floor(n))):20;}
function ranges(indices){const out=[];for(const i of indices){const p=out.at(-1);if(p&&p[1]+1===i)p[1]=i;else out.push([i,i]);}return out;}
function same(c,id,chat){return c.getCurrentChatId()===id&&c.chat===chat;}
async function apply(restore=false){
 const c=ctx(),id=c.getCurrentChatId(),chat=c.chat,s=settings();
 if(busy||id==null||!Array.isArray(chat)||(!restore&&(!s.enabled||s.mode!=='hide')))return;
 busy=true;
 try{
  const cut=Math.max(0,chat.length-limit());
  const indices=chat.flatMap((m,i)=>restore?(owned.has(m)&&m.is_system?[i]:[]):(i<cut&&!m.is_system?[i]:[]));
  for(const [a,b] of ranges(indices)){
   if(!same(ctx(),id,chat))break;
   const targets=chat.slice(a,b+1);
   const command='/'+(restore?'unhide':'hide')+' '+(a===b?String(a):a+'-'+b);
   await c.executeSlashCommandsWithOptions(command,{handleParserErrors:false,handleExecutionErrors:false});
   if(!same(ctx(),id,chat))break;
   for(const m of targets){if(restore&&!m.is_system)owned.delete(m);else if(!restore&&m.is_system)owned.add(m);}
  }
 }catch(e){console.error('message linit-hide',e);toastr.error('隐藏操作失败，请检查酒馆连接');}finally{busy=false;}
}
globalThis.MessageLinitHide_interceptGeneration=function(chat,_size,_abort,type){const s=settings();if(!s.enabled||s.mode!=='limit'||(type==='quiet'&&!s.quiet))return;const n=limit();if(chat.length>n)chat.splice(0,chat.length-n);};
function init(){const c=ctx();const s=settings();for(const [k,v] of Object.entries(defaults))if(s[k]===undefined)s[k]=v;
 const host=document.querySelector('#extensions_settings2,#extensions_settings');if(!host||document.getElementById('mlh-settings'))return;
 const box=document.createElement('div');box.id='mlh-settings';box.className='inline-drawer';box.innerHTML='<div class="inline-drawer-toggle inline-drawer-header"><b>message linit-hide</b><div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div></div><div class="inline-drawer-content" style="display:none"><label class="checkbox_label"><input type="checkbox" data-key="enabled">启用自动限制</label><label>运行模式<select class="text_pole" data-key="mode"><option value="hide">原生 /hide 自动隐藏</option><option value="limit">临时上下文限制</option></select></label><label>保留最近消息数<input class="text_pole" data-key="limit" type="number" min="1" max="100000" step="1"></label><label class="checkbox_label"><input type="checkbox" data-key="quiet">应用于后台生成</label><button type="button" class="menu_button mlh-action" data-action="apply">立即隐藏旧楼层</button><button type="button" class="menu_button mlh-action" data-action="restore">恢复本次页面自动隐藏的楼层</button><small>隐藏模式会保存聊天状态；增加保留数量不会自动恢复旧楼层。恢复仅追踪本次页面中仍可识别的消息；刷新后可使用原生 /unhide 指令。请勿与其他自动隐藏插件同时启用。</small></div>';
 host.append(box);
 for(const n of box.querySelectorAll('[data-key]')){const k=n.dataset.key;if(n.type==='checkbox')n.checked=!!s[k];else n.value=s[k];n.addEventListener('change',()=>{s[k]=n.type==='checkbox'?n.checked:k==='limit'?Math.max(1,Math.min(100000,Math.floor(Number(n.value)||20))):n.value;c.saveSettingsDebounced();});}
 box.querySelector('[data-action=apply]').onclick=()=>{if(generating||busy)return toastr.warning('请等待生成结束');if(!s.enabled||s.mode!=='hide')return toastr.warning('请先启用隐藏模式');if(confirm('隐藏当前聊天超过保留范围的旧消息？'))void apply();};
 box.querySelector('[data-action=restore]').onclick=()=>{if(generating||busy)return toastr.warning('请等待生成结束');if(confirm('恢复本页面记录的自动隐藏消息？'))void apply(true);};
 const on=(name,fn)=>{if(c.eventTypes[name])c.eventSource.on(c.eventTypes[name],fn);};
 on('GENERATION_STARTED',(_type,_opts,dry)=>{if(!dry)generating=true;});
 on('GENERATION_ENDED',()=>{generating=false;});on('GENERATION_STOPPED',()=>{generating=false;});on('CHAT_CHANGED',()=>{generating=false;});
 on('GENERATION_AFTER_COMMANDS',async(type,_opts,dry)=>{if(dry||type==='quiet'&&!s.quiet||type==='impersonate')return;await apply();});
 on('MESSAGE_SENT',async()=>{if(s.enabled&&s.mode==='hide')await apply();});
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
