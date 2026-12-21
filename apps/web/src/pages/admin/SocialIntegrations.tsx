import { useState } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { useAuth } from '../../auth/AuthProvider';
import { Button, Chip, Input, FormField, Select } from '../../components/ui/primitives';
import type { DigitalRegistry, SocialConnection } from '../marketing/MarketingRegistry';

const guides = {
 instagram: {name:'Instagram',url:'https://developers.facebook.com/tools/explorer/',id:'ID numérico da conta profissional',version:'Versão Graph API (vXX.X)',steps:['Converta a conta em profissional e vincule-a à página do Facebook administrada pela empresa.','No Meta for Developers, crie ou abra o aplicativo com Instagram API com Facebook Login. No Graph API Explorer, selecione o app e autorize a conta com as permissões de leitura necessárias (instagram_basic, pages_show_list e pages_read_engagement).','Consulte /me/accounts?fields=id,name,instagram_business_account e copie instagram_business_account.id da página correta (não o ID da página).','Copie o token autorizado e a versão Graph API exibida no Explorer. Para produção, obtenha as permissões aprovadas e um token de longa duração quando disponível.']},
 facebook: {name:'Facebook',url:'https://developers.facebook.com/tools/explorer/',id:'ID numérico da Página',version:'Versão Graph API (vXX.X)',steps:['Abra Meta for Developers e selecione o aplicativo da empresa com acesso às páginas.','No Graph API Explorer, gere um token de usuário autorizado com pages_show_list e pages_read_engagement e consulte /me/accounts?fields=id,name,access_token.','Identifique a página correta. Copie o id numérico e o access_token da Página. Não use o token de uma página diferente.','Informe a URL pública da Página, a versão Graph API do Explorer e o token de Página. O aplicativo pode exigir aprovação de permissões para produção.']},
 linkedin: {name:'LinkedIn',url:'https://www.linkedin.com/developers/apps',id:'ID numérico da organização',version:'Versão LinkedIn (AAAAMM)',steps:['Abra LinkedIn Developers e crie um aplicativo vinculado à página administrada pela empresa.','Solicite o produto Community Management API e o acesso de leitura da organização; aguarde aprovação quando exigida.','Autorize um administrador da página via OAuth 2.0 (não use o Client Secret como token). Obtenha o ID numérico da organização pelo endpoint Organization Lookup ou pela página de administração.','Copie o access token e uma versão ativa da Marketing API (AAAAMM).']},
 tiktok: {name:'TikTok',url:'https://developers.tiktok.com/',id:'open_id da conta autorizada',version:'',steps:['Crie um aplicativo no TikTok for Developers e solicite Login Kit e acesso aos escopos user.info.basic e user.info.stats.','Autorize a conta da empresa usando o fluxo OAuth do aplicativo aprovado.','Copie o open_id retornado pela autorização e o access_token. Renove o token quando expirar.']},
 spotify: {name:'Spotify',url:'https://developer.spotify.com/dashboard',id:'ID do podcast (show)',version:'',steps:['Crie um aplicativo no Spotify Developer Dashboard e obtenha um access token pela Web API (OAuth ou Client Credentials, conforme o acesso do app).','Abra o podcast em open.spotify.com/show/ID e copie somente o trecho ID.','Cole o token de acesso, não o Client Secret. A integração consulta episódios do podcast; ouvintes e streams não são disponibilizados por este endpoint.']},
} as const;
type Channel=keyof typeof guides;
const supported=(c:string|null):c is Channel=>!!c&&Object.prototype.hasOwnProperty.call(guides,c);
const blank=(channel:Channel)=>({channel,profileId:'',profileUrl:'',apiVersion:'',token:''});
const msg=(e:unknown)=>e instanceof Error?e.message:'Não foi possível concluir a operação.';
const time=(s:string)=>new Date(s).toLocaleString('pt-BR');

export function SocialIntegrations(){
 const {me,can,feature}=useAuth(),qc=useQueryClient(),[params]=useSearchParams();
 const initial=params.get('social');
 const [form,setForm]=useState(()=>blank(supported(initial)?initial:'instagram'));
 const [selected,setSelected]=useState(params.get('profile')??'');
 const [brandId,setBrandId]=useState('');
 const [feedback,setFeedback]=useState<{ok:boolean;text:string}|null>(null);
 const permitted=can('campanhas','total')&&feature('marketing.studio');
 const key=['marketing','studio',me?.user.id];
 const connections=useQuery({queryKey:[...key,'connections'],queryFn:()=>api<SocialConnection[]>('/marketing/studio/connections'),enabled:permitted,retry:false});
 const registry=useQuery({queryKey:[...key,'registry'],queryFn:()=>api<DigitalRegistry>('/marketing/studio/registry'),enabled:permitted,retry:false});
 const brands=registry.data?.entities.filter(e=>e.active&&e.scope==='proprio')??[];
 const own=registry.data?.profiles.filter(p=>p.active&&p.channel===form.channel&&registry.data?.entities.some(e=>e.id===p.entityId&&e.scope==='proprio'&&e.active))??[];
 const profile=own.find(p=>p.id===selected);
 const current=connections.data?.find(c=>c.channel===form.channel&&c.profileId===(form.profileId||profile?.profileId));
 const values={...form,profileId:form.profileId||profile?.profileId||'',profileUrl:form.profileUrl||profile?.profileUrl||'',apiVersion:form.apiVersion||current?.apiVersion||''};
 const refresh=()=>{void qc.invalidateQueries({queryKey:['marketing','studio']});void qc.invalidateQueries({queryKey:['marketing','channel-status']});void qc.invalidateQueries({queryKey:['marketing','digital']});};
 const result=(ok:boolean,text:string)=>setFeedback({ok,text});
 const collectOne=(c:{channel:string;profileId:string})=>api<{count:number;message:string}>('/marketing/studio/collect-social',{method:'POST',body:{channel:c.channel,profileId:c.profileId}});
 const save=useMutation({mutationFn:async()=>{
  await api('/marketing/studio/connections',{method:'PUT',body:{...values,brandId:profile?.entityId||brandId||undefined}});
  setForm(f=>({...f,token:''}));
  refresh();
  try{const r=await collectOne(values);return {ok:r.count>0,text:r.count>0?'Conexão validada e indicadores recebidos.':'Credencial salva, mas a fonte não retornou indicadores.'};}
  catch(e){return {ok:false,text:'Credencial salva; teste de coleta falhou. '+msg(e)};}
 },onSuccess:r=>{result(r.ok,r.text);refresh();},onError:e=>result(false,msg(e))});
 const test=useMutation({mutationFn:collectOne,onSuccess:r=>{result(r.count>0,r.message);refresh();},onError:e=>{result(false,msg(e));refresh();}});
 const disconnect=useMutation({mutationFn:(c:SocialConnection)=>api('/marketing/studio/connections/'+c.channel+'/'+encodeURIComponent(c.profileId),{method:'DELETE'}),onSuccess:()=>{result(true,'Token removido. O histórico de indicadores foi preservado.');refresh();},onError:e=>result(false,msg(e))});
 const busy=save.isPending||test.isPending||disconnect.isPending;
 const choose=(channel:Channel)=>{setForm(blank(channel));setSelected('');setBrandId('');setFeedback(null);};
 const guide=guides[form.channel];
 return <section id="social-integrations" className="card p-5 space-y-4 scroll-mt-4"><div className="flex flex-wrap justify-between gap-2"><div><h2 className="text-lg font-bold text-ink">Redes sociais e inteligência digital</h2><p className="text-sm text-muted">Conecte cada conta, valide o acesso e acompanhe os dados na Visão Geral. Tokens ficam cifrados e nunca são exibidos novamente.</p></div>{feature('marketing.digital')&&<Link to="/marketing/digital" className="text-sm font-semibold text-primary">Abrir Visão Geral →</Link>}</div>
 {!permitted?<p className="text-sm text-muted">A configuração de tokens sociais exige acesso total a Configurações e ao módulo Marketing (Studio). Solicite a liberação ao administrador.</p>:<>
 {connections.isError&&<p role="alert" className="text-sm text-danger">Não foi possível consultar as conexões. <button className="underline" onClick={()=>void connections.refetch()}>Tentar novamente</button></p>}
 <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">{(Object.keys(guides) as Channel[]).map(c=>{
 const rows=connections.data?.filter(x=>x.channel===c)??[];
 return <button key={c} type="button" disabled={busy} aria-pressed={form.channel===c} onClick={()=>choose(c)} className={'border p-3 rounded text-left '+(form.channel===c?'border-primary bg-primary-soft':'border-line')}><div className="flex flex-wrap items-center justify-between gap-1"><b>{guides[c].name}</b><Chip tone={rows.some(x=>x.lastError)?'red':rows.length&&rows.every(x=>x.lastSuccessAt)?'green':'neutral'}>{connections.isLoading?'Consultando':connections.isError?'Indisponível':!rows.length?'Não conectado':rows.some(x=>x.lastError)?'Revisar':rows.every(x=>x.lastSuccessAt)?'Validado':'Aguardando teste'}</Chip></div><p className="text-xs text-muted mt-1">{rows.length} perfil(is)</p></button>;})}</div>
 <div className="grid gap-4 xl:grid-cols-2">
 <div className="border border-line rounded p-4 space-y-3"><h3 className="font-bold">Como integrar {guide.name}</h3><ol className="list-decimal pl-5 space-y-2 text-sm text-text">{guide.steps.map(step=><li key={step}>{step}</li>)}</ol><a href={guide.url} target="_blank" rel="noopener noreferrer" className="text-primary font-semibold text-sm underline">Abrir portal oficial ↗</a><p className="text-xs text-muted">A autorização é feita no portal da plataforma. O RevOps não solicita a senha da rede social. Copie apenas credenciais com permissões necessárias.</p></div>
 <form className="border border-line rounded p-4 space-y-3" onSubmit={e=>{e.preventDefault();save.mutate();}}><h3 className="font-bold">Conectar {guide.name}</h3>
 {own.length>0&&<FormField htmlFor="social-profile" label="Perfil já cadastrado (opcional)"><Select id="social-profile" value={selected} disabled={busy} onChange={e=>{setSelected(e.target.value);setForm(blank(form.channel));}}><option value="">Nova conta</option>{own.map(p=><option key={p.id} value={p.id}>{p.name} · {p.profileUrl}</option>)}</Select></FormField>}
 {!profile&&brands.length>1&&<FormField htmlFor="social-brand" label="Marca própria"><Select id="social-brand" required value={brandId} onChange={e=>setBrandId(e.target.value)} disabled={busy}><option value="">Selecione a marca</option>{brands.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</Select></FormField>}
 <FormField htmlFor="social-id" label={guide.id}><Input id="social-id" required disabled={busy} value={values.profileId} onChange={e=>setForm(f=>({...f,profileId:e.target.value}))}/></FormField>
 <FormField htmlFor="social-url" label="URL pública do perfil"><Input id="social-url" type="url" required disabled={busy} value={values.profileUrl} onChange={e=>setForm(f=>({...f,profileUrl:e.target.value}))}/></FormField>
 {guide.version&&<FormField htmlFor="social-version" label={guide.version}><Input id="social-version" required disabled={busy} value={values.apiVersion} onChange={e=>setForm(f=>({...f,apiVersion:e.target.value}))}/></FormField>}
 <FormField htmlFor="social-token" label="Access token" hint="Nunca cole o Client Secret nem a senha da conta."><Input id="social-token" type="password" autoComplete="new-password" required minLength={10} disabled={busy} value={form.token} onChange={e=>setForm(f=>({...f,token:e.target.value}))}/></FormField>
 <Button type="submit" variant="primary" loading={save.isPending} disabled={busy}>Salvar e testar conexão</Button></form>
 </div>
 {connections.data?.filter(c=>c.channel===form.channel).map(c=><div key={c.profileId} className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3"><div className="min-w-0"><p className="font-semibold break-all">{c.profileUrl}</p><p className="text-xs text-muted">{c.lastError?'Falha na coleta · confira token e permissões':c.lastSuccessAt?'Coleta validada em '+time(c.lastSuccessAt):'Aguardando teste'}</p></div><div className="flex flex-wrap gap-2"><Button size="sm" disabled={busy} onClick={()=>{setSelected(own.find(p=>p.profileId===c.profileId)?.id??'');setForm({...blank(form.channel),profileId:c.profileId,profileUrl:c.profileUrl,apiVersion:c.apiVersion});setFeedback(null);}}>Renovar token</Button><Button size="sm" disabled={busy} loading={test.isPending} onClick={()=>test.mutate(c)}>Testar / coletar</Button><Button size="sm" disabled={busy} onClick={()=>{if(window.confirm('Remover o token deste perfil? Os indicadores históricos serão mantidos.'))disconnect.mutate(c);}}>Desconectar</Button></div></div>)}
 {feedback&&<p role="status" className={'border p-3 text-sm '+(feedback.ok?'border-success/40 bg-success-soft':'border-danger/40 bg-danger-soft')}>{feedback.text}</p>}
 </>}
 <div className="grid gap-3 sm:grid-cols-2"><div className="border border-line p-3 rounded"><h3 className="font-bold">Facebook</h3><p className="text-sm text-muted">A conexão da Página coleta seguidores e curtidas quando autorizados. A coleta pública de concorrentes exige aprovação específica da Meta. Meta Lead Ads é uma integração de leads separada das métricas sociais.</p></div><div className="border border-line p-3 rounded"><h3 className="font-bold">YouTube, site e Google</h3><p className="text-sm text-muted">Configure as chaves nos cartões a seguir. Para Search Console, habilite a API e autorize também a conta de serviço na propriedade de domínio grupobkt.com.br. Newsletter permanece com dados manuais até a integração de um provedor.</p></div></div>
 </section>;
}

export function YoutubeCollection({enabled}:{enabled:boolean}){
 const {me,can,feature}=useAuth(),qc=useQueryClient();
 const permitted=can('campanhas','total')&&feature('marketing.studio');
 const registry=useQuery({queryKey:['marketing','studio',me?.user.id,'registry'],queryFn:()=>api<DigitalRegistry>('/marketing/studio/registry'),enabled:permitted,retry:false});
 const brands=registry.data?.entities.filter(e=>e.scope==='proprio'&&e.active)??[];
 const [brandId,setBrandId]=useState('');
 const [channelId,setChannelId]=useState(''),[feedback,setFeedback]=useState('');
 const collect=useMutation({mutationFn:()=>api<{count:number;message:string}>('/marketing/studio/collect',{method:'POST',body:{channel:'youtube',channelId,scope:'proprio',register:true,brandId:brandId||undefined}}),onSuccess:r=>{setFeedback(r.message);void qc.invalidateQueries({queryKey:['marketing','studio']});void qc.invalidateQueries({queryKey:['marketing','channel-status']});},onError:e=>setFeedback(msg(e))});
 return <div className="mt-3 border-t border-line pt-3 space-y-2"><p className="text-sm font-semibold">Teste a coleta do canal YouTube</p><p className="text-xs text-muted">Salve a chave e ligue a integração primeiro. Em YouTube → Configurações → Configurações avançadas, copie o ID do canal (UC…). Use o ID da conta da empresa, não o @handle.</p>{permitted&&<form className="flex flex-wrap gap-2 items-end" onSubmit={e=>{e.preventDefault();collect.mutate();}}>{brands.length>1&&<FormField htmlFor="youtube-brand" label="Marca própria"><Select id="youtube-brand" required value={brandId} onChange={e=>setBrandId(e.target.value)}><option value="">Selecione a marca</option>{brands.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</Select></FormField>}<FormField htmlFor="youtube-collect-id" label="ID do canal"><Input id="youtube-collect-id" value={channelId} onChange={e=>setChannelId(e.target.value)} required pattern="UC[A-Za-z0-9_-]{22}"/></FormField><Button type="submit" disabled={!enabled} loading={collect.isPending}>Cadastrar e testar canal</Button></form>}{feedback&&<p role="status" className="text-sm">{feedback}</p>}</div>;
}
