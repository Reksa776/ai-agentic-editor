type Listener=(event: {type:string; data:unknown})=>void;
const listeners=new Map<string,Set<Listener>>();
export function publish(id:string,type:string,data:unknown){listeners.get(id)?.forEach(fn=>fn({type,data}));}
export function subscribe(id:string,fn:Listener){const set=listeners.get(id)??new Set();set.add(fn);listeners.set(id,set);return()=>{set.delete(fn);if(!set.size)listeners.delete(id);};}
