const $ = id => document.getElementById(id);
let manifest = null;
let state = null;
let busy = false;
let connected = false;
const expectedOwner = 'g1cuamdtv2hqd573gkdd7uc638sm83a333jh8hu7';
function buttons() {
  for (const id of ['connect','network','refresh']) $(id).disabled = busy;
  $('deploy').disabled = busy || !connected || !manifest || state?.status !== 'absent';
  $('create').disabled = busy || !connected || !state?.sourceVerified;
  $('report').disabled = busy || !connected || !state?.sourceVerified;
}
async function api(path) {
  const response = await fetch(`/api/deployment/${path}`);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Không đọc được RPC');
  return data;
}
function wallet() { if (!window.adena) throw new Error('Không tìm thấy Adena. Mở http://127.0.0.1:4173/deploy.html trong Chrome có extension Adena.'); return window.adena; }
function checked(response) {
  if (response?.status !== 'success') throw new Error(response?.message || JSON.stringify(response));
  return response.data;
}
async function optionalWalletResult(promise, allowedType) {
  try { const result = await promise; if (result?.type !== allowedType) checked(result); }
  catch(error) { if (error?.type !== allowedType) throw error; }
}
async function account() {
  const data = checked(await wallet().GetAccount());
  if (data.address !== expectedOwner) throw new Error('Sai tài khoản. Chọn ví '+expectedOwner);
  if (data.chainId !== 'onyx-1') throw new Error('Sai mạng. Chọn Onyx (onyx-1) trước khi ký.');
  $('account').textContent = `${data.address} · ${data.chainId} · ${data.coins ?? ''}`;
  connected = true;
  return data;
}
async function refresh() {
  try {
    state = await api('status');
    const labels = { absent:'Chưa triển khai', inert:'Đã tải lên · chờ kiểm tra và kích hoạt', live:'Realm hoạt động' };
    $('status').textContent = `${labels[state.status]} · Số dư: ${state.balance}${state.reason ? ' · '+state.reason : ''}${state.status === 'live' ? ' · '+(state.sourceVerified ? 'Nguồn khớp SHA-256' : 'CẢNH BÁO: nguồn không khớp bản chuẩn bị') : ''}`;
    $('receipts').textContent = state.render || 'Chưa có realm hoạt động.';
  } catch (error) { state = null; $('status').textContent = error.message; }
  buttons();
}
async function action(fn) {
  if (busy) return;
  busy = true; buttons(); $('notice').textContent = 'Đang xử lý… Nếu Adena mở cửa sổ, kiểm tra và duyệt trong ví.';
  try { await fn(); $('notice').textContent = 'Đã xử lý. Kiểm tra trạng thái on-chain bên trên.'; }
  catch (error) { $('notice').textContent = error.message || JSON.stringify(error); }
  finally { busy = false; await refresh(); buttons(); }
}
async function send(message, memo) {
  await account();
  const result = await wallet().DoContract({ messages:[message], memo, networkInfo: { chainId:'onyx-1', rpcUrl:'https://rpc.onyx.testnets.gno.land:443' } });
  checked(result);
  $('result').textContent = JSON.stringify(result, null, 2);
  return result;
}
function call(func, args) {
  return { type:'/vm.m_call', value:{caller:expectedOwner,send:'',max_deposit:'10000000ugnot',pkg_path:manifest.realm,func,args} };
}
$('connect').onclick = () => action(async () => {
  await optionalWalletResult(wallet().AddEstablish('Market Radar — Onyx testnet'), 'ALREADY_CONNECTED');
  await account();
});
$('network').onclick = () => action(async () => {
  await optionalWalletResult(wallet().AddNetwork({ chainId:'onyx-1', chainName:'Gno Onyx Testnet', rpcUrl:'https://rpc.onyx.testnets.gno.land:443' }), 'NETWORK_ALREADY_EXISTS');
  await optionalWalletResult(wallet().SwitchNetwork('onyx-1'), 'REDUNDANT_CHANGE_REQUEST');
  await account();
});
$('deploy').onclick = () => action(async () => {
  await refresh();
  if (state?.status !== 'absent') throw new Error('Package đã tồn tại hoặc trạng thái chưa xác định. Không gửi lại.');
  await send(manifest.message, 'Market Radar v1 | Onyx test deployment');
});
$('create').onclick = () => action(async () => {
  await refresh();
  if (!state?.sourceVerified || !Number.isInteger(state.ruleCount)) throw new Error('Chưa xác minh realm và số rule.');
  const id = state.ruleCount;
  await send(call('CreateRule',['demo:synthetic:GNOT',expectedOwner,'5','5','500','3000','100','both']), 'Market Radar | SYNTHETIC demo rule');
  const info = await api(`rule/${id}`);
  if (info.text !== `${expectedOwner}|${expectedOwner}|demo:synthetic:GNOT|1|true`) throw new Error('Giao dịch đã gửi; chưa xác minh được ID rule. Kiểm tra transaction trước khi thử lại.');
  $('rule-id').value = String(id);
});
$('report').onclick = () => action(async () => {
  const id = Number($('rule-id').value);
  if ($('rule-id').value === '' || !Number.isInteger(id) || id < 0 || id > 9999) throw new Error('Nhập rule ID đã tạo.');
  const info = await api(`rule/${id}`);
  if (info.text !== `${expectedOwner}|${expectedOwner}|demo:synthetic:GNOT|1|true`) throw new Error('Rule không phải demo v1 thuộc ví này.');
  const now = Math.floor(Date.now()/1000);
  await send(call('SubmitReport',[String(id),'1',String(now),String(now-300),String(now-300),'100','106','400',Array(20).fill('100').join(','),'synthetic:market-radar-demo-v1']), 'Market Radar | SYNTHETIC report, not market data');
});
$('refresh').onclick = () => action(refresh);
try {
  manifest = await api('manifest');
  if (manifest.owner !== expectedOwner || manifest.chainId !== 'onyx-1') throw new Error('Unexpected deployment target');
  $('manifest').textContent = `${manifest.realm} · onyx-1`;
  $('source').textContent = JSON.stringify({files:manifest.files, gasPrice:manifest.gasPrice, storagePrice:manifest.storagePrice, message:manifest.message},null,2);
  $('realm').href = `https://onyx.testnets.gno.land/${manifest.realm.replace('gno.land/','')}`;
  await refresh();
} catch(error) { $('notice').textContent = error.message; }
setInterval(() => { if(!busy) void refresh(); }, 15000);
