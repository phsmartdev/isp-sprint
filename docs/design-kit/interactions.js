/* Helpers opt-in (nenhuma API, nenhuma regra de negócio). Use import {mountBktUI} em um projeto. */
export function mountBktUI(root) {
  if (!root || !root.matches('[data-bkt-ui]')) throw new Error('Informe o contêiner data-bkt-ui');
  const controller = new AbortController();
  const options = {signal:controller.signal};
  const byId = id => [...root.querySelectorAll('[id]')].find(el=>el.id===id);
  const chooseTab = (tab,focus=false) => {
    const list=tab.closest('[role=tablist]');
    if(!list)return;
    for(const t of list.querySelectorAll('[role=tab]')){
      const active=t===tab;
      t.setAttribute('aria-selected',String(active));t.tabIndex=active?0:-1;
      const panel=byId(t.getAttribute('aria-controls'));if(panel)panel.hidden=!active;
    }
    if(focus)tab.focus();
  };
  const opener = new WeakMap();
  root.addEventListener('click',e=>{
    const el=e.target instanceof Element?e.target.closest('button,[role=tab]'):null;
    if(!el||!root.contains(el))return;
    if(el.matches('[role=tab]'))chooseTab(el);
    const dialog=el.dataset.rvOpen&&byId(el.dataset.rvOpen);
    if(dialog instanceof HTMLDialogElement&&!dialog.open){opener.set(dialog,el);dialog.showModal();}
    if(el.hasAttribute('data-rv-close'))el.closest('dialog')?.close();
    if(el.hasAttribute('data-rv-theme')){
      root.dataset.theme=root.dataset.theme==='dark'?'light':'dark';
      el.setAttribute('aria-pressed',String(root.dataset.theme==='dark'));
    }
  },options);
  root.addEventListener('keydown',e=>{
    const tab=e.target instanceof Element?e.target.closest('[role=tab]'):null;
    if(!tab||!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
    const tabs=[...tab.closest('[role=tablist]').querySelectorAll('[role=tab]')];const i=tabs.indexOf(tab);
    const next=e.key==='Home'?0:e.key==='End'?tabs.length-1:(i+(e.key==='ArrowRight'?1:tabs.length-1))%tabs.length;
    e.preventDefault();chooseTab(tabs[next],true);
  },options);
  for(const dialog of root.querySelectorAll('dialog'))dialog.addEventListener('close',()=>opener.get(dialog)?.focus(),options);
  return ()=>controller.abort();
}
