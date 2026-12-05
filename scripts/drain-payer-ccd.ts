/**
 * Moves ALL native CCD of the paying agent account to the sponsor account, as a SPONSORED transaction (the sponsor pays the fee), so the payer
 * ends with exactly 0 CCD and pays only in the EUDemo PLT token with sponsored fees. Testnet only. No key is printed.
 *   tsx scripts/drain-payer-ccd.ts          dry run (shows the plan)
 *   tsx scripts/drain-payer-ccd.ts --send   send it
 */
import * as sdk from '@concordium/web-sdk';
import { roleAddress, roleSigner, sponsorAccount, sponsorSigner, accountSignerFrom, getClient, getAccountState } from '@qhands/chain';

const send = process.argv.includes('--send');
const payer = await roleAddress('agent'); const sponsor = (await sponsorAccount()).address;
const before = await getAccountState(payer); const micro = BigInt(before.ccdMicro);
console.log(JSON.stringify({ mode: send ? 'SEND' : 'DRY-RUN', payer: payer.slice(0, 10) + '…', to: sponsor.slice(0, 10) + '…', ccdMicro: micro.toString() }));
if (micro === 0n) { console.log('payer already holds 0 CCD'); process.exit(0); }
if (!send) process.exit(0);
const c = getClient(); const n = await c.getNextAccountNonce(sdk.AccountAddress.fromBase58(payer));
const tx = sdk.Transaction.transfer({ toAddress: sdk.AccountAddress.fromBase58(sponsor), amount: sdk.CcdAmount.fromMicroCcd(micro) })
  .addMetadata({ sender: sdk.AccountAddress.fromBase58(payer), nonce: n.nonce, expiry: sdk.TransactionExpiry.fromEpochSeconds(BigInt(Math.floor(Date.now() / 1000) + 1800)) })
  .addMultiSig(1n).addSponsor(sdk.AccountAddress.fromBase58(sponsor)).build();
const signed = await sdk.Transaction.sponsor((await sdk.Transaction.sign(tx, accountSignerFrom([roleSigner('agent')]))) as any, sponsorSigner());
const h = await c.sendTransaction(sdk.Transaction.finalize(signed)); console.log('sent', h.toString());
const st = await c.waitForTransactionFinalization(h, 120_000); console.log('finalized', (st as any).outcome?.summary?.transactionType ?? '', (st as any).outcome?.outcome);
console.log('payer CCD after (micro):', (await getAccountState(payer)).ccdMicro);
