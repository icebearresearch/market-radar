import { z } from 'zod';
export async function api(path:string,method='GET',body?:unknown):Promise<unknown>{
  const response=await fetch(`/api/${path}`,{method,headers:{'Content-Type':'application/json','X-Radar-Client':'browser'},...(body===undefined?{}:{body:JSON.stringify(body)})});
  if(response.status===204)return null;
  const data:unknown=await response.json();
  if(!response.ok){const error=z.object({error:z.string()}).safeParse(data);throw new Error(error.success?error.data.error:'Request failed');}
  return data;
}
