import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { deploymentRealm, validateDeploymentPackage } from '../server/deployment';

const source = readFileSync('public/deploy.js', 'utf8');
const owner = 'g1cuamdtv2hqd573gkdd7uc638sm83a333jh8hu7';
describe('deployable package preflight', () => {
  const actual = ['gnomod.toml','radar.gno'].map(name => ({name,body:readFileSync(`gno/radar/${name}`,'utf8').replace('gno.land/r/market_radar_v1',deploymentRealm)}));
  it('rejects unsorted transaction files, which Gno rejects before deployment', () => {
    expect(() => validateDeploymentPackage(deploymentRealm,'market_radar_v1',[...actual].reverse())).toThrow('sorted');
  });
  it('validates the actual source, module, and transaction package name together', () => {
    expect(() => validateDeploymentPackage(deploymentRealm,'market_radar_v1',actual)).not.toThrow();
  });
  it('rejects the original deployment mismatch before asking the wallet to sign', () => {
    expect(() => validateDeploymentPackage(deploymentRealm,'radar',actual)).toThrow('does not match path');
    const broken = actual.map(file => ({...file,body:file.body.replace('package market_radar_v1','package radar')}));
    expect(() => validateDeploymentPackage(deploymentRealm,'market_radar_v1',broken)).toThrow('package declaration');
  });
});
async function harness(address = owner, chainId = 'onyx-1') {
  const elements = new Map<string, { disabled: boolean; textContent: string; value: string; onclick?: () => Promise<void> }>();
  const element = (id: string) => {
    let el = elements.get(id);
    if (!el) { el = { disabled: false, textContent: '', value: '' }; elements.set(id, el); }
    return el;
  };
  const send = vi.fn(async () => ({ status:'success', data:{hash:'test-hash'} }));
  await runInNewContext(`(async()=>{${source}})()`, {
    document:{getElementById:element}, setInterval:()=>0,
    fetch:async (path: string) => ({ ok:true, json:async()=>path.endsWith('manifest')
      ? {owner,chainId:'onyx-1',realm:`gno.land/r/${owner}/market_radar_v1`,files:[],message:{type:'/vm.m_addpkg'}}
      : {status:'absent',balance:'50000000ugnot',sourceVerified:false} }),
    window:{adena:{AddEstablish:async()=>({status:'success'}),GetAccount:async()=>({status:'success',data:{address,chainId,coins:'50000000ugnot'}}),DoContract:send}},
  });
  return {element, send};
}
describe('Adena deployment boundary',()=>{
  it('requires an explicit wallet action and pins the transaction to Onyx',async()=>{
    const {element,send}=await harness();
    expect(send).not.toHaveBeenCalled();
    expect(element('deploy').disabled).toBe(true);
    await element('connect').onclick?.();
    expect(element('deploy').disabled).toBe(false);
    await element('deploy').onclick?.();
    expect(send).toHaveBeenCalledWith(expect.objectContaining({networkInfo:{chainId:'onyx-1',rpcUrl:'https://rpc.onyx.testnets.gno.land:443'}}));
  });
  it('rejects a different wallet even if the handler is invoked',async()=>{
    const {element,send}=await harness('g1different');
    await element('connect').onclick?.();
    await element('deploy').onclick?.();
    expect(send).not.toHaveBeenCalled();
    expect(element('notice').textContent).toContain('Sai tài khoản');
  });
  it('never requests a mainnet transaction',async()=>{
    const {element,send}=await harness(owner,'gnoland-1');
    await element('deploy').onclick?.();
    expect(send).not.toHaveBeenCalled();
    expect(element('notice').textContent).toContain('Sai mạng');
  });
});
