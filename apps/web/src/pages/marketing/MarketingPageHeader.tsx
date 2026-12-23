import { useInRoom } from '../../lib/room';
import type { ReactNode } from 'react';

/** Compact editorial workspace heading, matching the approved marketing design rather than the generic module banner. */
export function MarketingPageHeader({title,subtitle,actions}:{title:string;subtitle:string;actions?:ReactNode}){
 if(useInRoom())return null;
 return <header className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2">
  <div className="min-w-0"><h1 className="font-display text-[1.5rem] sm:text-[1.9rem] font-bold leading-tight tracking-tight text-ink">{title}</h1><p className="mt-1 text-sm sm:text-[17px] text-muted leading-snug">{subtitle}</p></div>
  {actions&&<div className="flex flex-wrap items-center gap-2">{actions}</div>}
 </header>;
}
