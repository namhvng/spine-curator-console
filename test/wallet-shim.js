
(() => {
  const account = '%s';
  const listeners = {};
  const rpc = async (method, params) => {
    const r = await fetch('http://127.0.0.1:8545', {method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify({jsonrpc:'2.0', id: Date.now(), method, params: params || []})});
    const j = await r.json();
    if (j.error) { const e = new Error(j.error.message); e.code = j.error.code; e.data = j.error.data; throw e; }
    return j.result;
  };
  window.ethereum = {
    isMetaMask: true,
    request: async ({method, params}) => {
      if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [account];
      if (method === 'eth_chainId') return '0x1039';
      if (method === 'net_version') return '4153';
      if (method === 'wallet_switchEthereumChain' || method === 'wallet_addEthereumChain') return null;
      if (method === 'wallet_requestPermissions' || method === 'wallet_getPermissions') return [{parentCapability:'eth_accounts'}];
      return rpc(method, params);
    },
    on: (e, f) => { (listeners[e] = listeners[e] || []).push(f); },
    removeListener: () => {},
  };
})();
