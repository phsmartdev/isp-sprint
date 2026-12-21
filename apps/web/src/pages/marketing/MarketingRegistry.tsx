import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, Pencil, Globe, ChartNoAxesCombined } from 'lucide-react';
import { api } from '../../lib/api';
import { Button, Input, Select, Chip } from '../../components/ui/primitives';

export type DigitalEntity={id:string;scope:'proprio'|'concorrente';name:string;website:string|null;segment:string;region:string;active:boolean};
export type DigitalProfile={id:string;entityId:string;channel:string;name:string;profileUrl:string;profileId:string|null;active:boolean};
export type DigitalRegistry={entities:DigitalEntity[];profiles:DigitalProfile[]};
export type SocialConnection={channel:string;profileId:string;profileUrl:string;apiVersion:string;updatedAt:string;lastAttemptAt:string|null;lastSuccessAt:string|null;lastError:string|null};
export const registryChannels:Record<string,string>={instagram:'Instagram',facebook:'Facebook',linkedin:'LinkedIn',youtube:'YouTube',tiktok:'TikTok',spotify:'Spotify'};
const tokenChannels=new Set(['instagram','facebook','linkedin','tiktok','spotify']);
type EntityDraft={id?:string;name:string;website:string;segment:string;region:string;active:boolean};
type ProfileDraft={id?:string;entityId:string;channel:string;name:string;profileUrl:string;profileId:string;active:boolean};
const emptyEntity=():EntityDraft=>({name:'',website:'',segment:'',region:'',active:true});
const emptyProfile=(entityId:string):ProfileDraft=>({entityId,channel:'instagram',name:'',profileUrl:'',profileId:'',active:true});
const fmtDate=(s:string)=>new Date(s).toLocaleString('pt-BR');
function errorText(e:unknown){return e instanceof Error?e.message:'Não foi possível salvar o cadastro.';}

export function MarketingRegistryPanel({registry,scope,editable,canConfigure,connections,queryKey,entityFilter,onFilter,onRecord,onCollect,onConnect}:{
 registry:DigitalRegistry;scope:DigitalEntity['scope'];editable:boolean;canConfigure:boolean;connections:SocialConnection[];queryKey:readonly unknown[];
 entityFilter:string;onFilter:(id:string)=>void;onRecord:(profile:DigitalProfile,owner:DigitalEntity)=>void;
 onCollect:(profile:DigitalProfile,owner:DigitalEntity)=>void;onConnect:(profile:DigitalProfile)=>void;
}){
 const qc=useQueryClient();
 const [entityForm,setEntityForm]=useState<EntityDraft|null>(null),[profileForm,setProfileForm]=useState<ProfileDraft|null>(null),[error,setError]=useState(''),[showInactive,setShowInactive]=useState(false);
 const base='/marketing/studio/registry';
 const finish=()=>{setEntityForm(null);setProfileForm(null);setError('');void qc.invalidateQueries({queryKey});};
 const benchmark=useMutation({mutationFn:()=>api<{entities:number;profiles:number}>(base+'/benchmark-bkt',{method:'POST'}),onSuccess:()=>{setError('');void qc.invalidateQueries({queryKey});},onError:e=>setError(errorText(e))});
 const defaultBrand=useMutation({mutationFn:()=>api<DigitalEntity>(base+'/default-brand',{method:'POST'}),onSuccess:row=>{setError('');setEntityForm(null);setProfileForm(emptyProfile(row.id));void qc.invalidateQueries({queryKey});},onError:e=>setError(errorText(e))});
 const saveEntity=useMutation({mutationFn:()=>{
  if(!entityForm)throw Error('Preencha o cadastro.');
  const {id,website,...values}=entityForm;
  return api(base+'/entities'+(id?'/'+id:''),{method:id?'PUT':'POST',body:{...values,website:website.trim()||null,...(id?{}:{scope})}});
 },onSuccess:finish,onError:e=>setError(errorText(e))});
 const saveProfile=useMutation({mutationFn:()=>{
  if(!profileForm)throw Error('Preencha o perfil.');
  const {id,entityId,profileId,...values}=profileForm;
  return api(base+(id?'/profiles/'+id:'/entities/'+entityId+'/profiles'),{method:id?'PUT':'POST',body:{...values,profileId:profileId.trim()||null}});
 },onSuccess:finish,onError:e=>setError(errorText(e))});
 const entities=registry.entities.filter(e=>e.scope===scope&&(showInactive||e.active));
 const label=scope==='proprio'?'marca':'concorrente';
 return <section className="card p-4 space-y-4">
  <div className="flex flex-wrap items-start justify-between gap-2">
   <div><h2 className="font-bold text-lg flex gap-2 items-center"><Globe size={18}/>{scope==='proprio'?'Meus canais e marcas':'Cadastro de concorrentes'}</h2><p className="text-sm text-muted">Cadastre os perfis monitorados. As credenciais são gerenciadas em Configurações → Integrações.</p></div>
   {editable&&<div className="flex gap-2 flex-wrap">{scope==='concorrente'&&<Button loading={benchmark.isPending} onClick={()=>benchmark.mutate()}>Preparar benchmark BKT</Button>}{scope==='proprio'&&!registry.entities.some(e=>e.scope==='proprio')&&<Button variant="primary" loading={defaultBrand.isPending} icon={<Plus size={16}/>} onClick={()=>defaultBrand.mutate()}>Adicionar rede social</Button>}<Button variant={scope==='concorrente'?'primary':'secondary'} icon={<Plus size={16}/>} onClick={()=>{setError('');setProfileForm(null);setEntityForm(emptyEntity());}}>Cadastrar {label}</Button></div>}
  </div>
  <div className="flex flex-wrap items-center gap-3"><label className="text-sm flex items-center gap-2"><input type="checkbox" checked={showInactive} onChange={e=>setShowInactive(e.target.checked)}/> Mostrar inativos</label>{entityFilter&&<Button size="sm" onClick={()=>onFilter('')}>Limpar filtro de indicadores</Button>}</div>
  {error&&<p role="alert" className="text-sm text-danger">{error}</p>}
  {editable&&entityForm&&<form className="rounded border border-line p-3 space-y-3" onSubmit={e=>{e.preventDefault();saveEntity.mutate();}}>
   <h3 className="font-semibold">{entityForm.id?'Editar':'Nova'} {label}</h3>
   <div className="grid gap-3 md:grid-cols-2">
    <label className="text-sm font-semibold">Nome<Input required maxLength={120} value={entityForm.name} onChange={e=>setEntityForm({...entityForm,name:e.target.value})}/></label>
    <label className="text-sm font-semibold">Website (opcional)<Input type="url" maxLength={500} placeholder="https://" value={entityForm.website} onChange={e=>setEntityForm({...entityForm,website:e.target.value})}/></label>
    <label className="text-sm font-semibold">Segmento<Input maxLength={100} value={entityForm.segment} onChange={e=>setEntityForm({...entityForm,segment:e.target.value})}/></label>
    <label className="text-sm font-semibold">Região<Input maxLength={100} value={entityForm.region} onChange={e=>setEntityForm({...entityForm,region:e.target.value})}/></label>
   </div>
   <label className="text-sm flex gap-2 items-center"><input type="checkbox" checked={entityForm.active} onChange={e=>setEntityForm({...entityForm,active:e.target.checked})}/> Ativo</label>
   <div className="flex gap-2"><Button type="submit" variant="primary" loading={saveEntity.isPending}>Salvar</Button><Button onClick={()=>{setEntityForm(null);setError('');}}>Cancelar</Button></div>
  </form>}
  {entities.map(owner=><article key={owner.id} className="rounded border border-line p-3 space-y-3">
   <div className="flex flex-wrap justify-between gap-2">
    <div><div className="flex gap-2 items-center"><h3 className="font-bold text-ink">{owner.name}</h3>{!owner.active&&<Chip>Inativo</Chip>}</div><p className="text-xs text-muted">{[owner.segment,owner.region].filter(Boolean).join(' · ')} {owner.website&&<a className="text-primary" href={owner.website} target="_blank" rel="noopener noreferrer">Website</a>}</p></div>
    <div className="flex flex-wrap gap-2">
     <Button size="sm" variant={entityFilter===owner.id?'primary':undefined} icon={<ChartNoAxesCombined size={14}/>} onClick={()=>onFilter(entityFilter===owner.id?'':owner.id)}>Indicadores</Button>
     {editable&&<Button size="sm" icon={<Pencil size={14}/>} onClick={()=>{setError('');setProfileForm(null);setEntityForm({id:owner.id,name:owner.name,website:owner.website??'',segment:owner.segment,region:owner.region,active:owner.active});}}>Editar</Button>}
     {editable&&owner.active&&<Button size="sm" icon={<Plus size={14}/>} onClick={()=>{setError('');setEntityForm(null);setProfileForm(emptyProfile(owner.id));}}>Adicionar perfil</Button>}
    </div>
   </div>
   {registry.profiles.filter(p=>p.entityId===owner.id&&(showInactive||p.active)).map(profile=>{
    const connection=connections.find(c=>c.channel===profile.channel&&c.profileId===profile.profileId);
    return <div key={profile.id} className="border-t border-line pt-3 flex flex-wrap gap-3 justify-between items-center">
     <div className="min-w-0"><p className="font-semibold">{registryChannels[profile.channel]??profile.channel} · {profile.name} {!profile.active&&<Chip>Inativo</Chip>}</p><a className="text-xs text-primary break-all" href={profile.profileUrl} target="_blank" rel="noopener noreferrer">{profile.profileUrl}</a>
     <p className="text-xs text-muted">{scope==='concorrente'?(profile.channel==='tiktok'?'Registro manual · API exige titular':'Coleta pública diária · sujeita à API oficial'):connection?connection.lastError?'Falha de coleta':connection.lastSuccessAt?'Última coleta: '+fmtDate(connection.lastSuccessAt):'Conectado · aguardando coleta':profile.channel==='youtube'?'Coleta pela integração YouTube':'Sem conexão de API'}</p></div>
     {editable&&<div className="flex flex-wrap gap-2">
      <Button size="sm" onClick={()=>{setError('');setEntityForm(null);setProfileForm({id:profile.id,entityId:profile.entityId,channel:profile.channel,name:profile.name,profileUrl:profile.profileUrl,profileId:profile.profileId??'',active:profile.active});}}>Editar perfil</Button>
      {owner.active&&profile.active&&<><Button size="sm" onClick={()=>onRecord(profile,owner)}>Registrar indicador</Button>
       {(scope==='concorrente'?profile.channel!=='tiktok':profile.channel==='youtube'&&profile.profileId)&&<Button size="sm" onClick={()=>onCollect(profile,owner)}>Coletar</Button>}
       {scope==='proprio'&&canConfigure&&tokenChannels.has(profile.channel)&&<Button size="sm" onClick={()=>onConnect(profile)}>{connection?'Gerenciar integração':'Conectar em Configurações'}</Button>}
       {scope==='proprio'&&connection&&<Button size="sm" onClick={()=>onCollect(profile,owner)}>Coletar</Button>}
      </>}
     </div>}
    </div>;
   })}
   {registry.profiles.every(p=>p.entityId!==owner.id)&&<p className="text-sm text-muted">Nenhum perfil cadastrado.</p>}
   {editable&&profileForm?.entityId===owner.id&&<form className="border-t border-line pt-3 space-y-3" onSubmit={e=>{e.preventDefault();saveProfile.mutate();}}>
    <h4 className="font-semibold">{profileForm.id?'Editar perfil':'Novo perfil'}</h4>
    <div className="grid gap-3 md:grid-cols-2">
     <label className="text-sm font-semibold">Rede social<Select disabled={!!profileForm.id} value={profileForm.channel} onChange={e=>setProfileForm({...profileForm,channel:e.target.value,profileId:''})}>{Object.entries(registryChannels).map(([key,title])=><option key={key} value={key}>{title}</option>)}</Select></label>
     <label className="text-sm font-semibold">Nome do perfil<Input required maxLength={120} value={profileForm.name} onChange={e=>setProfileForm({...profileForm,name:e.target.value})}/></label>
     <label className="text-sm font-semibold">URL oficial<Input required type="url" maxLength={250} value={profileForm.profileUrl} onChange={e=>setProfileForm({...profileForm,profileUrl:e.target.value})}/></label>
     <label className="text-sm font-semibold">ID oficial {profileForm.channel==='facebook'?'(numérico para coleta)':'(opcional)'}<Input maxLength={100} readOnly={!!registry.profiles.find(p=>p.id===profileForm.id)?.profileId} value={profileForm.profileId} onChange={e=>setProfileForm({...profileForm,profileId:e.target.value})}/></label>
    </div>
    <label className="text-sm flex gap-2 items-center"><input type="checkbox" checked={profileForm.active} onChange={e=>setProfileForm({...profileForm,active:e.target.checked})}/> Ativo</label>
    <div className="flex gap-2"><Button type="submit" variant="primary" loading={saveProfile.isPending}>Salvar perfil</Button><Button onClick={()=>{setProfileForm(null);setError('');}}>Cancelar</Button></div>
   </form>}
  </article>)}
  {!entities.length&&!entityForm&&<p className="text-center text-sm text-muted py-4">Nenhum cadastro {scope==='proprio'?'de marca':'de concorrente'} encontrado.</p>}
 </section>;
}
