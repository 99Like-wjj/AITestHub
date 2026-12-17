import type { ResultItem } from './domain.js';

/** Only explicit refs establish ownership. Frozen step numbers have a separate namespace. */
export function actionOwnership(result: ResultItem) {
  const links=result.actionEvidence?.actions;
  const refs=(result.actualActions??[]).map(()=>new Set<string>());
  if(links) {
    for(const action of links) {
      for(const ref of action.evidenceRefs) refs[action.actionOrdinal-1]?.add(ref);
    }
  } else {
    for(const observation of result.observations??[]) {
      for(const ordinal of observation.actionOrdinals??[]) {
        for(const ref of observation.evidenceRefs??[]) refs[ordinal-1]?.add(ref);
      }
    }
  }
  const owners=new Map<string,number[]>();
  for(const [index,set] of refs.entries()) {
    for(const ref of set) {
      const current=owners.get(ref)??[];
      current.push(index+1);
      owners.set(ref,current);
    }
  }
  const sharedAll=!links && refs.length>1 && owners.size>0 && [...owners.values()].every(ordinals=>ordinals.length===refs.length);
  const notice=sharedAll?`${refs.length} 个动作共用 ${owners.size} 份证据，未提供独立分组。`:undefined;
  return {refs,owners,notice};
}
