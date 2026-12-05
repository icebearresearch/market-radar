import { z } from 'zod';
import { addressSchema, ONYX_RPC } from '../shared/reporting';
declare global {
  interface Window { adena?: {
    AddEstablish(name:string):Promise<unknown>;
    GetAccount():Promise<unknown>;
    AddNetwork(network:{chainId:string;chainName:string;rpcUrl:string}):Promise<unknown>;
    SwitchNetwork(chainId:string):Promise<unknown>;
    DoContract(request:unknown):Promise<unknown>;
  } }
}
const resultSchema=z.object({status:z.string(),type:z.string().optional(),message:z.string().optional(),data:z.unknown().optional()});
const accountSchema=z.object({address:addressSchema,chainId:z.string(),coins:z.string().optional()});
export type WalletAccount=z.infer<typeof accountSchema>;
export function adena(){if(!window.adena)throw new Error('Install Adena in Chrome to connect this dashboard.');return window.adena;}
export function unwrap(value:unknown){const result=resultSchema.parse(value);if(result.status!=='success')throw new Error(result.message??result.type??'Wallet rejected request');return result.data;}
async function optional(request:Promise<unknown>,allowed:string){
  try{const response=resultSchema.parse(await request);if(response.type!==allowed)unwrap(response);}
  catch(e){const result=resultSchema.safeParse(e);if(!result.success||result.data.type!==allowed)throw e;}
}
export async function getAccount(){return accountSchema.parse(unwrap(await adena().GetAccount()));}
export async function connectWallet(){await optional(adena().AddEstablish('Market Radar'),'ALREADY_CONNECTED');return getAccount();}
export async function switchOnyx(){
  await optional(adena().AddNetwork({chainId:'onyx-1',chainName:'Gno Onyx Testnet',rpcUrl:`${ONYX_RPC}:443`}),'NETWORK_ALREADY_EXISTS');
  await optional(adena().SwitchNetwork('onyx-1'),'REDUNDANT_CHANGE_REQUEST');return getAccount();
}
export async function signRule(message:unknown,expectedAddress:string){
  const account=await getAccount();
  if(account.chainId!=='onyx-1')throw new Error('Switch Adena to Onyx testnet before signing.');
  if(account.address!==expectedAddress)throw new Error('Wallet account changed. Reconnect before signing.');
  const data=unwrap(await adena().DoContract({messages:[message],memo:'Market Radar | Enable live Binance reporter',networkInfo:{chainId:'onyx-1',rpcUrl:`${ONYX_RPC}:443`}}));
  return z.object({hash:z.string().regex(/^[a-fA-F0-9]{64}$/)}).parse(data).hash.toLowerCase();
}
