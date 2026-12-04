/**
 * Creates (if missing) and funds the QHands role accounts, all derived from the gowe seed. Testnet only.
 * Credential deployments cost 0 CCD. Funding uses the public testnet faucet. Prints addresses and balances only.
 */
import { ACCOUNT_ROLES, ROLE_CRED, IDENTITY, roleAddress, roleSigningKeyHex, createAccount, accountExists, getClient, safeErr, sleep } from '@qhands/chain';
import { publicKeyOf } from '@qhands/chain';
import * as sdk from '@concordium/web-sdk';

const FUND: Record<string, number> = { agentPay: 0, sponsor: 1, policyAdmin: 1, policyVerifier: 1, agent: 1, anchor: 1, demoWorker1: 0, demoWorker2: 0, owner: 0, workerAgentOwner: 1, workerAgentPay: 0 };
const bal = async (a: string) => Number((await getClient().getAccountInfo(sdk.AccountAddress.fromBase58(a))).accountAmount.microCcdAmount) / 1e6;
try {
  for (const role of ACCOUNT_ROLES) {
    const address = await roleAddress(role);
    if (!(await accountExists(address))) {
      const sk = roleSigningKeyHex(role);
      const r = await createAccount({ credNumber: ROLE_CRED[role], keys: [{ signingKey: sk, publicKey: publicKeyOf(sk) }], threshold: 1, identity: IDENTITY });
      console.log('created', role, 'cred', ROLE_CRED[role], r.address, 'tx', r.txHash);
    }
    if (FUND[role] && (await bal(address)) < 1000) {
      for (let i = 0; i < 4; i++) {
        const res = await fetch(`https://wallet-proxy.testnet.concordium.com/v0/testnetGTUDrop/${address}`, { method: 'PUT' });
        console.log('faucet', role, res.status, (await res.text()).slice(0, 80));
        if (res.ok) break; await sleep(5000);
      }
      for (let i = 0; i < 20 && (await bal(address)) < 1000; i++) await sleep(4000);
    }
    console.log(role.padEnd(15), 'cred', String(ROLE_CRED[role]).padEnd(3), address, (await bal(address)).toFixed(2), 'CCD');
  }
} catch (e) { console.error(safeErr(e)); process.exit(1); }
